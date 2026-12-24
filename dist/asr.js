/**
 * 本地离线 SenseVoice 语音识别引擎（0 显存 CPU、0 费用）
 * - 优先使用宿主 DSH 的 ctx.speechToText（当用户开启内置「语音输入」时）
 * - 否则自动复用 ~/.dsh/speech-to-text/sensevoice 下已下载的 SenseVoice INT8 ONNX 模型，
 *   并动态定位 DSH 随包附带的 sherpa-onnx-node（零硬编码本机路径）
 */
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
const RECORDABLE_PHASES = new Set(['ready', 'standby', 'waking']);
const SENSEVOICE_TAG_RE = /<\|[^|>]+\|>/g;
export function stripSenseVoiceTags(raw) {
    return raw.replace(SENSEVOICE_TAG_RE, '').replace(/\s+/g, ' ').trim();
}
export function parseWavPcm16(wav) {
    if (wav.length < 44) {
        throw new Error('音频数据过短，不是有效的 WAV 文件');
    }
    const riff = wav.toString('ascii', 0, 4);
    const wave = wav.toString('ascii', 8, 12);
    if (riff !== 'RIFF' || wave !== 'WAVE') {
        throw new Error('音频格式无效，需要 RIFF/WAVE PCM16');
    }
    let offset = 12;
    let sampleRate = 16000;
    let channels = 1;
    let bitsPerSample = 16;
    let dataOffset = -1;
    let dataSize = 0;
    while (offset + 8 <= wav.length) {
        const chunkId = wav.toString('ascii', offset, offset + 4);
        const chunkSize = wav.readUInt32LE(offset + 4);
        const chunkDataStart = offset + 8;
        if (chunkId === 'fmt ' && chunkSize >= 16 && chunkDataStart + 16 <= wav.length) {
            const audioFormat = wav.readUInt16LE(chunkDataStart);
            if (audioFormat !== 1) {
                throw new Error(`暂不支持的 WAV 编码格式（${audioFormat}），需要 PCM16`);
            }
            channels = wav.readUInt16LE(chunkDataStart + 2);
            sampleRate = wav.readUInt32LE(chunkDataStart + 4);
            bitsPerSample = wav.readUInt16LE(chunkDataStart + 14);
        }
        else if (chunkId === 'data') {
            dataOffset = chunkDataStart;
            dataSize = Math.min(chunkSize, wav.length - chunkDataStart);
            break;
        }
        offset = chunkDataStart + chunkSize + (chunkSize % 2);
    }
    if (dataOffset < 0 || dataSize <= 0) {
        throw new Error('WAV 文件缺少有效的音频数据段');
    }
    if (bitsPerSample !== 16) {
        throw new Error(`需要 16-bit PCM WAV，当前为 ${bitsPerSample}-bit`);
    }
    const frameBytes = 2 * Math.max(1, channels);
    const frameCount = Math.floor(dataSize / frameBytes);
    const samples = new Float32Array(frameCount);
    for (let i = 0; i < frameCount; i++) {
        let sum = 0;
        for (let ch = 0; ch < channels; ch++) {
            sum += wav.readInt16LE(dataOffset + i * frameBytes + ch * 2) / 32768;
        }
        samples[i] = sum / channels;
    }
    return { samples, sampleRate };
}
function resolveModelFiles() {
    const modelDir = process.env.DSH_FREE_VOICE_MODEL_DIR?.trim() ||
        path.join(os.homedir(), '.dsh', 'speech-to-text', 'sensevoice', 'models', 'sensevoice-onnx');
    const int8Path = path.join(modelDir, 'model.int8.onnx');
    const fp32Path = path.join(modelDir, 'model.onnx');
    const tokensPath = path.join(modelDir, 'tokens.txt');
    if (!fs.existsSync(tokensPath))
        return null;
    if (fs.existsSync(int8Path))
        return { modelPath: int8Path, tokensPath };
    if (fs.existsSync(fp32Path))
        return { modelPath: fp32Path, tokensPath };
    return null;
}
function getSherpaCandidateBases() {
    const candidates = [];
    const envBase = process.env.DSH_FREE_VOICE_SHERPA_BASE?.trim();
    if (envBase)
        candidates.push(envBase);
    candidates.push(import.meta.url);
    const resPath = process.resourcesPath;
    if (resPath) {
        candidates.push(path.join(resPath, 'app', 'dsh', 'package.json'));
    }
    if (process.execPath) {
        candidates.push(path.join(path.dirname(process.execPath), 'resources', 'app', 'dsh', 'package.json'));
    }
    candidates.push(path.join(process.cwd(), 'package.json'));
    return candidates;
}
function resolveSherpaModulePath() {
    for (const base of getSherpaCandidateBases()) {
        try {
            const req = createRequire(base);
            const resolved = req.resolve('sherpa-onnx-node');
            return { base, resolved };
        }
        catch {
            // 继续尝试下一个候选路径
        }
    }
    return null;
}
export class LocalAsrEngine {
    hostSpeechToText;
    recognizer;
    recognizerModelPath;
    setHostSpeechToText(svc) {
        this.hostSpeechToText = svc;
    }
    hasHostService() {
        return Boolean(this.hostSpeechToText);
    }
    findReadyHostProviderId() {
        const svc = this.hostSpeechToText;
        if (!svc || typeof svc.snapshot !== 'function')
            return null;
        try {
            const snap = svc.snapshot();
            const providers = snap?.providers ?? [];
            const ready = providers.filter((p) => {
                const phase = p.preparation?.phase ?? 'ready';
                return RECORDABLE_PHASES.has(phase);
            });
            if (ready.length === 0)
                return null;
            const local = ready.find((p) => p.location === 'host-local');
            return (local ?? ready[0]).id;
        }
        catch {
            return null;
        }
    }
    getStatus() {
        const hostProviderId = this.findReadyHostProviderId();
        if (hostProviderId) {
            return {
                ready: true,
                mode: 'dsh-speech-to-text',
                detail: `已复用宿主语音识别服务（${hostProviderId}）`,
            };
        }
        const models = resolveModelFiles();
        const sherpa = resolveSherpaModulePath();
        if (models && sherpa) {
            return {
                ready: true,
                mode: 'local-sensevoice',
                detail: `本地离线 SenseVoice INT8 已就绪（0 显存 CPU）`,
            };
        }
        if (!models) {
            return {
                ready: false,
                mode: 'unavailable',
                detail: '未检测到本地 SenseVoice 模型：请在 DSH「插件 → 实验性插件」中开启「语音输入」下载免费离线模型后刷新。',
            };
        }
        return {
            ready: false,
            mode: 'unavailable',
            detail: '已检测到本地模型，但未能定位 sherpa-onnx-node 运行时，请开启 DSH 内置「语音输入」服务。',
        };
    }
    ensureLocalRecognizer() {
        const models = resolveModelFiles();
        if (!models) {
            throw new Error('未找到本地 SenseVoice 模型，请在 DSH 开启「语音输入」并下载本地模型');
        }
        if (this.recognizer && this.recognizerModelPath === models.modelPath) {
            return this.recognizer;
        }
        const found = resolveSherpaModulePath();
        if (!found) {
            throw new Error('未能定位 sherpa-onnx-node 运行时，请在 DSH 开启内置「语音输入」服务');
        }
        const req = createRequire(found.base);
        const sherpa = req('sherpa-onnx-node');
        const numThreads = Math.min(4, Math.max(2, Math.floor(os.cpus().length / 2) || 2));
        this.recognizer = new sherpa.OfflineRecognizer({
            featConfig: { sampleRate: 16000, featureDim: 80 },
            modelConfig: {
                senseVoice: {
                    model: models.modelPath,
                    language: 'auto',
                    useInverseTextNormalization: 1,
                },
                tokens: models.tokensPath,
                numThreads,
                provider: 'cpu',
                debug: 0,
            },
        });
        this.recognizerModelPath = models.modelPath;
        return this.recognizer;
    }
    async transcribeWav(wavBuffer, language = 'auto', signal) {
        const t0 = Date.now();
        // 校验 WAV 格式
        const { samples, sampleRate } = parseWavPcm16(wavBuffer);
        if (samples.length < 160) {
            return { text: '', mode: this.getStatus().mode, durationMs: Date.now() - t0 };
        }
        const hostProviderId = this.findReadyHostProviderId();
        if (hostProviderId && this.hostSpeechToText) {
            const ctrl = new AbortController();
            const onAbort = () => ctrl.abort();
            if (signal)
                signal.addEventListener('abort', onAbort, { once: true });
            try {
                const spec = this.hostSpeechToText.resolve({
                    audio: new Uint8Array(wavBuffer.buffer, wavBuffer.byteOffset, wavBuffer.byteLength),
                    providerId: hostProviderId,
                    language: language || 'auto',
                });
                const res = await this.hostSpeechToText.transcribe(spec, signal ?? ctrl.signal);
                return {
                    text: stripSenseVoiceTags(res.text ?? ''),
                    mode: 'dsh-speech-to-text',
                    durationMs: Date.now() - t0,
                };
            }
            finally {
                if (signal)
                    signal.removeEventListener('abort', onAbort);
            }
        }
        const recognizer = this.ensureLocalRecognizer();
        const stream = recognizer.createStream();
        stream.acceptWaveform({ sampleRate, samples });
        recognizer.decode(stream);
        const result = recognizer.getResult(stream);
        return {
            text: stripSenseVoiceTags(result?.text ?? ''),
            mode: 'local-sensevoice',
            durationMs: Date.now() - t0,
        };
    }
}
//# sourceMappingURL=asr.js.map