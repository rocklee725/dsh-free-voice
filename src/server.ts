/**
 * dsh-free-voice 本地 HTTP 控制服务（仅绑定 127.0.0.1:4321）
 */

import * as crypto from 'node:crypto';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { LocalAsrEngine } from './asr.js';
import { ALLOWED_VOICE_IDS, synthesizeEdgeTts, VOICE_PRESETS } from './edge-tts.js';
import { VoiceStore } from './store.js';
import type { VoiceStatusSnapshot } from './types.js';
import { VoiceSessionController } from './voice-session.js';

export const PLUGIN_VERSION = '0.2.0';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const MAX_JSON_BYTES = 12 * 1024 * 1024;
const MAX_WAV_BYTES = 10 * 1024 * 1024;

export type TtsSynthesizerFn = (opts: {
  text: string;
  voice?: string;
  rate?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}) => Promise<Buffer>;

export interface VoiceControlServerDeps {
  store: VoiceStore;
  asr: LocalAsrEngine;
  session: VoiceSessionController;
  synthesizeTts?: TtsSynthesizerFn;
}

export class VoiceControlServer {
  private readonly store: VoiceStore;
  private readonly asr: LocalAsrEngine;
  private readonly session: VoiceSessionController;
  private readonly synthesizeTts: TtsSynthesizerFn;
  private server?: http.Server;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private activePort = 4321;
  private stopped = false;

  constructor(deps: VoiceControlServerDeps) {
    this.store = deps.store;
    this.asr = deps.asr;
    this.session = deps.session;
    this.synthesizeTts = deps.synthesizeTts ?? synthesizeEdgeTts;
  }

  getSnapshot(): VoiceStatusSnapshot {
    const readiness = this.session.getReadiness();
    return {
      version: PLUGIN_VERSION,
      port: this.activePort,
      config: this.store.getConfig(),
      voices: VOICE_PRESETS,
      workspaces: this.session.listWorkspaces(),
      activeSessionId: this.session.getActiveSessionId(),
      activeTurnRunning: this.session.isTurnRunning(),
      asrStatus: this.asr.getStatus(),
      hostReady: {
        sessionController: readiness.sessionController,
        workspaceRegistry: readiness.workspaceRegistry,
        speechToText: this.asr.hasHostService(),
      },
      recentTurns: this.store.getRecentTurns(),
    };
  }

  private sendJson(res: http.ServerResponse, status: number, body: unknown): void {
    const payload = JSON.stringify(body);
    res.writeHead(status, {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(payload),
    });
    res.end(payload);
  }

