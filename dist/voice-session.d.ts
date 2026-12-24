/**
 * 自由语音会话控制器
 * - 真实驱动宿主 ctx.sessionController 与 ctx.workspaceRegistry
 * - 支持开口打断时立即中止上一轮对话并取消宿主任务
 * - 严格过滤 reasoning 思考块，只把口语化正文送入语音合成
 */
import type { SessionControllerLike, SessionRecordLike, VoiceTurnStatus, WorkspaceOption, WorkspaceRegistryLike } from './types.js';
export declare function extractAssistantText(records: SessionRecordLike[]): string;
export interface VoiceTurnResult {
    status: VoiceTurnStatus;
    sessionId: string;
    replyText: string;
    spokenText: string;
    sentences: string[];
    llmMs: number;
}
export declare class VoiceSessionController {
    private sessionController?;
    private workspaceRegistry?;
    private activeSessionId;
    private activeAbortController;
    private activeTurnRunning;
    setSessionController(ctrl?: SessionControllerLike): void;
    setWorkspaceRegistry(reg?: WorkspaceRegistryLike): void;
    getReadiness(): {
        sessionController: boolean;
        workspaceRegistry: boolean;
    };
    getActiveSessionId(): string | null;
    isTurnRunning(): boolean;
    resetSession(): void;
    listWorkspaces(): WorkspaceOption[];
    private resolveTargetWorkspaceId;
    private ensureSession;
    cancelActiveTurn(sessionId?: string): Promise<void>;
    runVoiceTurn(input: {
        text: string;
        sessionId?: string;
        workspaceId?: string;
        voicePromptStyle?: boolean;
        maxWaitMs?: number;
        waitSliceMs?: number;
        signal?: AbortSignal;
    }): Promise<VoiceTurnResult>;
}
//# sourceMappingURL=voice-session.d.ts.map