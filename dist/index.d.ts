/**
 * DeepSeek Harness 独立插件：自由语音通话（dsh-free-voice）
 * - 零费用、零显存：本地离线 SenseVoice INT8 + Microsoft Edge 免费神经音色
 * - 不声明强制 inject，确保在任何 DSH 配置下都能安全激活
 * - 可选服务通过 subCtx.effect 动态绑定，确保热重载干净卸载
 */
import { LocalAsrEngine, parseWavPcm16, stripSenseVoiceTags } from './asr.js';
import { ALLOWED_VOICE_IDS, cleanForSpeech, generateSecMsGecV2, splitSpokenSentences, synthesizeEdgeTts, VOICE_PRESETS } from './edge-tts.js';
import { PLUGIN_VERSION, VoiceControlServer } from './server.js';
import { DEFAULT_CONFIG, DEFAULT_VOICE_ID, normalizeRate, resolveDataDir, sanitizeConfigPatch, VoiceStore } from './store.js';
import type { AsrMode, AsrStatus, SessionControllerLike, SpeechToTextLike, VoiceConfig, VoiceOption, VoiceStatusSnapshot, VoiceTurnRecord, VoiceTurnStatus, WorkspaceOption, WorkspaceRegistryLike } from './types.js';
import { extractAssistantText, VoiceSessionController } from './voice-session.js';
export declare const name = "dsh-free-voice";
export interface FreeVoicePluginConfig {
    autoStart?: boolean;
    port?: number;
    dataDir?: string;
}
export interface CordisLikeContext {
    get?(key: string): unknown;
    inject?(deps: string[], callback: (childCtx: CordisLikeContext) => unknown): unknown;
    effect(callback: () => (() => void | Promise<void>) | void, label?: string): unknown;
    [key: string]: unknown;
}
export declare function apply(ctx: CordisLikeContext, config?: FreeVoicePluginConfig): void;
export { ALLOWED_VOICE_IDS, DEFAULT_CONFIG, DEFAULT_VOICE_ID, LocalAsrEngine, PLUGIN_VERSION, VOICE_PRESETS, VoiceControlServer, VoiceSessionController, VoiceStore, cleanForSpeech, extractAssistantText, generateSecMsGecV2, normalizeRate, parseWavPcm16, resolveDataDir, sanitizeConfigPatch, splitSpokenSentences, stripSenseVoiceTags, synthesizeEdgeTts, type AsrMode, type AsrStatus, type SessionControllerLike, type SpeechToTextLike, type VoiceConfig, type VoiceOption, type VoiceStatusSnapshot, type VoiceTurnRecord, type VoiceTurnStatus, type WorkspaceOption, type WorkspaceRegistryLike, };
//# sourceMappingURL=index.d.ts.map