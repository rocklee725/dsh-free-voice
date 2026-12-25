import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vm from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  apply,
  cleanForSpeech,
  CLIENT_HEADER,
  extractAssistantText,
  generateSecMsGecV2,
  LocalAsrEngine,
  normalizeRate,
  parseWavPcm16,
  PLUGIN_ID,
  ROUTE_PREFIX,
  sanitizeConfigPatch,
  splitSpokenSentences,
  stripSenseVoiceTags,
  VoiceControlServer,
  VoiceSessionController,
  VoiceStore,
  DEFAULT_CONFIG,
  ALLOWED_VOICE_IDS,
  type SessionControllerLike,
  type SpeechToTextLike,
  type WebServerRoute,
  type WorkspaceRegistryLike,
} from '../src/index.js';

function makeSilenceWav(samples = 320, sampleRate = 16000): Buffer {
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + samples * 2, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(samples * 2, 40);
  return buf;
}

const tempDirs: string[] = [];
function mkTempDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dfv-test-'));
  tempDirs.push(d);
  return d;
}

afterEach(() => {
  while (tempDirs.length) {
    const d = tempDirs.pop();
    if (d && fs.existsSync(d)) fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('Edge TTS DRM & speech text utilities', () => {
  it('generates deterministic v2 Sec-MS-GEC token in CS64-SHA256 format', () => {
    const t1 = generateSecMsGecV2(1735000000);
    const t2 = generateSecMsGecV2(1735000010); // same 5-min bucket
    const t3 = generateSecMsGecV2(1735000400); // next bucket
    expect(t1).toMatch(/^[0-9A-F]{16}-[0-9A-F]{64}$/);
    expect(t1).toBe(t2);
    expect(t1).not.toBe(t3);
  });

  it('cleans markdown and fenced code blocks for natural speech', () => {
    const md = [
      '# 标题说明',
      '请运行 **测试** 命令 `npm test`，详见 [官方文档](https://example.com/docs)。',
      '```ts',
      'const secret = 123;',
      '```',
      '然后打开 https://example.org 查看。',
    ].join('\n');
    const cleaned = cleanForSpeech(md);
    expect(cleaned).not.toContain('```');
    expect(cleaned).not.toContain('const secret');
    expect(cleaned).not.toContain('**');
    expect(cleaned).toContain('相关代码已显示在文字记录中');
    expect(cleaned).toContain('官方文档');
    expect(cleaned).toContain('网页链接');
  });

  it('splits spoken sentences with fast chunk caps', () => {
    const text = '你好！今天天气真不错。我可以帮你写代码、查资料，也可以陪你聊天，而且支持随时开口打断。还有什么需要吗？';
    const parts = splitSpokenSentences(text, 28);
    expect(parts.length).toBeGreaterThanOrEqual(2);
    for (const p of parts) {
      expect(p.length).toBeLessThanOrEqual(28);
    }
  });
});

describe('Store & config validation', () => {
  it('normalizes and clamps voice settings', () => {
    expect(normalizeRate('+20%')).toBe('+20%');
    expect(normalizeRate('-90%')).toBe('-50%');
    expect(normalizeRate('150%')).toBe('+100%');
    expect(normalizeRate('invalid', '+5%')).toBe('+5%');

    const patched = sanitizeConfigPatch(
      DEFAULT_CONFIG,
      {
        voice: 'unknown-voice',
        silenceMs: 100,
        vadThreshold: 0.9,
        bargeInEnabled: false,
      },
      ALLOWED_VOICE_IDS
    );
    expect(patched.voice).toBe(DEFAULT_CONFIG.voice);
    expect(patched.silenceMs).toBe(500);
    expect(patched.vadThreshold).toBe(0.12);
    expect(patched.bargeInEnabled).toBe(false);
  });

  it('persists config atomically', () => {
    const dir = mkTempDir();
    const s1 = new VoiceStore(dir, ALLOWED_VOICE_IDS);
    s1.updateConfig({ voice: 'zh-CN-YunxiNeural', silenceMs: 1800 }, ALLOWED_VOICE_IDS);

    const s2 = new VoiceStore(dir, ALLOWED_VOICE_IDS);
    expect(s2.getConfig().voice).toBe('zh-CN-YunxiNeural');
    expect(s2.getConfig().silenceMs).toBe(1800);
  });
});

describe('LocalAsrEngine', () => {
  it('parses PCM16 WAV and strips SenseVoice tags', () => {
    const wav = makeSilenceWav(400, 16000);
    const parsed = parseWavPcm16(wav);
    expect(parsed.sampleRate).toBe(16000);
    expect(parsed.samples.length).toBe(400);
    expect(stripSenseVoiceTags('<|zh|><|NEUTRAL|><|Speech|><|withitn|>你好世界')).toBe('你好世界');
    expect(() => parseWavPcm16(Buffer.from('bad'))).toThrow();
  });

  it('prioritizes DSH host speechToText when ready', async () => {
    const mockHost: SpeechToTextLike = {
      snapshot: () => ({
        providers: [
          {
            id: 'sensevoice-local',
            location: 'host-local',
            preparation: { phase: 'ready' },
          },
        ],
      }),
      resolve: vi.fn((req) => ({ resolved: true, req })),
      transcribe: vi.fn(async () => ({ text: '<|zh|>帮我查一下今天的日程' })),
    };

    const asr = new LocalAsrEngine();
    asr.setHostSpeechToText(mockHost);
    expect(asr.getStatus()).toEqual({
      ready: true,
      mode: 'dsh-speech-to-text',
      detail: expect.stringContaining('sensevoice-local'),
    });

    const res = await asr.transcribeWav(makeSilenceWav(320));
    expect(res.mode).toBe('dsh-speech-to-text');
    expect(res.text).toBe('帮我查一下今天的日程');
    expect(mockHost.resolve).toHaveBeenCalledTimes(1);
    expect(mockHost.transcribe).toHaveBeenCalledTimes(1);
  });

  it('reports clear unavailable status when model dir is missing', () => {
    const prevDir = process.env.DSH_FREE_VOICE_MODEL_DIR;
    process.env.DSH_FREE_VOICE_MODEL_DIR = path.join(mkTempDir(), 'nonexistent');
    try {
      const asr = new LocalAsrEngine();
      const status = asr.getStatus();
      expect(status.ready).toBe(false);
      expect(status.mode).toBe('unavailable');
      expect(status.detail).toContain('语音输入');
    } finally {
      if (prevDir === undefined) delete process.env.DSH_FREE_VOICE_MODEL_DIR;
      else process.env.DSH_FREE_VOICE_MODEL_DIR = prevDir;
    }
  });
});

describe('VoiceSessionController', () => {
  it('filters reasoning blocks, adds voice style hint, and supports cancel', async () => {
    const promptSpy = vi.fn(async () => ({}));
    const cancelSpy = vi.fn(async () => ({}));
    const ctrl: SessionControllerLike = {
      create: vi.fn(async () => ({ sessionId: 'sess-1' })),
      state: vi.fn(async () => ({ cursor: 3 })),
      prompt: promptSpy,
      wait: vi.fn(async () => ({
        reason: 'idle',
        output: {
          records: [
            {
              event: {
                seq: 4,
                type: 'assistant/message',
                data: {
                  message: {
                    content: [
                      { type: 'reasoning', text: 'internal thoughts should not be spoken' },
                      { type: 'text', text: '你好！我已经准备好了，随时开始聊吧。' },
                    ],
                  },
                },
              },
            },
          ],
        },
      })),
      cancel: cancelSpy,
    };
    const ws: WorkspaceRegistryLike = {
      list: () => [{ id: 'ws-1', title: '默认工作区', path: '/tmp/ws' }],
    };

    expect(
      extractAssistantText([
        {
          event: {
            seq: 1,
            type: 'assistant/message',
            data: { message: { content: [{ type: 'reasoning', text: 'secret' }, { type: 'text', text: '可见回复' }] } },
          },
        },
      ])
    ).toBe('可见回复');

    const sc = new VoiceSessionController();
    sc.setSessionController(ctrl);
    sc.setWorkspaceRegistry(ws);

    const turn = await sc.runVoiceTurn({ text: '在吗', voicePromptStyle: true });
    expect(turn.status).toBe('completed');
    expect(turn.sessionId).toBe('sess-1');
    expect(turn.replyText).toBe('你好！我已经准备好了，随时开始聊吧。');
    expect(turn.replyText).not.toContain('internal thoughts');
    expect(turn.sentences.length).toBeGreaterThan(0);

    const sentText = (promptSpy.mock.calls[0] as unknown as [{ content: Array<{ text: string }> }])[0].content[0].text;
    expect(sentText).toContain('语音通话模式');
    expect(sentText).toContain('在吗');

    await sc.cancelActiveTurn('sess-1');
    expect(cancelSpy).toHaveBeenCalledWith({ sessionId: 'sess-1' });
  });
});

describe('VoiceControlServer HTTP API', () => {
  it('serves health, status, config, asr, tts, chat, cancel, session/new and CORS', async () => {
    const dir = mkTempDir();
    const store = new VoiceStore(dir, ALLOWED_VOICE_IDS);
    const asr = new LocalAsrEngine();
    asr.setHostSpeechToText({
      snapshot: () => ({ providers: [{ id: 'local-sv', location: 'host-local', preparation: { phase: 'ready' } }] }),
      resolve: () => ({}),
      transcribe: async () => ({ text: '你好呀' }),
    });

    const session = new VoiceSessionController();
    const cancelSpy = vi.fn(async () => ({}));
    session.setSessionController({
      create: async () => ({ sessionId: 'voice-sess-99' }),
      state: async () => ({ cursor: 0 }),
      prompt: async () => ({}),
      wait: async () => ({
        reason: 'idle',
        output: {
          records: [
            {
              event: {
                seq: 1,
                type: 'assistant/message',
                data: { message: { content: '收到，我在听！' } },
              },
            },
          ],
        },
      }),
      cancel: cancelSpy,
    });

    const fakeMp3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
    const fakeWav = makeSilenceWav(240, 24000);
    let localMode: 'ok' | 'error' | 'abort' = 'ok';
    const edgeTtsSpy = vi.fn(async () => fakeMp3);
    const unloadSpy = vi.fn(async () => ({ ok: true }));
    const server = new VoiceControlServer({
      store,
      asr,
      session,
      synthesizeTts: edgeTtsSpy,
      synthesizeLocalTts: async () => {
        if (localMode === 'error') throw new Error('local offline');
        if (localMode === 'abort') throw new DOMException('timeout', 'AbortError');
        return { audio: fakeWav, contentType: 'audio/wav' };
      },
      probeLocalTts: async () => ({
        reachable: true,
        loaded: false,
        engine: 'qwen3-tts-1.7b',
        detail: '待命中',
      }),
      unloadLocalTts: unloadSpy,
    });
    const { url, authToken } = await server.start(0);
    const authHeaders = (extra: Record<string, string> = {}) => ({
      Authorization: `Bearer ${authToken}`,
      [CLIENT_HEADER]: PLUGIN_ID,
      ...extra,
    });

    try {
      // 未授权与伪造 Origin / cross-site 必须拦截且无通配 CORS
      const unauthRes = await fetch(`${url}/api/status`, {
        headers: { [CLIENT_HEADER]: PLUGIN_ID },
      });
      expect(unauthRes.status).toBe(401);
      expect(unauthRes.headers.get('access-control-allow-origin')).toBeNull();

      const noClientRes = await fetch(`${url}/api/status`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      expect(noClientRes.status).toBe(403);

      const badOriginRes = await fetch(`${url}/api/tts`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json', Origin: 'https://evil.example' }),
        body: JSON.stringify({ text: 'blocked' }),
      });
      expect(badOriginRes.status).toBe(403);

      const health = await (await fetch(`${url}/api/health`)).json();
      expect(health).toMatchObject({ ok: true, service: PLUGIN_ID, version: '0.4.0', authRequired: true });

      const status = await (await fetch(`${url}/api/status`, { headers: authHeaders() })).json();
      expect(status.hostReady.sessionController).toBe(true);
      expect(status.asrStatus.ready).toBe(true);
      expect(status.config.ttsEngine).toBe('edge');
      expect(status.config.allowOnlineFallback).toBe(false);

      // 非 loopback 地址必须被拒绝并保留默认值
      const badUrlRes = await (
        await fetch(`${url}/api/config`, {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ localTtsUrl: 'http://evil.example.com:4322' }),
        })
      ).json();
      expect(badUrlRes.status.config.localTtsUrl).toBe('http://127.0.0.1:4322');

      const cfgRes = await (
        await fetch(`${url}/api/config`, {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ voice: 'zh-CN-YunxiNeural', silenceMs: 1500, ttsEngine: 'qwen3-local' }),
        })
      ).json();
      expect(cfgRes.ok).toBe(true);
      expect(cfgRes.status.config.voice).toBe('zh-CN-YunxiNeural');
      expect(cfgRes.status.config.silenceMs).toBe(1500);
      expect(cfgRes.status.config.allowOnlineFallback).toBe(false);

      const asrRes = await (
        await fetch(`${url}/api/asr`, {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'audio/wav' }),
          body: makeSilenceWav(320),
        })
      ).json();
      expect(asrRes).toMatchObject({ ok: true, text: '你好呀', mode: 'dsh-speech-to-text' });

      // qwen3-local 正常返回 WAV
      const qwenTtsRes = await fetch(`${url}/api/tts`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ text: '测试本地真人语音' }),
      });
      expect(qwenTtsRes.status).toBe(200);
      expect(qwenTtsRes.headers.get('content-type')).toBe('audio/wav');
      expect(qwenTtsRes.headers.get('x-tts-engine')).toBe('qwen3-local');
      expect(Buffer.from(await qwenTtsRes.arrayBuffer()).equals(fakeWav)).toBe(true);

      // 严格隐私边界：allowOnlineFallback=false 时，本地报错或超时/中止都返回 503，Edge 调用次数 === 0！
      localMode = 'error';
      const blockedErr = await fetch(`${url}/api/tts`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ text: '私密文本不能外发' }),
      });
      expect(blockedErr.status).toBe(503);
      expect(await blockedErr.json()).toMatchObject({ ok: false, localOnly: true });
      expect(edgeTtsSpy).toHaveBeenCalledTimes(0);

      localMode = 'abort';
      const blockedAbort = await fetch(`${url}/api/tts`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ text: '私密文本超时也不外发' }),
      });
      expect(blockedAbort.status).toBe(503);
      expect(edgeTtsSpy).toHaveBeenCalledTimes(0);

      // 显式开启 allowOnlineFallback=true 才允许回退 Edge
      const fbTtsRes = await fetch(`${url}/api/tts`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ text: '允许回退测试', allowOnlineFallback: true }),
      });
      expect(fbTtsRes.status).toBe(200);
      expect(fbTtsRes.headers.get('content-type')).toBe('audio/mpeg');
      expect(fbTtsRes.headers.get('x-tts-engine')).toBe('edge-fallback');
      expect(edgeTtsSpy).toHaveBeenCalledTimes(1);

      // 显式指定 edge 引擎
      const edgeTtsRes = await fetch(`${url}/api/tts`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ text: '测试 Edge', engine: 'edge' }),
      });
      expect(edgeTtsRes.status).toBe(200);
      expect(edgeTtsRes.headers.get('x-tts-engine')).toBe('edge');

      // 显存释放端点
      const unloadRes = await (
        await fetch(`${url}/api/local-tts/unload`, { method: 'POST', headers: authHeaders() })
      ).json();
      expect(unloadRes.ok).toBe(true);
      expect(unloadSpy).toHaveBeenCalledTimes(1);

      const chatRes = await (
        await fetch(`${url}/api/chat`, {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ text: '在吗' }),
        })
      ).json();
      expect(chatRes.ok).toBe(true);
      expect(chatRes.sessionId).toBe('voice-sess-99');

      const cancelRes = await (
        await fetch(`${url}/api/cancel`, {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ sessionId: 'voice-sess-99' }),
        })
      ).json();
      expect(cancelRes.ok).toBe(true);
      expect(cancelSpy).toHaveBeenCalledWith({ sessionId: 'voice-sess-99' });

      const newSessRes = await (
        await fetch(`${url}/api/session/new`, { method: 'POST', headers: authHeaders() })
      ).json();
      expect(newSessRes).toEqual({ ok: true, activeSessionId: null });

      // webServer 模式挂载 /api/dsh-free-voice/* 且校验跨站
      const routes: WebServerRoute[] = [];
      const cleanups: Array<() => void | Promise<void>> = [];
      let disposed = 0;
      apply(
        {
          get: (k) =>
            k === 'webServer'
              ? {
                  register: (r: WebServerRoute) => {
                    routes.push(r);
                    return () => {
                      disposed += 1;
                    };
                  },
                }
              : undefined,
          effect: (cb) => {
            const d = cb();
            if (typeof d === 'function') cleanups.push(d);
          },
        },
        { autoStart: false, dataDir: dir }
      );
      expect(routes.some((r) => r.path === `${ROUTE_PREFIX}/tts`)).toBe(true);
      const ttsRoute = routes.find((r) => r.path === `${ROUTE_PREFIX}/tts`)!;
      let code = 0;
      await ttsRoute.handler(
        {
          method: 'POST',
          headers: { host: '127.0.0.1:3000', origin: 'https://evil.example', [CLIENT_HEADER]: PLUGIN_ID },
        } as unknown as http.IncomingMessage,
        { writeHead: (c: number) => { code = c; }, end: () => {} } as unknown as http.ServerResponse
      );
      expect(code).toBe(403);
      await cleanups[0]!();
      expect(disposed).toBe(routes.length);

      // 延迟 ctx.inject(['webServer']) 挂载且不绑定旧端口
      const delayedRoutes: WebServerRoute[] = [];
      let delayedDisposed = 0;
      const delayedCleanups: Array<() => void | Promise<void>> = [];
      apply(
        {
          get: () => undefined,
          inject: (deps, cb) => {
            if (deps[0] === 'webServer') {
              return cb({
                get: (k) =>
                  k === 'webServer'
                    ? {
                        register: (r: WebServerRoute) => {
                          delayedRoutes.push(r);
                          return () => {
                            delayedDisposed += 1;
                          };
                        },
                      }
                    : undefined,
                effect: (fn) => {
                  const d = fn();
                  if (typeof d === 'function') delayedCleanups.push(d);
                },
              });
            }
            return () => {};
          },
          effect: (cb) => {
            const d = cb();
            if (typeof d === 'function') delayedCleanups.push(d);
          },
        },
        { autoStart: true, port: 43219, dataDir: dir }
      );
      expect(delayedRoutes.some((r) => r.path === `${ROUTE_PREFIX}/tts`)).toBe(true);
      for (const fn of delayedCleanups) await fn();
      expect(delayedDisposed).toBe(delayedRoutes.length);
    } finally {
      await server.stop();
    }
  });
});

