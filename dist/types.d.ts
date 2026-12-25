/**
 * dsh-free-voice 类型定义
 */
export type TtsEngine = 'edge' | 'qwen3-local';
export interface VoiceOption {
    id: string;
    name: string;
    gender: 'female' | 'male';
    locale: string;
    style: string;
}
export interface LocalTtsStatus {
    reachable: boolean;
    loaded: boolean;
    engine: string;
    vramUsedMb?: number;
    detail: string;
}
export interface VoiceConfig {
    ttsEngine: TtsEngine;
    allowOnlineFallback: boolean;
    localTtsUrl: string;
    qwenSpeaker: string;
    qwenInstruct: string;
    voice: string;
    rate: string;
    silenceMs: number;
    vadThreshold: number;
    bargeInEnabled: boolean;
    voicePromptStyle: boolean;
    workspaceId: string;
    language: string;
}
export type VoiceTurnStatus = 'completed' | 'input_required' | 'timeout' | 'cancelled' | 'error';
export interface VoiceTurnRecord {
    id: string;
    timestamp: number;
    userText: string;
    replyText: string;
    sessionId: string;
    status: VoiceTurnStatus;
    asrMs?: number;
    llmMs?: number;
    error?: string;
}
export type AsrMode = 'dsh-speech-to-text' | 'local-sensevoice' | 'unavailable';
export interface AsrStatus {
    ready: boolean;
    mode: AsrMode;
    detail: string;
}
export interface WorkspaceOption {
    id: string;
    title: string;
    path: string;
}
export interface SessionRecordLike {
    event?: {
        seq?: number;
        type?: string;
        data?: Record<string, unknown>;
    };
}
export interface SessionStateLike {
    cursor: number;
    status?: string;
    pendingInput?: string[];
}
export interface SessionWaitResultLike {
    reason: 'idle' | 'input-required' | 'timeout' | string;
    state?: {
        pendingInput?: string[];
    };
    output?: {
        records?: SessionRecordLike[];
    };
}
export interface SessionControllerLike {
    create(input: {
        workspaceId?: string;
    }): Promise<{
        sessionId: string;
    }>;
    state(input: {
        sessionId: string;
    }, signal?: AbortSignal): Promise<SessionStateLike>;
    prompt(input: {
        requestId: string;
        sessionId: string;
        mode: 'queue' | string;
        content: Array<{
            type: 'text';
            text: string;
        }>;
        clientTimeZone?: string;
    }, signal?: AbortSignal): Promise<unknown>;
    wait(input: {
        sessionId: string;
        afterSeq: number;
        timeoutMs: number;
        maxMessages: number;
    }, signal?: AbortSignal): Promise<SessionWaitResultLike>;
    cancel(input: {
        sessionId: string;
    }): Promise<unknown>;
}
export interface WorkspaceRegistryLike {
    list(): Array<{
        id: string;
        title?: string;
        path: string;
    }>;
}
export interface SpeechProviderSnapshotLike {
    id: string;
    name?: string;
    location?: 'host-local' | 'cloud' | string;
    languages?: readonly string[];
    preparation?: {
        phase?: string;
    };
}
export interface SpeechSnapshotLike {
    providers?: readonly SpeechProviderSnapshotLike[];
    selection?: {
        mode?: string;
        providerId?: string;
        language?: string;
    };
}
export interface SpeechToTextLike {
    snapshot(): SpeechSnapshotLike;
    prepare?(id: string, options?: Record<string, unknown>): void;
    resolve(request: {
        audio: Uint8Array;
        providerId?: string;
        language?: string;
    }): unknown;
    transcribe(spec: unknown, signal: AbortSignal): Promise<{
        text: string;
        audioSeconds?: number;
        inferenceSeconds?: number;
    }>;
}
export interface VoiceStatusSnapshot {
    version: string;
    port: number;
    config: VoiceConfig;
    voices: VoiceOption[];
    qwenSpeakers: VoiceOption[];
    localTtsStatus: LocalTtsStatus;
    workspaces: WorkspaceOption[];
    activeSessionId: string | null;
    activeTurnRunning: boolean;
    asrStatus: AsrStatus;
    hostReady: {
        sessionController: boolean;
        workspaceRegistry: boolean;
        speechToText: boolean;
    };
    recentTurns: VoiceTurnRecord[];
}
//# sourceMappingURL=types.d.ts.map