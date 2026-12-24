/**
 * dsh-free-voice 本地 HTTP 控制服务（仅绑定 127.0.0.1:4321）
 */
import { LocalAsrEngine } from './asr.js';
import { VoiceStore } from './store.js';
import type { VoiceStatusSnapshot } from './types.js';
import { VoiceSessionController } from './voice-session.js';
export declare const PLUGIN_VERSION = "0.2.0";
export type TtsSynthesizerFn = (opts: {
    text: string;
    voice?: string;
    rate?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
}) => Promise<Buffer>;
export interface VoiceControlServerDeps {
    store: VoiceStore;
    asr: LocalAsrEngine;
    session: VoiceSessionController;
    synthesizeTts?: TtsSynthesizerFn;
}
export declare class VoiceControlServer {
    private readonly store;
    private readonly asr;
    private readonly session;
    private readonly synthesizeTts;
    private server?;
    private retryTimer?;
    private activePort;
    private stopped;
    constructor(deps: VoiceControlServerDeps);
    getSnapshot(): VoiceStatusSnapshot;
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