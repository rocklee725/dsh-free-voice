/**
 * DeepSeek Harness 独立插件：自由语音通话（dsh-free-voice）
 * - 支持本地 GPU Qwen3-TTS 1.7B 真人音色与微软 Edge 免费音色无缝切换
 * - 本地识别复用 SenseVoice INT8（0 显存 CPU）
 * - 不声明强制 inject，可选服务通过 subCtx.effect 动态绑定，确保热重载干净卸载
 */

import { LocalAsrEngine, parseWavPcm16, stripSenseVoiceTags } from './asr.js';
import {
  ALLOWED_VOICE_IDS,
  cleanForSpeech,
  generateSecMsGecV2,
  splitSpokenSentences,
  synthesizeEdgeTts,
  VOICE_PRESETS,
} from './edge-tts.js';
import {
  ALLOWED_QWEN_SPEAKERS,
  DEFAULT_LOCAL_TTS_URL,
  DEFAULT_QWEN_INSTRUCT,
  DEFAULT_QWEN_SPEAKER,
  isAllowedLoopbackUrl,
  normalizeLocalTtsUrl,
  probeLocalTts,
  QWEN_SPEAKER_PRESETS,
  synthesizeLocalQwenTts,
  unloadLocalTts,
} from './local-tts.js';
import {
  CLIENT_HEADER,
  PLUGIN_ID,
  PLUGIN_VERSION,
  ROUTE_PREFIX,
  VoiceControlServer,
  validateIncomingRequest,
  type WebServerLike,
  type WebServerRoute,
} from './server.js';
import {
  DEFAULT_CONFIG,
  DEFAULT_VOICE_ID,
  normalizeRate,
  resolveDataDir,
  sanitizeConfigPatch,
  VoiceStore,
} from './store.js';
import type {
  AsrMode,
  AsrStatus,
  LocalTtsStatus,
  SessionControllerLike,
  SpeechToTextLike,
  TtsEngine,
  VoiceConfig,
  VoiceOption,
  VoiceStatusSnapshot,
  VoiceTurnRecord,
  VoiceTurnStatus,
  WorkspaceOption,
  WorkspaceRegistryLike,
} from './types.js';
import { extractAssistantText, VoiceSessionController } from './voice-session.js';

export const name = PLUGIN_ID;

export interface FreeVoicePluginConfig {
  autoStart?: boolean;
  port?: number;
  dataDir?: string;
  authToken?: string;
}

export interface CordisLikeContext {
  get?(key: string): unknown;
  inject?(deps: string[], callback: (childCtx: CordisLikeContext) => unknown): unknown;
  effect(callback: () => (() => void | Promise<void>) | void, label?: string): unknown;
  [key: string]: unknown;
}

function bindOptional<T>(
  ctx: CordisLikeContext,
  serviceName: string,
  onReady: (svc: T) => (() => void) | void
): void {
  const direct = (typeof ctx.get === 'function' ? ctx.get(serviceName) : ctx[serviceName]) as
    | T
    | undefined;
  if (direct) {
    ctx.effect(() => onReady(direct), `dsh-free-voice:bind:${serviceName}`);
    return;
  }

  if (typeof ctx.inject === 'function') {
    ctx.inject([serviceName], (subCtx) => {
      const svc = (
        typeof subCtx.get === 'function' ? subCtx.get(serviceName) : subCtx[serviceName]
      ) as T | undefined;
      if (!svc) return;
      subCtx.effect(() => onReady(svc), `dsh-free-voice:bind:${serviceName}`);
    });
  }
}

function getWebServer(ctx: CordisLikeContext): WebServerLike | undefined {
  const candidate = (typeof ctx.get === 'function' ? ctx.get('webServer') : ctx.webServer) as
    | Partial<WebServerLike>
    | undefined;
  if (candidate && typeof candidate.register === 'function') {
    return candidate as WebServerLike;
  }
  return undefined;
}

export function apply(ctx: CordisLikeContext, config: FreeVoicePluginConfig = {}): void {
  const store = new VoiceStore(config.dataDir, ALLOWED_VOICE_IDS);
  const asr = new LocalAsrEngine();
  const session = new VoiceSessionController();
  const server = new VoiceControlServer({
    store,
    asr,
    session,
    authToken: config.authToken,
  });

  bindOptional<SessionControllerLike>(ctx, 'sessionController', (ctrl) => {
    session.setSessionController(ctrl);
    return () => session.setSessionController(undefined);
  });

  bindOptional<WorkspaceRegistryLike>(ctx, 'workspaceRegistry', (reg) => {
    session.setWorkspaceRegistry(reg);
    return () => session.setWorkspaceRegistry(undefined);
  });

  bindOptional<SpeechToTextLike>(ctx, 'speechToText', (svc) => {
    asr.setHostSpeechToText(svc);
    return () => asr.setHostSpeechToText(undefined);
  });

  ctx.effect(() => {
    let webDispose: (() => void) | undefined;
    const webServer = getWebServer(ctx);
    if (webServer) {
      // 宿主同源代理已就绪：绝不绑定旧独立端口 4321
      webDispose = server.registerOnWebServer(webServer);
    } else if (config.autoStart !== false) {
      server.start(config.port ?? 4321).catch((err) => {
        console.warn(
          '[dsh-free-voice] 本地语音服务启动失败:',
          err instanceof Error ? err.message : err
        );
      });
    }
    return async () => {
      if (webDispose) {
        try {
          webDispose();
        } catch {
          // 忽略路由卸载异常
        }
      }
      await session.cancelActiveTurn();
      await server.stop();
    };
  }, 'dsh-free-voice:server');
}

export {
  ALLOWED_QWEN_SPEAKERS,
  ALLOWED_VOICE_IDS,
  CLIENT_HEADER,
  DEFAULT_CONFIG,
  DEFAULT_LOCAL_TTS_URL,
  DEFAULT_QWEN_INSTRUCT,
  DEFAULT_QWEN_SPEAKER,
  DEFAULT_VOICE_ID,
  LocalAsrEngine,
  PLUGIN_ID,
  PLUGIN_VERSION,
  QWEN_SPEAKER_PRESETS,
  ROUTE_PREFIX,
  VOICE_PRESETS,
  VoiceControlServer,
  VoiceSessionController,
  VoiceStore,
  cleanForSpeech,
  extractAssistantText,
  generateSecMsGecV2,
  isAllowedLoopbackUrl,
  normalizeLocalTtsUrl,
  normalizeRate,
  parseWavPcm16,
  probeLocalTts,
  resolveDataDir,
  sanitizeConfigPatch,
  splitSpokenSentences,
  stripSenseVoiceTags,
  synthesizeEdgeTts,
  synthesizeLocalQwenTts,
  unloadLocalTts,
  validateIncomingRequest,
  type AsrMode,
  type AsrStatus,
  type LocalTtsStatus,
  type SessionControllerLike,
  type SpeechToTextLike,
  type TtsEngine,
  type VoiceConfig,
  type VoiceOption,
  type VoiceStatusSnapshot,
  type VoiceTurnRecord,
  type VoiceTurnStatus,
  type WebServerLike,
  type WebServerRoute,
  type WorkspaceOption,
  type WorkspaceRegistryLike,
};
