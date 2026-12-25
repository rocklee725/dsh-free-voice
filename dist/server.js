/**
 * dsh-free-voice HTTP 控制服务与同源 webServer 代理注册（零第三方依赖）
 * - 默认 free 0-VRAM Edge 音色；当选择 qwen3-local 时，默认严格本地模式（allowOnlineFallback: false）
 * - 本地失败/超时/中止且未显式允许在线回退时，返回 HTTP 503 { ok: false, localOnly: true }，绝不静默外发文本到在线 Edge
 * - 优先挂载到宿主 webServer 同源路径 /api/dsh-free-voice/*（此时不监听旧端口 4321）
 * - 严格校验 loopback Host、Origin 同源、拒绝 Sec-Fetch-Site: cross-site、移除通配 CORS
 * - 业务接口强制校验 X-DSH-Plugin-Client: dsh-free-voice
 * - 独立监听模式额外强制 Authorization: Bearer <token>
 */
import * as crypto from 'node:crypto';
import * as http from 'node:http';
import { ALLOWED_VOICE_IDS, synthesizeEdgeTts, VOICE_PRESETS } from './edge-tts.js';
import { probeLocalTts, QWEN_SPEAKER_PRESETS, synthesizeLocalQwenTts, unloadLocalTts, } from './local-tts.js';
export const PLUGIN_ID = 'dsh-free-voice';
export const PLUGIN_VERSION = '0.4.0';
export const ROUTE_PREFIX = '/api/dsh-free-voice';
export const CLIENT_HEADER = 'x-dsh-plugin-client';
const MAX_JSON_BYTES = 12 * 1024 * 1024;
const MAX_WAV_BYTES = 10 * 1024 * 1024;
const LOOPBACK_HOST_RE = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i;
function getHeaderString(req, name) {
    const val = req.headers[name.toLowerCase()];
    if (typeof val === 'string')
        return val.trim();
    if (Array.isArray(val) && typeof val[0] === 'string')
        return val[0].trim();
    return '';
}
function timingSafeEqualStr(a, b) {
    const ba = Buffer.from(a, 'utf8');
    const bb = Buffer.from(b, 'utf8');
    if (ba.length !== bb.length)
        return false;
    return crypto.timingSafeEqual(ba, bb);
}
export function validateIncomingRequest(req, opts) {
    const host = getHeaderString(req, 'host');
    if (!host || !LOOPBACK_HOST_RE.test(host)) {
        return { ok: false, status: 403, error: 'Forbidden: 非本机 loopback Host' };
    }
    const secFetchSite = getHeaderString(req, 'sec-fetch-site').toLowerCase();
    if (secFetchSite === 'cross-site') {
        return { ok: false, status: 403, error: 'Forbidden: 拒绝跨站请求 (Sec-Fetch-Site: cross-site)' };
    }
    const origin = getHeaderString(req, 'origin');
    if (origin) {
        let originHost = '';
        try {
            originHost = new URL(origin).host;
        }
        catch {
            return { ok: false, status: 403, error: 'Forbidden: 非法的 Origin 请求头' };
        }
        if (originHost.toLowerCase() !== host.toLowerCase()) {
            return { ok: false, status: 403, error: 'Forbidden: Origin 与 Host 不同源' };
        }
    }
    if (opts.bearerToken) {
        const auth = getHeaderString(req, 'authorization');
        const expected = `Bearer ${opts.bearerToken}`;
        if (!auth || !timingSafeEqualStr(auth, expected)) {
            return { ok: false, status: 401, error: 'Unauthorized: 缺少或无效的 Bearer Token' };
        }
    }
    if (opts.requireClientHeader) {
        const clientId = getHeaderString(req, CLIENT_HEADER);
        if (clientId !== PLUGIN_ID) {
            return { ok: false, status: 403, error: `Forbidden: 缺少有效的 ${CLIENT_HEADER} 请求头` };
        }
    }
    return { ok: true };
}
export class VoiceControlServer {
    store;
    asr;
    session;
    synthesizeTts;
    synthesizeLocalTts;
    probeLocalTtsFn;
    unloadLocalTtsFn;
    authToken;
    server;
    retryTimer;
    activePort = 4321;
    stopped = false;
    constructor(deps) {
        this.store = deps.store;
        this.asr = deps.asr;
        this.session = deps.session;
        this.synthesizeTts = deps.synthesizeTts ?? synthesizeEdgeTts;
        this.synthesizeLocalTts = deps.synthesizeLocalTts ?? synthesizeLocalQwenTts;
        this.probeLocalTtsFn = deps.probeLocalTts ?? probeLocalTts;
        this.unloadLocalTtsFn = deps.unloadLocalTts ?? unloadLocalTts;
        const supplied = typeof deps.authToken === 'string' ? deps.authToken.trim() : '';
        this.authToken = supplied || crypto.randomBytes(32).toString('hex');
    }
    getAuthToken() {
        return this.authToken;
    }
    async getSnapshot() {
        const cfg = this.store.getConfig();
        const readiness = this.session.getReadiness();
        const localTtsStatus = await this.probeLocalTtsFn(cfg.localTtsUrl);
        return {
            version: PLUGIN_VERSION,
            port: this.activePort,
            config: cfg,
            voices: VOICE_PRESETS,
            qwenSpeakers: QWEN_SPEAKER_PRESETS,
            localTtsStatus,
            workspaces: this.session.listWorkspaces(),
            activeSessionId: this.session.getActiveSessionId(),
            activeTurnRunning: this.session.isTurnRunning(),
            asrStatus: this.asr.getStatus(),
            hostReady: {
                sessionController: readiness.sessionController,
                workspaceRegistry: readiness.workspaceRegistry,
                speechToText: this.asr.hasHostService(),
            },
            recentTurns: this.store.getRecentTurns(),
        };
    }
    sendJson(res, status, body) {
        const payload = JSON.stringify(body);
        res.writeHead(status, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Length': Buffer.byteLength(payload),
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
        });
        res.end(payload);
    }
    readRawBody(req, maxBytes) {
        return new Promise((resolve, reject) => {
            let bytes = 0;
            const chunks = [];
            req.on('data', (chunk) => {
                bytes += chunk.length;
                if (bytes > maxBytes) {
                    req.destroy();
                    reject(new Error('请求数据过大'));
                    return;
                }
                chunks.push(chunk);
            });
            req.on('end', () => resolve(Buffer.concat(chunks)));
            req.on('error', reject);
        });
    }
    async readJsonBody(req) {
        const raw = await this.readRawBody(req, MAX_JSON_BYTES);
        const text = raw.toString('utf8').trim();
        if (!text)
            return {};
        let parsed;
        try {
            parsed = JSON.parse(text);
        }
        catch {
            throw new Error('无法解析 JSON 请求体');
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('请求体必须是 JSON 对象');
        }
        return parsed;
    }
    async dispatch(req, res, subPath, mode, searchParams) {
        const method = (req.method ?? 'GET').toUpperCase();
        const isHealth = method === 'GET' && subPath === '/health';
        const check = validateIncomingRequest(req, {
            requireClientHeader: !isHealth,
            bearerToken: mode === 'standalone' && !isHealth ? this.authToken : undefined,
        });
        if (!check.ok) {
            this.sendJson(res, check.status, { ok: false, error: check.error });
            return;
        }
        if (isHealth) {
            this.sendJson(res, 200, {
                ok: true,
                service: PLUGIN_ID,
                version: PLUGIN_VERSION,
                port: this.activePort,
                mode,
                authRequired: mode === 'standalone',
            });
            return;
        }
        if (method === 'GET' && subPath === '/status') {
            try {
                this.sendJson(res, 200, await this.getSnapshot());
            }
            catch (err) {
                this.sendJson(res, 500, {
                    ok: false,
                    error: err instanceof Error ? err.message : String(err),
                });
            }
            return;
        }
        if (method === 'POST' && subPath === '/config') {
            try {
                const body = await this.readJsonBody(req);
                this.store.updateConfig(body, ALLOWED_VOICE_IDS);
                const status = await this.getSnapshot();
                this.sendJson(res, 200, { ok: true, status });
            }
            catch (err) {
                this.sendJson(res, 400, {
                    ok: false,
                    error: err instanceof Error ? err.message : String(err),
                });
            }
            return;
        }
        if (method === 'POST' && subPath === '/local-tts/unload') {
            const cfg = this.store.getConfig();
            try {
                const result = await this.unloadLocalTtsFn(cfg.localTtsUrl);
                const localTtsStatus = await this.probeLocalTtsFn(cfg.localTtsUrl);
                this.sendJson(res, result.ok ? 200 : 502, { ...result, localTtsStatus });
            }
            catch (err) {
                this.sendJson(res, 502, {
                    ok: false,
                    error: err instanceof Error ? err.message : String(err),
                });
            }
            return;
        }
        if (method === 'POST' && subPath === '/session/new') {
            this.session.resetSession();
            this.sendJson(res, 200, { ok: true, activeSessionId: null });
            return;
        }
        if (method === 'POST' && subPath === '/cancel') {
            try {
                const body = await this.readJsonBody(req);
                const sessionId = typeof body.sessionId === 'string' && body.sessionId.trim()
                    ? body.sessionId.trim()
                    : undefined;
                await this.session.cancelActiveTurn(sessionId);
                this.sendJson(res, 200, { ok: true });
            }
            catch (err) {
                this.sendJson(res, 400, {
                    ok: false,
                    error: err instanceof Error ? err.message : String(err),
                });
            }
            return;
        }
        if (method === 'POST' && subPath === '/asr') {
            const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
            try {
                let wavBuffer;
                let language = this.store.getConfig().language || 'auto';
                if (contentType.includes('application/json')) {
                    const body = await this.readJsonBody(req);
                    const b64 = typeof body.wavBase64 === 'string' ? body.wavBase64.trim() : '';
                    if (!b64) {
                        this.sendJson(res, 400, { ok: false, error: '缺少 wavBase64 音频数据' });
                        return;
                    }
                    wavBuffer = Buffer.from(b64, 'base64');
                    if (typeof body.language === 'string' && body.language.trim()) {
                        language = body.language.trim();
                    }
                }
                else {
                    wavBuffer = await this.readRawBody(req, MAX_WAV_BYTES);
                    const langParam = searchParams.get('language');
                    if (langParam && langParam.trim())
                        language = langParam.trim();
                }
                if (wavBuffer.length === 0) {
                    this.sendJson(res, 400, { ok: false, error: '音频数据为空' });
                    return;
                }
                const result = await this.asr.transcribeWav(wavBuffer, language);
                this.sendJson(res, 200, {
                    ok: true,
                    text: result.text,
                    mode: result.mode,
                    durationMs: result.durationMs,
                });
            }
            catch (err) {
                this.sendJson(res, 500, {
                    ok: false,
                    error: err instanceof Error ? err.message : String(err),
                });
            }
            return;
        }
        if (method === 'POST' && subPath === '/tts') {
            try {
                const body = await this.readJsonBody(req);
                const text = typeof body.text === 'string' ? body.text.trim() : '';
                if (!text) {
                    this.sendJson(res, 400, { ok: false, error: '缺少合成文本 text' });
                    return;
                }
                const cfg = this.store.getConfig();
                const requestedEngine = body.engine;
                const engine = requestedEngine === 'edge' || requestedEngine === 'qwen3-local'
                    ? requestedEngine
                    : cfg.ttsEngine;
                const allowOnlineFallback = typeof body.allowOnlineFallback === 'boolean'
                    ? body.allowOnlineFallback
                    : cfg.allowOnlineFallback === true;
                const voice = typeof body.voice === 'string' && body.voice.trim() ? body.voice.trim() : cfg.voice;
                const rate = typeof body.rate === 'string' && body.rate.trim() ? body.rate.trim() : cfg.rate;
                const speaker = typeof body.speaker === 'string' && body.speaker.trim()
                    ? body.speaker.trim()
                    : cfg.qwenSpeaker;
                const instruct = typeof body.instruct === 'string' ? body.instruct.trim() : cfg.qwenInstruct;
                if (engine === 'qwen3-local') {
                    try {
                        const localRes = await this.synthesizeLocalTts({
                            baseUrl: cfg.localTtsUrl,
                            text,
                            speaker,
                            instruct,
                            language: 'Auto',
                            timeoutMs: 60000,
                        });
                        res.writeHead(200, {
                            'Content-Type': localRes.contentType || 'audio/wav',
                            'Content-Length': localRes.audio.length,
                            'X-TTS-Engine': 'qwen3-local',
                            'Cache-Control': 'no-store',
                            'X-Content-Type-Options': 'nosniff',
                        });
                        res.end(localRes.audio);
                        return;
                    }
                    catch (localErr) {
                        if (!allowOnlineFallback) {
                            // 严格隐私边界：未显式允许在线回退时，绝不把文本静默发给微软在线 Edge！
                            this.sendJson(res, 503, {
                                ok: false,
                                localOnly: true,
                                engine: 'qwen3-local',
                                error: `本地 TTS 不可用（已阻止自动转在线 Edge，保护隐私）：${localErr instanceof Error ? localErr.message : String(localErr)}`,
                            });
                            return;
                        }
                        const fallbackAudio = await this.synthesizeTts({
                            text,
                            voice,
                            rate,
                            timeoutMs: 15000,
                        });
                        res.writeHead(200, {
                            'Content-Type': 'audio/mpeg',
                            'Content-Length': fallbackAudio.length,
                            'X-TTS-Engine': 'edge-fallback',
                            'Cache-Control': 'no-store',
                            'X-Content-Type-Options': 'nosniff',
                        });
                        res.end(fallbackAudio);
                        return;
                    }
                }
                const audio = await this.synthesizeTts({ text, voice, rate, timeoutMs: 15000 });
                res.writeHead(200, {
                    'Content-Type': 'audio/mpeg',
                    'Content-Length': audio.length,
                    'X-TTS-Engine': 'edge',
                    'Cache-Control': 'no-store',
                    'X-Content-Type-Options': 'nosniff',
                });
                res.end(audio);
            }
            catch (err) {
                this.sendJson(res, 502, {
                    ok: false,
                    error: err instanceof Error ? err.message : String(err),
                });
            }
            return;
        }
        if (method === 'POST' && subPath === '/chat') {
            try {
                const body = await this.readJsonBody(req);
                const text = typeof body.text === 'string' ? body.text.trim() : '';
                if (!text) {
                    this.sendJson(res, 400, { ok: false, error: '缺少对话内容 text' });
                    return;
                }
                const cfg = this.store.getConfig();
                const sessionId = typeof body.sessionId === 'string' && body.sessionId.trim()
                    ? body.sessionId.trim()
                    : undefined;
                const workspaceId = typeof body.workspaceId === 'string' && body.workspaceId.trim()
                    ? body.workspaceId.trim()
                    : cfg.workspaceId || undefined;
                const asrMs = typeof body.asrMs === 'number' ? body.asrMs : undefined;
                const turn = await this.session.runVoiceTurn({
                    text,
                    sessionId,
                    workspaceId,
                    voicePromptStyle: cfg.voicePromptStyle,
                });
                this.store.addTurn({
                    id: crypto.randomUUID(),
                    timestamp: Date.now(),
                    userText: text,
                    replyText: turn.replyText,
                    sessionId: turn.sessionId,
                    status: turn.status,
                    asrMs,
                    llmMs: turn.llmMs,
                });
                this.sendJson(res, 200, {
                    ok: true,
                    status: turn.status,
                    sessionId: turn.sessionId,
                    replyText: turn.replyText,
                    spokenText: turn.spokenText,
                    sentences: turn.sentences,
                    llmMs: turn.llmMs,
                });
            }
            catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                this.store.addTurn({
                    id: crypto.randomUUID(),
                    timestamp: Date.now(),
                    userText: '',
                    replyText: '',
                    sessionId: this.session.getActiveSessionId() ?? '',
                    status: 'error',
                    error: message,
                });
                this.sendJson(res, 500, { ok: false, error: message });
            }
            return;
        }
        this.sendJson(res, 404, { ok: false, error: 'Not Found' });
    }
    registerOnWebServer(web) {
        const subPaths = [
            '/health',
            '/status',
            '/config',
            '/local-tts/unload',
            '/session/new',
            '/cancel',
            '/asr',
            '/tts',
            '/chat',
        ];
        const disposers = [];
        for (const subPath of subPaths) {
            const dispose = web.register({
                kind: 'exact',
                path: `${ROUTE_PREFIX}${subPath}`,
                handler: (req, res) => {
                    const url = new URL(req.url ?? `${ROUTE_PREFIX}${subPath}`, 'http://127.0.0.1');
                    return this.dispatch(req, res, subPath, 'webserver', url.searchParams);
                },
            });
            if (typeof dispose === 'function')
                disposers.push(dispose);
        }
        return () => {
            while (disposers.length > 0) {
                try {
                    disposers.pop()?.();
                }
                catch {
                    // 忽略路由卸载异常
                }
            }
        };
    }
    createHttpServer() {
        return http.createServer((req, res) => {
            const url = new URL(req.url ?? '/', 'http://127.0.0.1');
            let subPath = '';
            if (url.pathname.startsWith(`${ROUTE_PREFIX}/`)) {
                subPath = url.pathname.slice(ROUTE_PREFIX.length);
            }
            else if (url.pathname.startsWith('/api/')) {
                subPath = url.pathname.slice('/api'.length);
            }
            if (!subPath) {
                this.sendJson(res, 404, { ok: false, error: 'Not Found' });
                return;
            }
            this.dispatch(req, res, subPath, 'standalone', url.searchParams).catch((err) => {
                this.sendJson(res, 500, {
                    ok: false,
                    error: err instanceof Error ? err.message : String(err),
                });
            });
        });
    }
    clearRetryTimer() {
        if (this.retryTimer) {
            clearTimeout(this.retryTimer);
            this.retryTimer = undefined;
        }
    }
    scheduleTakeoverRetry(port, retryMs) {
        if (this.stopped || this.server || port === 0)
            return;
        this.clearRetryTimer();
        const timer = setTimeout(async () => {
            this.retryTimer = undefined;
            if (this.stopped || this.server)
                return;
            const server = this.createHttpServer();
            try {
                await new Promise((resolve, reject) => {
                    server.once('error', reject);
                    server.listen(port, '127.0.0.1', () => resolve());
                });
                if (this.stopped) {
                    server.close();
                    return;
                }
                this.server = server;
                const addr = server.address();
                this.activePort = addr.port;
            }
            catch (err) {
                const code = err?.code;
                if (code === 'EADDRINUSE') {
                    this.scheduleTakeoverRetry(port, retryMs);
                }
            }
        }, Math.max(50, retryMs));
        if (typeof timer.unref === 'function')
            timer.unref();
        this.retryTimer = timer;
    }
    async start(port = 4321, opts = {}) {
        this.stopped = false;
        if (this.server) {
            const addr = this.server.address();
            this.activePort = addr.port;
            return {
                url: `http://127.0.0.1:${addr.port}`,
                port: addr.port,
                authToken: this.authToken,
            };
        }
        const server = this.createHttpServer();
        try {
            await new Promise((resolve, reject) => {
                server.once('error', reject);
                server.listen(port, '127.0.0.1', () => resolve());
            });
        }
        catch (err) {
            const code = err?.code;
            if (code === 'EADDRINUSE' && port !== 0) {
                this.activePort = port;
                this.scheduleTakeoverRetry(port, opts.takeoverRetryMs ?? 5000);
                return { url: `http://127.0.0.1:${port}`, port, authToken: this.authToken };
            }
            throw err;
        }
        this.clearRetryTimer();
        this.server = server;
        const addr = server.address();
        this.activePort = addr.port;
        return {
            url: `http://127.0.0.1:${addr.port}`,
            port: addr.port,
            authToken: this.authToken,
        };
    }
    async stop() {
        this.stopped = true;
        this.clearRetryTimer();
        if (!this.server)
            return;
        const s = this.server;
        this.server = undefined;
        await new Promise((resolve, reject) => {
            s.close((err) => (err ? reject(err) : resolve()));
        });
    }
}
//# sourceMappingURL=server.js.map