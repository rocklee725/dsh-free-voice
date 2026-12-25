/**
 * dsh-free-voice HTTP 控制服务与同源 webServer 代理注册（零第三方依赖）
 * - 默认 free 0-VRAM Edge 音色；当选择 qwen3-local 时，默认严格本地模式（allowOnlineFallback: false）
 * - 本地失败/超时/中止且未显式允许在线回退时，返回 HTTP 503 { ok: false, localOnly: true }，绝不静默外发文本到在线 Edge
 * - 优先挂载到宿主 webServer 同源路径 /api/dsh-free-voice/*（此时不监听旧端口 4321）
 * - 严格校验 loopback Host、Origin 同源、拒绝 Sec-Fetch-Site: cross-site、移除通配 CORS
 * - 业务接口强制校验 X-DSH-Plugin-Client: dsh-free-voice
 * - 独立监听模式额外强制 Authorization: Bearer <token>
 */
import * as http from 'node:http';
import { LocalAsrEngine } from './asr.js';
import { VoiceStore } from './store.js';
import type { LocalTtsStatus, VoiceStatusSnapshot } from './types.js';
import { VoiceSessionController } from './voice-session.js';
export declare const PLUGIN_ID = "dsh-free-voice";
export declare const PLUGIN_VERSION = "0.4.0";
export declare const ROUTE_PREFIX = "/api/dsh-free-voice";
export declare const CLIENT_HEADER = "x-dsh-plugin-client";
export interface WebServerRoute {
    kind: 'exact';
    path: string;
    handler: (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void> | void;
}
export interface WebServerLike {
    register(route: WebServerRoute): (() => void) | void;
}
export declare function validateIncomingRequest(req: http.IncomingMessage, opts: {
    requireClientHeader: boolean;
    bearerToken?: string;
}): {
    ok: true;
} | {
    ok: false;
    status: number;
    error: string;
};
export type TtsSynthesizerFn = (opts: {
    text: string;
    voice?: string;
    rate?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
}) => Promise<Buffer>;
export type LocalTtsSynthesizerFn = (opts: {
    baseUrl?: string;
    text: string;
    speaker?: string;
    instruct?: string;
    language?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
}) => Promise<{
    audio: Buffer;
    contentType: string;
}>;
export type LocalTtsProbeFn = (baseUrl: string) => Promise<LocalTtsStatus>;
export type LocalTtsUnloadFn = (baseUrl: string) => Promise<{
    ok: boolean;
    error?: string;
}>;
export interface VoiceControlServerDeps {
    store: VoiceStore;
    asr: LocalAsrEngine;
    session: VoiceSessionController;
    synthesizeTts?: TtsSynthesizerFn;
    synthesizeLocalTts?: LocalTtsSynthesizerFn;
    probeLocalTts?: LocalTtsProbeFn;
    unloadLocalTts?: LocalTtsUnloadFn;
    authToken?: string;
}
export declare class VoiceControlServer {
    private readonly store;
    private readonly asr;
    private readonly session;
    private readonly synthesizeTts;
    private readonly synthesizeLocalTts;
    private readonly probeLocalTtsFn;
    private readonly unloadLocalTtsFn;
    private readonly authToken;
    private server?;
    private retryTimer?;
    private activePort;
    private stopped;
    constructor(deps: VoiceControlServerDeps);
    getAuthToken(): string;
    getSnapshot(): Promise<VoiceStatusSnapshot>;
    private sendJson;
    private readRawBody;
    private readJsonBody;
    private dispatch;
    registerOnWebServer(web: WebServerLike): () => void;
    private createHttpServer;
    private clearRetryTimer;
    private scheduleTakeoverRetry;
    start(port?: number, opts?: {
        takeoverRetryMs?: number;
    }): Promise<{
        url: string;
        port: number;
        authToken: string;
    }>;
    stop(): Promise<void>;
}
//# sourceMappingURL=server.d.ts.map