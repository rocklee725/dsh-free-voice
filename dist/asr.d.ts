/**
 * 本地离线 SenseVoice 语音识别引擎（0 显存 CPU、0 费用）
 * - 优先使用宿主 DSH 的 ctx.speechToText（当用户开启内置「语音输入」时）
 * - 否则自动复用 ~/.dsh/speech-to-text/sensevoice 下已下载的 SenseVoice INT8 ONNX 模型，
 *   并动态定位 DSH 随包附带的 sherpa-onnx-node（零硬编码本机路径）
 */
import type { AsrStatus, SpeechToTextLike } from './types.js';
export declare function stripSenseVoiceTags(raw: string): string;
export declare function parseWavPcm16(wav: Buffer): {
    samples: Float32Array;
    sampleRate: number;
};
export declare class LocalAsrEngine {
    private hostSpeechToText?;
    private recognizer?;
    private recognizerModelPath?;
    setHostSpeechToText(svc?: SpeechToTextLike): void;
    hasHostService(): boolean;
    private findReadyHostProviderId;
    getStatus(): AsrStatus;
    private ensureLocalRecognizer;
    transcribeWav(wavBuffer: Buffer, language?: string, signal?: AbortSignal): Promise<{
        text: string;
        mode: AsrStatus['mode'];
        durationMs: number;
    }>;
}
//# sourceMappingURL=asr.d.ts.map