describe('client.js bundle & manifest checks', () => {
  it('registers all 5 DSH UI slots (including in-chat button + dock sharing one view) and disposes cleanly', () => {
    const clientPath = path.resolve(__dirname, '../client.js');
    const code = fs.readFileSync(clientPath, 'utf8');
    let loaded: { id: string; factory: (req: (m: string) => unknown) => Record<string, unknown> } | null = null;

    const sandbox = {
      window: {
        __ModuleLoader__: {
          load(def: { id: string; factory: (req: (m: string) => unknown) => Record<string, unknown> }) {
            loaded = def;
          },
        },
      },
      console,
      Date,
      Math,
      JSON,
      Map,
      ArrayBuffer,
      DataView,
      Float32Array,
      Blob,
      queueMicrotask,
    };

    vm.runInNewContext(code, sandbox, { filename: 'client.js' });
    expect(loaded).not.toBeNull();
    expect(loaded!.id).toBe('dsh-free-voice');

    const fakeReact = {
      createElement: () => ({}),
      useState: (v: unknown) => [typeof v === 'function' ? (v as () => unknown)() : v, () => {}],
      useEffect: () => {},
      useRef: (v: unknown) => ({ current: v }),
      useCallback: (fn: unknown) => fn,
    };
    const mod = loaded!.factory((id: string) => {
      if (id === 'react') return fakeReact;
      throw new Error(`Unexpected require: ${id}`);
    });

    const registered: Array<{ name: string; key?: string; id?: string; label?: string; inject?: (sid: string) => { view: unknown } }> = [];
    const slotDisposers: ReturnType<typeof vi.fn>[] = [];
    const fakeSlots = {
      inject: (_slotName: string, fn: () => unknown) => fn(),
      register: (meta: { name: string; key?: string; id?: string; label?: string; inject?: (sid: string) => { view: unknown } }) => {
        registered.push(meta);
        const dispose = vi.fn();
        slotDisposers.push(dispose);
        return dispose;
      },
    };
    const effectCleanups: Array<() => void> = [];
    const fakeSessions = {
      binding: (sid: string) => ({
        sessionId: sid,
        eventSource: { getSnapshot: () => ({ entries: [] }), subscribe: () => () => {} },
        session: { getSnapshot: () => ({ running: false, removed: false }), subscribe: () => () => {} },
      }),
      scope: () => ({
        get: (k: string) => (k === 'conversation' ? { send: vi.fn(async () => {}), cancel: vi.fn(async () => {}) } : undefined),
      }),
    };

    (mod.apply as (ctx: Record<string, unknown>) => void)({
      get: (k: string) => (k === 'slots' ? fakeSlots : k === 'sessions' ? fakeSessions : undefined),
      effect: (fn: () => (() => void) | void) => {
        const c = fn();
        if (typeof c === 'function') effectCleanups.push(c);
      },
    });

    expect(registered).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'sidebar.panellist', id: 'dsh-free-voice', label: '自由语音' }),
        expect.objectContaining({ name: 'main', key: 'dsh-free-voice' }),
        expect.objectContaining({ name: 'plugins.bundle.config', key: 'dsh-free-voice' }),
        expect.objectContaining({ name: 'conversation.input.right', id: 'dsh-free-voice-btn' }),
        expect.objectContaining({ name: 'conversation.input.dock', id: 'dsh-free-voice-dock' }),
      ])
    );

    const btnMeta = registered.find((r) => r.id === 'dsh-free-voice-btn')!;
    const dockMeta = registered.find((r) => r.id === 'dsh-free-voice-dock')!;
    const v1 = btnMeta.inject!('session-abc').view;
    const v2 = dockMeta.inject!('session-abc').view;
    expect(v1).toBe(v2);

    for (const c of effectCleanups) c();
    // 2 个对话内槽位均应被正确注销
    expect(slotDisposers[3]).toHaveBeenCalledTimes(1);
    expect(slotDisposers[4]).toHaveBeenCalledTimes(1);

    const ds = (mod.downsampleTo16k as (a: Float32Array, sr: number) => Float32Array)(
      new Float32Array(4800),
      48000
    );
    expect(ds.length).toBe(1600);
  });

  it('StreamReplyFeed streams live-chunk sentences, skips history, code fences, and reasoning blocks', () => {
    const clientPath = path.resolve(__dirname, '../client.js');
    const code = fs.readFileSync(clientPath, 'utf8');
    let loaded: { id: string; factory: (req: (m: string) => unknown) => Record<string, unknown> } | null = null;
    const sandbox = {
      window: {
        __ModuleLoader__: {
          load(def: { id: string; factory: (req: (m: string) => unknown) => Record<string, unknown> }) {
            loaded = def;
          },
        },
      },
      console,
      Date,
      Math,
      JSON,
      Map,
      ArrayBuffer,
      DataView,
      Float32Array,
      Blob,
      queueMicrotask,
    };
    vm.runInNewContext(code, sandbox, { filename: 'client.js' });
    const fakeReact = {
      createElement: () => ({}),
      useState: (v: unknown) => [v, () => {}],
      useEffect: () => {},
      useRef: (v: unknown) => ({ current: v }),
      useCallback: (fn: unknown) => fn,
    };
    const mod = loaded!.factory(() => fakeReact);
    const StreamReplyFeed = mod.StreamReplyFeed as new (
      onSentence: (s: string) => void,
      onTurnEnd: () => void
    ) => {
      reset: (entries: unknown[]) => void;
      accept: (snapshot: Record<string, unknown>) => void;
    };

    const spoken: string[] = [];
    const onEnd = vi.fn();
    const feed = new StreamReplyFeed((s) => spoken.push(s), onEnd);

    // 历史消息 baseline seq=10
    feed.reset([{ event: { seq: 10, type: 'assistant/message', data: { turn: 1 } } }]);
    feed.accept({
      change: {
        kind: 'append',
        entries: [{ event: { seq: 9, type: 'assistant/live-chunk', data: { turn: 1, step: 0, chunk: { type: 'text-delta', text: '旧消息不应朗读。' } } } }],
      },
    });
    expect(spoken).toEqual([]);

    // 新回合 turn=2：流式分句 + 跳过代码块 + 只补缺失尾部 + 忽略 reasoning
    feed.accept({
      change: {
        kind: 'append',
        entries: [
          { event: { seq: 11, type: 'turn/start', data: { turn: 2 } } },
          { event: { seq: 12, type: 'assistant/live-chunk', data: { turn: 2, step: 0, chunk: { type: 'text-delta', text: '好的，我' } } } },
          { event: { seq: 13, type: 'assistant/live-chunk', data: { turn: 2, step: 0, chunk: { type: 'text-delta', text: '马上处理。这里有代码```js\nconst a = 1;\n```完成' } } } },
        ],
      },
    });
    expect(spoken).toEqual(['好的，我马上处理。', '这里有代码']);

    feed.accept({
      change: {
        kind: 'settle-assistant',
        entry: {
          event: {
            seq: 14,
            type: 'assistant/message',
            surfaceOp: 'append',
            data: {
              turn: 2,
              step: 0,
              message: {
                content: [
                  { type: 'reasoning', text: 'secret thinking must not be spoken' },
                  { type: 'text', text: '好的，我马上处理。这里有代码```js\nconst a = 1;\n```完成啦！' },
                ],
              },
            },
          },
        },
      },
    });
    expect(spoken).toEqual(['好的，我马上处理。', '这里有代码', '完成啦！']);

    feed.accept({
      change: {
        kind: 'append',
        entries: [{ event: { seq: 15, type: 'turn/end', data: { turn: 2 } } }],
      },
    });
    expect(onEnd).toHaveBeenCalledTimes(1);

    // 下一回合 turn=3（如用户直接打字发消息）也能正常流式朗读
    feed.accept({
      change: {
        kind: 'append',
        entries: [
          { event: { seq: 16, type: 'turn/start', data: { turn: 3 } } },
          { event: { seq: 17, type: 'assistant/live-chunk', data: { turn: 3, step: 0, chunk: { type: 'text-delta', text: '打字回复也会念。' } } } },
        ],
      },
    });
    expect(spoken).toEqual(['好的，我马上处理。', '这里有代码', '完成啦！', '打字回复也会念。']);
  });

  it('has clean package.json, cordis.patch.yml, and zero hardcoded local paths', () => {
    const root = path.resolve(__dirname, '..');
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    expect(pkg.name).toBe('dsh-free-voice');
    expect(pkg.dependencies).toEqual({});
    expect(pkg.dsh?.bundle?.patch).toBe('./cordis.patch.yml');

    const patch = fs.readFileSync(path.join(root, 'cordis.patch.yml'), 'utf8');
    expect(patch).toContain('id: dsh-free-voice');
    expect(patch).toContain('port: 4321');

    const filesToScan = [
      'package.json',
      'cordis.patch.yml',
      'client.js',
      'README.md',
      'scripts/update-market-index.mjs',
      ...fs.readdirSync(path.join(root, 'src')).map((f) => `src/${f}`),
    ];
    for (const rel of filesToScan) {
      const content = fs.readFileSync(path.join(root, rel), 'utf8');
      expect(content).not.toMatch(/C:\\Users\\lee/i);
      expect(content).not.toMatch(/F:\\DeepSeek Harness/i);
    }
  });
});
