/**
 * 本地持久化配置与最近通话记录环形缓存
 */
import type { VoiceConfig, VoiceTurnRecord } from './types.js';
export declare const DEFAULT_VOICE_ID = "zh-CN-XiaoxiaoNeural";
export declare const DEFAULT_CONFIG: VoiceConfig;
export declare function resolveDataDir(customDir?: string): string;
export declare function normalizeRate(raw: unknown, fallback?: string): string;
export declare function sanitizeConfigPatch(current: VoiceConfig, patch: Partial<Record<string, unknown>>, allowedVoices?: Set<string>): VoiceConfig;
export declare class VoiceStore {
    readonly dataDir: string;
    readonly configPath: string;
    private config;
    private turns;
    constructor(customDir?: string, allowedVoices?: Set<string>);
    private loadConfig;
    private saveConfig;
    getConfig(): VoiceConfig;
    updateConfig(patch: Partial<Record<string, unknown>>, allowedVoices?: Set<string>): VoiceConfig;
    addTurn(record: VoiceTurnRecord): void;
    getRecentTurns(): VoiceTurnRecord[];
}
//# sourceMappingURL=store.d.ts.map