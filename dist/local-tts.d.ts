/**
 * 本地 RTX GPU Qwen3-TTS 1.7B 服务客户端（仅允许访问本机回环地址）
 */
import type { LocalTtsStatus, VoiceOption } from './types.js';
export declare const DEFAULT_LOCAL_TTS_URL = "http://127.0.0.1:4322";
export declare const DEFAULT_QWEN_SPEAKER = "Serena";
export declare const DEFAULT_QWEN_INSTRUCT = "\u7528\u81EA\u7136\u653E\u677E\u3001\u50CF\u771F\u4EBA\u5728\u9762\u5BF9\u9762\u804A\u5929\u7684\u6E29\u548C\u8BED\u6C14\u8BF4\uFF0C\u8BED\u901F\u9002\u4E2D";
export declare const QWEN_SPEAKER_PRESETS: VoiceOption[];
export declare const ALLOWED_QWEN_SPEAKERS: Set<string>;
export declare function isAllowedLoopbackUrl(raw: string): boolean;
export declare function normalizeLocalTtsUrl(raw: unknown, fallback?: string): string;
export declare function probeLocalTts(baseUrl?: string, timeoutMs?: number): Promise<LocalTtsStatus>;
export declare function synthesizeLocalQwenTts(opts: {
    baseUrl?: string;
    text: string;
    speaker?: string;
    instruct?: string;
    language?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
}): Promise<{
    audio: Buffer;
    contentType: string;
}>;
export declare function unloadLocalTts(baseUrl?: string, timeoutMs?: number): Promise<{
    ok: boolean;
    error?: string;
}>;
//# sourceMappingURL=local-tts.d.ts.map