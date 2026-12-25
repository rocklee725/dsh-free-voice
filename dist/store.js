/**
 * 本地持久化配置与最近通话记录环形缓存
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ALLOWED_QWEN_SPEAKERS, DEFAULT_LOCAL_TTS_URL, DEFAULT_QWEN_INSTRUCT, DEFAULT_QWEN_SPEAKER, normalizeLocalTtsUrl, } from './local-tts.js';
export const DEFAULT_VOICE_ID = 'zh-CN-XiaoxiaoNeural';
export const DEFAULT_CONFIG = {
    ttsEngine: 'edge',
    allowOnlineFallback: false,
    localTtsUrl: DEFAULT_LOCAL_TTS_URL,
    qwenSpeaker: DEFAULT_QWEN_SPEAKER,
    qwenInstruct: DEFAULT_QWEN_INSTRUCT,
    voice: DEFAULT_VOICE_ID,
    rate: '+0%',
    silenceMs: 1200,
    vadThreshold: 0.022,
    bargeInEnabled: true,
    voicePromptStyle: true,
    workspaceId: '',
    language: 'auto',
};
const MAX_RECENT_TURNS = 30;
const RATE_RE = /^[+-]?\d{1,3}%$/;
const ALLOWED_ENGINES = new Set(['edge', 'qwen3-local']);
export function resolveDataDir(customDir) {
    if (customDir && customDir.trim())
        return path.resolve(customDir.trim());
    return path.join(os.homedir(), '.dsh', 'plugins-data', 'dsh-free-voice');
}
export function normalizeRate(raw, fallback = DEFAULT_CONFIG.rate) {
    if (typeof raw !== 'string')
        return fallback;
    const trimmed = raw.trim();
    if (!RATE_RE.test(trimmed))
        return fallback;
    const num = Number.parseInt(trimmed.slice(0, -1), 10);
    if (!Number.isFinite(num))
        return fallback;
    const clamped = Math.max(-50, Math.min(100, num));
    return `${clamped >= 0 ? '+' : ''}${clamped}%`;
}
export function sanitizeConfigPatch(current, patch, allowedVoices) {
    const next = { ...current };
    if (typeof patch.ttsEngine === 'string' && ALLOWED_ENGINES.has(patch.ttsEngine)) {
        next.ttsEngine = patch.ttsEngine;
    }
    if (typeof patch.allowOnlineFallback === 'boolean') {
        next.allowOnlineFallback = patch.allowOnlineFallback;
    }
    if (patch.localTtsUrl !== undefined) {
        next.localTtsUrl = normalizeLocalTtsUrl(patch.localTtsUrl, next.localTtsUrl);
    }
    if (typeof patch.qwenSpeaker === 'string' && ALLOWED_QWEN_SPEAKERS.has(patch.qwenSpeaker.trim())) {
        next.qwenSpeaker = patch.qwenSpeaker.trim();
    }
    if (typeof patch.qwenInstruct === 'string') {
        next.qwenInstruct = patch.qwenInstruct.trim().slice(0, 300);
    }
    if (typeof patch.voice === 'string' && patch.voice.trim()) {
        const candidate = patch.voice.trim();
        if (!allowedVoices || allowedVoices.has(candidate)) {
            next.voice = candidate;
        }
    }
    if (patch.rate !== undefined) {
        next.rate = normalizeRate(patch.rate, next.rate);
    }
    if (typeof patch.silenceMs === 'number' && Number.isFinite(patch.silenceMs)) {
        next.silenceMs = Math.round(Math.max(500, Math.min(3500, patch.silenceMs)));
    }
    if (typeof patch.vadThreshold === 'number' && Number.isFinite(patch.vadThreshold)) {
        next.vadThreshold = Number(Math.max(0.006, Math.min(0.12, patch.vadThreshold)).toFixed(4));
    }
    if (typeof patch.bargeInEnabled === 'boolean') {
        next.bargeInEnabled = patch.bargeInEnabled;
    }
    if (typeof patch.voicePromptStyle === 'boolean') {
        next.voicePromptStyle = patch.voicePromptStyle;
    }
    if (typeof patch.workspaceId === 'string') {
        next.workspaceId = patch.workspaceId.trim();
    }
    if (typeof patch.language === 'string' && patch.language.trim()) {
        next.language = patch.language.trim();
    }
    return next;
}
export class VoiceStore {
    dataDir;
    configPath;
    config;
    turns = [];
    constructor(customDir, allowedVoices) {
        this.dataDir = resolveDataDir(customDir);
        this.configPath = path.join(this.dataDir, 'config.json');
        this.config = this.loadConfig(allowedVoices);
    }
    loadConfig(allowedVoices) {
        try {
            if (!fs.existsSync(this.configPath))
                return { ...DEFAULT_CONFIG };
            const raw = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
            if (!raw || typeof raw !== 'object' || Array.isArray(raw))
                return { ...DEFAULT_CONFIG };
            return sanitizeConfigPatch(DEFAULT_CONFIG, raw, allowedVoices);
        }
        catch {
            return { ...DEFAULT_CONFIG };
        }
    }
    saveConfig() {
        fs.mkdirSync(this.dataDir, { recursive: true });
        const tmpPath = `${this.configPath}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmpPath, `${JSON.stringify(this.config, null, 2)}\n`, 'utf8');
        fs.renameSync(tmpPath, this.configPath);
    }
    getConfig() {
        return { ...this.config };
    }
    updateConfig(patch, allowedVoices) {
        this.config = sanitizeConfigPatch(this.config, patch, allowedVoices);
        try {
            this.saveConfig();
        }
        catch {
            // 磁盘只读等极端情况保留内存状态
        }
        return this.getConfig();
    }
    addTurn(record) {
        this.turns.unshift(record);
        if (this.turns.length > MAX_RECENT_TURNS) {
            this.turns.length = MAX_RECENT_TURNS;
        }
    }
    getRecentTurns() {
        return [...this.turns];
    }
}
//# sourceMappingURL=store.js.map