/**
 * 零依赖 Microsoft Edge 神经语音合成（TTS）+ 口语清洗与分句
 * - 完整实现 Sec-MS-GEC v2（CS64 + adjusted SHA-256），免 API Key、0 显存、0 费用
 * - 自动处理时钟偏移（403 Date 响应头）与 RFC 6455 分片帧
 */
import type { VoiceOption } from './types.js';
export declare const VOICE_PRESETS: VoiceOption[];
export declare const ALLOWED_VOICE_IDS: Set<string>;
export declare function generateSecMsGecV2(unixSeconds?: number): string;
export declare function synthesizeEdgeTts(opts: {
    text: string;
    voice?: string;
    rate?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
}): Promise<Buffer>;
export declare function cleanForSpeech(markdown: string): string;
export declare function splitSpokenSentences(input: string, maxChunkChars?: number): string[];
//# sourceMappingURL=edge-tts.d.ts.map