  private readRawBody(req: http.IncomingMessage, maxBytes: number): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      let bytes = 0;
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > maxBytes) {
          req.destroy();
          reject(new Error('请求数据过大'));
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }

  private async readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    const raw = await this.readRawBody(req, MAX_JSON_BYTES);
    const text = raw.toString('utf8').trim();
    if (!text) return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error('无法解析 JSON 请求体');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('请求体必须是 JSON 对象');
    }
    return parsed as Record<string, unknown>;
  }

  private createHttpServer(): http.Server {
    return http.createServer((req, res) => {
      const method = req.method ?? 'GET';
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');

      if (method === 'OPTIONS') {
        res.writeHead(204, CORS_HEADERS);
        res.end();
        return;
      }

      if (method === 'GET' && url.pathname === '/api/health') {
        this.sendJson(res, 200, {
          ok: true,
          service: 'dsh-free-voice',
          version: PLUGIN_VERSION,
          port: this.activePort,
        });
        return;
      }

      if (method === 'GET' && url.pathname === '/api/status') {
        this.sendJson(res, 200, this.getSnapshot());
        return;
      }

      if (method === 'POST' && url.pathname === '/api/config') {
        this.readJsonBody(req)
          .then((body) => {
            this.store.updateConfig(body, ALLOWED_VOICE_IDS);
            this.sendJson(res, 200, { ok: true, status: this.getSnapshot() });
          })
          .catch((err) => {
            this.sendJson(res, 400, {
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/session/new') {
        this.session.resetSession();
        this.sendJson(res, 200, { ok: true, activeSessionId: null });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/cancel') {
        this.readJsonBody(req)
          .then(async (body) => {
            const sessionId =
              typeof body.sessionId === 'string' && body.sessionId.trim()
                ? body.sessionId.trim()
                : undefined;
            await this.session.cancelActiveTurn(sessionId);
            this.sendJson(res, 200, { ok: true });
          })
          .catch((err) => {
            this.sendJson(res, 400, {
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/asr') {
        const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
        const task = async () => {
          let wavBuffer: Buffer;
          let language = this.store.getConfig().language || 'auto';
          if (contentType.includes('application/json')) {
            const body = await this.readJsonBody(req);
            const b64 = typeof body.wavBase64 === 'string' ? body.wavBase64.trim() : '';
            if (!b64) {
              this.sendJson(res, 400, { ok: false, error: '缺少 wavBase64 音频数据' });
              return;
            }
            wavBuffer = Buffer.from(b64, 'base64');
            if (typeof body.language === 'string' && body.language.trim()) {
              language = body.language.trim();
            }
          } else {
            wavBuffer = await this.readRawBody(req, MAX_WAV_BYTES);
            const langParam = url.searchParams.get('language');
            if (langParam && langParam.trim()) language = langParam.trim();
          }

          if (wavBuffer.length === 0) {
            this.sendJson(res, 400, { ok: false, error: '音频数据为空' });
            return;
          }

          const result = await this.asr.transcribeWav(wavBuffer, language);
          this.sendJson(res, 200, {
            ok: true,
            text: result.text,
            mode: result.mode,
            durationMs: result.durationMs,
          });
        };

        task().catch((err) => {
          this.sendJson(res, 500, {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/tts') {
        this.readJsonBody(req)
          .then(async (body) => {
            const text = typeof body.text === 'string' ? body.text.trim() : '';
            if (!text) {
              this.sendJson(res, 400, { ok: false, error: '缺少合成文本 text' });
              return;
            }
            const cfg = this.store.getConfig();
            const voice =
              typeof body.voice === 'string' && body.voice.trim()
                ? body.voice.trim()
                : cfg.voice;
            const rate =
              typeof body.rate === 'string' && body.rate.trim() ? body.rate.trim() : cfg.rate;

            const audio = await this.synthesizeTts({ text, voice, rate, timeoutMs: 15000 });
            res.writeHead(200, {
              ...CORS_HEADERS,
              'Content-Type': 'audio/mpeg',
              'Content-Length': audio.length,
              'Cache-Control': 'no-store',
            });
            res.end(audio);
          })
          .catch((err) => {
            this.sendJson(res, 502, {
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/chat') {
        this.readJsonBody(req)
          .then(async (body) => {
            const text = typeof body.text === 'string' ? body.text.trim() : '';
            if (!text) {
              this.sendJson(res, 400, { ok: false, error: '缺少对话内容 text' });
              return;
            }
            const cfg = this.store.getConfig();
            const sessionId =
              typeof body.sessionId === 'string' && body.sessionId.trim()
                ? body.sessionId.trim()
                : undefined;
            const workspaceId =
              typeof body.workspaceId === 'string' && body.workspaceId.trim()
                ? body.workspaceId.trim()
                : cfg.workspaceId || undefined;
            const asrMs = typeof body.asrMs === 'number' ? body.asrMs : undefined;

            const turn = await this.session.runVoiceTurn({
              text,
              sessionId,
              workspaceId,
              voicePromptStyle: cfg.voicePromptStyle,
            });

            this.store.addTurn({
              id: crypto.randomUUID(),
              timestamp: Date.now(),
              userText: text,
              replyText: turn.replyText,
              sessionId: turn.sessionId,
              status: turn.status,
              asrMs,
              llmMs: turn.llmMs,
            });

            this.sendJson(res, 200, {
              ok: true,
              status: turn.status,
              sessionId: turn.sessionId,
              replyText: turn.replyText,
              spokenText: turn.spokenText,
              sentences: turn.sentences,
              llmMs: turn.llmMs,
            });
          })
          .catch((err) => {
            const message = err instanceof Error ? err.message : String(err);
            this.store.addTurn({
              id: crypto.randomUUID(),
              timestamp: Date.now(),
              userText: '',
              replyText: '',
              sessionId: this.session.getActiveSessionId() ?? '',
              status: 'error',
              error: message,
            });
            this.sendJson(res, 500, { ok: false, error: message });
          });
        return;
      }

      this.sendJson(res, 404, { ok: false, error: 'Not Found' });
    });
  }

  private clearRetryTimer(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
    }
  }

  private scheduleTakeoverRetry(port: number, retryMs: number): void {
    if (this.stopped || this.server || port === 0) return;
    this.clearRetryTimer();
    const timer = setTimeout(async () => {
      this.retryTimer = undefined;
      if (this.stopped || this.server) return;
      const server = this.createHttpServer();
      try {
        await new Promise<void>((resolve, reject) => {
          server.once('error', reject);
          server.listen(port, '127.0.0.1', () => resolve());
        });
        if (this.stopped) {
          server.close();
          return;
        }
        this.server = server;
        const addr = server.address() as AddressInfo;
        this.activePort = addr.port;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException | undefined)?.code;
        if (code === 'EADDRINUSE') {
          this.scheduleTakeoverRetry(port, retryMs);
        }
      }
    }, Math.max(50, retryMs));
    if (typeof timer.unref === 'function') timer.unref();
    this.retryTimer = timer;
  }

  async start(
    port = 4321,
    opts: { takeoverRetryMs?: number } = {}
  ): Promise<{ url: string; port: number }> {
    this.stopped = false;
    if (this.server) {
      const addr = this.server.address() as AddressInfo;
      this.activePort = addr.port;
      return { url: `http://127.0.0.1:${addr.port}`, port: addr.port };
    }

    const server = this.createHttpServer();
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => resolve());
      });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (code === 'EADDRINUSE' && port !== 0) {
        this.activePort = port;
        this.scheduleTakeoverRetry(port, opts.takeoverRetryMs ?? 5000);
        return { url: `http://127.0.0.1:${port}`, port };
      }
      throw err;
    }

    this.clearRetryTimer();
    this.server = server;
    const addr = server.address() as AddressInfo;
    this.activePort = addr.port;
    return { url: `http://127.0.0.1:${addr.port}`, port: addr.port };
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.clearRetryTimer();
    if (!this.server) return;
    const s = this.server;
    this.server = undefined;
    await new Promise<void>((resolve, reject) => {
      s.close((err) => (err ? reject(err) : resolve()));
    });
  }
}
