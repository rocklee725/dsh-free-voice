/**
 * 本地 RTX GPU Qwen3-TTS 1.7B 服务客户端（仅允许访问本机回环地址）
 */
export const DEFAULT_LOCAL_TTS_URL = 'http://127.0.0.1:4322';
export const DEFAULT_QWEN_SPEAKER = 'Serena';
export const DEFAULT_QWEN_INSTRUCT = '用自然放松、像真人在面对面聊天的温和语气说，语速适中';
export const QWEN_SPEAKER_PRESETS = [
    { id: 'Serena', name: 'Serena', gender: 'female', locale: 'zh-CN', style: '温柔自然女声（推荐）' },
    { id: 'Vivian', name: 'Vivian', gender: 'female', locale: 'zh-CN', style: '明亮灵动女声' },
    { id: 'Uncle_Fu', name: 'Uncle_Fu', gender: 'male', locale: 'zh-CN', style: '沉稳醇厚男声' },
    { id: 'Dylan', name: 'Dylan', gender: 'male', locale: 'zh-CN', style: '北京青年男声' },
    { id: 'Eric', name: 'Eric', gender: 'male', locale: 'zh-CN', style: '四川活泼男声' },
    { id: 'Ryan', name: 'Ryan', gender: 'male', locale: 'en-US', style: '节奏感强英文男声' },
    { id: 'Aiden', name: 'Aiden', gender: 'male', locale: 'en-US', style: '阳光美式英文男声' },
    { id: 'Ono_Anna', name: 'Ono_Anna', gender: 'female', locale: 'ja-JP', style: '轻快日语女声' },
    { id: 'Sohee', name: 'Sohee', gender: 'female', locale: 'ko-KR', style: '温暖韩语女声' },
];
export const ALLOWED_QWEN_SPEAKERS = new Set(QWEN_SPEAKER_PRESETS.map((s) => s.id));
export function isAllowedLoopbackUrl(raw) {
    try {
        const parsed = new URL(raw);
        if (parsed.protocol !== 'http:')
            return false;
        return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
    }
    catch {
        return false;
    }
}
export function normalizeLocalTtsUrl(raw, fallback = DEFAULT_LOCAL_TTS_URL) {
    if (typeof raw !== 'string')
        return fallback;
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (!trimmed || !isAllowedLoopbackUrl(trimmed))
        return fallback;
    return trimmed;
}
export async function probeLocalTts(baseUrl = DEFAULT_LOCAL_TTS_URL, timeoutMs = 1200) {
    const safeUrl = normalizeLocalTtsUrl(baseUrl);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    if (typeof timer.unref === 'function')
        timer.unref();
    try {
        const res = await fetch(`${safeUrl}/health`, { signal: ctrl.signal });
        if (!res.ok) {
            return {
                reachable: false,
                loaded: false,
                engine: 'qwen3-tts-1.7b',
                detail: `本地 Qwen3-TTS 服务异常（HTTP ${res.status}），将自动回退 Edge 音色`,
            };
        }
        const data = (await res.json());
        const loaded = Boolean(data.loaded);
        const vramUsedMb = typeof data.vramUsedMb === 'number' ? data.vramUsedMb : undefined;
        return {
            reachable: true,
            loaded,
            engine: data.engine || 'qwen3-tts-1.7b',
            vramUsedMb,
            detail: loaded
                ? `本地 GPU Qwen3-TTS 运行中${vramUsedMb ? `（约 ${(vramUsedMb / 1024).toFixed(1)} GB）` : ''}`
                : '本地 GPU Qwen3-TTS 待命中（显存已释放，说话时自动加载）',
        };
    }
    catch {
        return {
            reachable: false,
            loaded: false,
            engine: 'qwen3-tts-1.7b',
            detail: '未检测到本地 Qwen3-TTS 服务（127.0.0.1:4322），说话时将自动回退 Edge 音色',
        };
    }
    finally {
        clearTimeout(timer);
    }
}
export async function synthesizeLocalQwenTts(opts) {
    const safeUrl = normalizeLocalTtsUrl(opts.baseUrl);
    const text = opts.text.trim();
    if (!text)
        throw new Error('合成文本不能为空');
    const speaker = opts.speaker && ALLOWED_QWEN_SPEAKERS.has(opts.speaker)
        ? opts.speaker
        : DEFAULT_QWEN_SPEAKER;
    const instruct = typeof opts.instruct === 'string' ? opts.instruct.trim().slice(0, 300) : '';
    const language = typeof opts.language === 'string' && opts.language.trim() ? opts.language.trim() : 'Auto';
    const timeoutMs = opts.timeoutMs ?? 60000;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    if (typeof timer.unref === 'function')
        timer.unref();
    const onExternal = () => ctrl.abort();
    if (opts.signal) {
        if (opts.signal.aborted)
            ctrl.abort();
        else
            opts.signal.addEventListener('abort', onExternal, { once: true });
    }
    try {
        const res = await fetch(`${safeUrl}/v1/tts`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text, speaker, instruct, language }),
            signal: ctrl.signal,
        });
        if (!res.ok) {
            let msg = `本地 Qwen3-TTS 合成失败（HTTP ${res.status}）`;
            try {
                const body = (await res.json());
                if (body.detail || body.error)
                    msg = String(body.detail || body.error);
            }
            catch {
                // 保留默认提示
            }
            throw new Error(msg);
        }
        const audio = Buffer.from(await res.arrayBuffer());
        if (audio.length === 0) {
            throw new Error('本地 Qwen3-TTS 返回了空音频');
        }
        return {
            audio,
            contentType: res.headers.get('content-type') || 'audio/wav',
        };
    }
    finally {
        clearTimeout(timer);
        if (opts.signal)
            opts.signal.removeEventListener('abort', onExternal);
    }
}
export async function unloadLocalTts(baseUrl = DEFAULT_LOCAL_TTS_URL, timeoutMs = 8000) {
    const safeUrl = normalizeLocalTtsUrl(baseUrl);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    if (typeof timer.unref === 'function')
        timer.unref();
    try {
        const res = await fetch(`${safeUrl}/v1/unload`, {
            method: 'POST',
            signal: ctrl.signal,
        });
        if (!res.ok) {
            return { ok: false, error: `释放显存失败（HTTP ${res.status}）` };
        }
        return { ok: true };
    }
    catch (err) {
        return {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
        };
    }
    finally {
        clearTimeout(timer);
    }
}
//# sourceMappingURL=local-tts.js.map