/**
 * dsh-free-voice 本地 HTTP 控制服务（仅绑定 127.0.0.1:4321）
 * - 支持在本地 GPU Qwen3-TTS 1.7B 真人音色与微软 Edge 免费音色之间无缝切换
 * - 本地 GPU 服务不可用或报错时自动无感回退至 Edge，确保对话不中断
 */
import { LocalAsrEngine } from './asr.js';
import { VoiceStore } from './store.js';
import type { LocalTtsStatus, VoiceStatusSnapshot } from './types.js';
import { VoiceSessionController } from './voice-session.js';
export declare const PLUGIN_VERSION = "0.3.0";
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
}
export declare class VoiceControlServer {
    private readonly store;
    private readonly asr;
    private readonly session;
    private readonly synthesizeTts;
    private readonly synthesizeLocalTts;
    private readonly probeLocalTtsFn;
    private readonly unloadLocalTtsFn;
    private server?;
    private retryTimer?;
    private activePort;
    private stopped;
    constructor(deps: VoiceControlServerDeps);
    getSnapshot(): Promise<VoiceStatusSnapshot>;
    private sendJson;
    private readRawBody;
    private readJsonBody;
    private createHttpServer;
    private clearRetryTimer;
    private scheduleTakeoverRetry;
    start(port?: number, opts?: {
        takeoverRetryMs?: number;
    }): Promise<{
        url: string;
        port: number;
    }>;
    stop(): Promise<void>;
}
//# sourceMappingURL=server.d.ts.map