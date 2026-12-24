/**
 * 自由语音会话控制器
 * - 真实驱动宿主 ctx.sessionController 与 ctx.workspaceRegistry
 * - 支持开口打断时立即中止上一轮对话并取消宿主任务
 * - 严格过滤 reasoning 思考块，只把口语化正文送入语音合成
 */
import * as crypto from 'node:crypto';
import { cleanForSpeech, splitSpokenSentences } from './edge-tts.js';
const VOICE_STYLE_PREFIX = '[语音通话模式：请用自然简洁的口语回答，控制在 2～5 句话以内，避免冗长表格或大段代码，除非我明确要求详细展开]\n';
export function extractAssistantText(records) {
    const ordered = [...records].sort((a, b) => (a.event?.seq ?? 0) - (b.event?.seq ?? 0));
    const messages = [];
    for (const record of ordered) {
        const ev = record.event;
        if (!ev || ev.type !== 'assistant/message')
            continue;
        const data = ev.data;
        if (!data || typeof data !== 'object')
            continue;
        const message = data.message;
        const content = message?.content;
        if (typeof content === 'string') {
            const trimmed = content.trim();
            if (trimmed)
                messages.push(trimmed);
            continue;
        }
        if (Array.isArray(content)) {
            const parts = [];
            for (const block of content) {
                if (typeof block === 'string') {
                    if (block.trim())
                        parts.push(block.trim());
                    continue;
                }
                if (block && typeof block === 'object') {
                    const rec = block;
                    // 严格跳过 reasoning 思考块
                    if (rec.type === 'text' && typeof rec.text === 'string' && rec.text.trim()) {
                        parts.push(rec.text.trim());
                    }
                }
            }
            if (parts.length > 0) {
                messages.push(parts.join('\n\n'));
            }
        }
    }
    return messages.join('\n\n').trim();
}
export class VoiceSessionController {
    sessionController;
    workspaceRegistry;
    activeSessionId = null;
    activeAbortController = null;
    activeTurnRunning = false;
    setSessionController(ctrl) {
        this.sessionController = ctrl;
    }
    setWorkspaceRegistry(reg) {
        this.workspaceRegistry = reg;
    }
    getReadiness() {
        return {
            sessionController: Boolean(this.sessionController),
            workspaceRegistry: Boolean(this.workspaceRegistry),
        };
    }
    getActiveSessionId() {
        return this.activeSessionId;
    }
    isTurnRunning() {
        return this.activeTurnRunning;
    }
    resetSession() {
        this.activeSessionId = null;
    }
    listWorkspaces() {
        if (!this.workspaceRegistry || typeof this.workspaceRegistry.list !== 'function') {
            return [];
        }
        try {
            return this.workspaceRegistry.list().map((w) => ({
                id: w.id,
                title: w.title?.trim() || w.path,
                path: w.path,
            }));
        }
        catch {
            return [];
        }
    }
    resolveTargetWorkspaceId(preferredWorkspaceId) {
        const list = this.listWorkspaces();
        if (preferredWorkspaceId && list.some((w) => w.id === preferredWorkspaceId)) {
            return preferredWorkspaceId;
        }
        return list[0]?.id;
    }
    async ensureSession(existingSessionId, preferredWorkspaceId, signal) {
        const ctrl = this.sessionController;
        if (!ctrl) {
            throw new Error('DSH 会话服务（sessionController）尚未就绪，请稍后再试');
        }
        const candidate = existingSessionId || this.activeSessionId || undefined;
        if (candidate) {
            try {
                const st = await ctrl.state({ sessionId: candidate }, signal);
                this.activeSessionId = candidate;
                return { sessionId: candidate, afterSeq: st.cursor };
            }
            catch (err) {
                if (signal?.aborted)
                    throw err;
                // 旧会话已删除或不可用，自动新建
            }
        }
        const workspaceId = this.resolveTargetWorkspaceId(preferredWorkspaceId);
        const created = await ctrl.create(workspaceId ? { workspaceId } : {});
        const st = await ctrl.state({ sessionId: created.sessionId }, signal);
        this.activeSessionId = created.sessionId;
        return { sessionId: created.sessionId, afterSeq: st.cursor };
    }
    async cancelActiveTurn(sessionId) {
        if (this.activeAbortController) {
            this.activeAbortController.abort();
            this.activeAbortController = null;
        }
        this.activeTurnRunning = false;
        const target = sessionId || this.activeSessionId;
        if (target && this.sessionController) {
            try {
                await this.sessionController.cancel({ sessionId: target });
            }
            catch {
                // 忽略已结束或不存在的会话
            }
        }
    }
    async runVoiceTurn(input) {
        const ctrl = this.sessionController;
        if (!ctrl) {
            throw new Error('DSH 会话服务（sessionController）尚未就绪，请稍后再试');
        }
        // 开口打断场景：如果上一轮还在跑，先取消
        if (this.activeTurnRunning) {
            await this.cancelActiveTurn(input.sessionId);
        }
        const t0 = Date.now();
        const turnAbort = new AbortController();
        this.activeAbortController = turnAbort;
        this.activeTurnRunning = true;
        const onExternalAbort = () => turnAbort.abort();
        if (input.signal) {
            if (input.signal.aborted) {
                turnAbort.abort();
            }
            else {
                input.signal.addEventListener('abort', onExternalAbort, { once: true });
            }
        }
        let resolvedSessionId = input.sessionId || this.activeSessionId || '';
        try {
            const { sessionId, afterSeq } = await this.ensureSession(input.sessionId, input.workspaceId, turnAbort.signal);
            resolvedSessionId = sessionId;
            const promptText = input.voicePromptStyle !== false ? `${VOICE_STYLE_PREFIX}${input.text}` : input.text;
            const requestId = `voice-${crypto.randomUUID()}`;
            const timeZone = (() => {
                try {
                    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
                }
                catch {
                    return undefined;
                }
            })();
            await ctrl.prompt({
                requestId,
                sessionId,
                mode: 'queue',
                content: [{ type: 'text', text: promptText }],
                ...(timeZone ? { clientTimeZone: timeZone } : {}),
            }, turnAbort.signal);
            const maxWaitMs = input.maxWaitMs ?? 3 * 60 * 1000;
            const waitSliceMs = input.waitSliceMs ?? 12000;
            const deadlineAt = Date.now() + maxWaitMs;
            let lastRecords = [];
            while (Date.now() < deadlineAt) {
                if (turnAbort.signal.aborted) {
                    await ctrl.cancel({ sessionId }).catch(() => { });
                    return {
                        status: 'cancelled',
                        sessionId,
                        replyText: '已打断当前回答。',
                        spokenText: '',
                        sentences: [],
                        llmMs: Date.now() - t0,
                    };
                }
                const remaining = Math.max(1000, deadlineAt - Date.now());
                const slice = Math.min(waitSliceMs, remaining);
                let res;
                try {
                    res = await ctrl.wait({
                        sessionId,
                        afterSeq,
                        timeoutMs: slice,
                        maxMessages: 20,
                    }, turnAbort.signal);
                }
                catch (err) {
                    if (turnAbort.signal.aborted) {
                        await ctrl.cancel({ sessionId }).catch(() => { });
                        return {
                            status: 'cancelled',
                            sessionId,
                            replyText: '已打断当前回答。',
                            spokenText: '',
                            sentences: [],
                            llmMs: Date.now() - t0,
                        };
                    }
                    throw err;
                }
                if (res.output?.records?.length) {
                    lastRecords = res.output.records;
                }
                if (res.reason === 'idle') {
                    const replyText = extractAssistantText(lastRecords) || '已完成处理。';
                    const spokenText = cleanForSpeech(replyText);
                    return {
                        status: 'completed',
                        sessionId,
                        replyText,
                        spokenText,
                        sentences: splitSpokenSentences(spokenText),
                        llmMs: Date.now() - t0,
                    };
                }
                if (res.reason === 'input-required') {
                    const base = extractAssistantText(lastRecords);
                    const pending = res.state?.pendingInput ?? [];
                    const hint = pending.includes('approval')
                        ? '请在电脑端确认审批'
                        : pending.includes('question')
                            ? '请在电脑端回答提问'
                            : '请在电脑端完成操作';
                    const replyText = base ? `${base}\n\n（${hint}）` : `需要你配合：${hint}。`;
                    const spokenText = cleanForSpeech(replyText);
                    return {
                        status: 'input_required',
                        sessionId,
                        replyText,
                        spokenText,
                        sentences: splitSpokenSentences(spokenText),
                        llmMs: Date.now() - t0,
                    };
                }
            }
            const partial = extractAssistantText(lastRecords);
            const replyText = partial
                ? `${partial}\n\n（思考时间较长，仍在电脑端继续运行）`
                : '思考时间较长，仍在后台继续运行。';
            const spokenText = cleanForSpeech(replyText);
            return {
                status: 'timeout',
                sessionId,
                replyText,
                spokenText,
                sentences: splitSpokenSentences(spokenText),
                llmMs: Date.now() - t0,
            };
        }
        catch (err) {
            if (turnAbort.signal.aborted) {
                if (resolvedSessionId) {
                    await ctrl.cancel({ sessionId: resolvedSessionId }).catch(() => { });
                }
                return {
                    status: 'cancelled',
                    sessionId: resolvedSessionId,
                    replyText: '已打断当前回答。',
                    spokenText: '',
                    sentences: [],
                    llmMs: Date.now() - t0,
                };
            }
            throw err;
        }
        finally {
            if (input.signal) {
                input.signal.removeEventListener('abort', onExternalAbort);
            }
            if (this.activeAbortController === turnAbort) {
                this.activeAbortController = null;
                this.activeTurnRunning = false;
            }
        }
    }
}
//# sourceMappingURL=voice-session.js.map