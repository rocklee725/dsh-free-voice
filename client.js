/**
 * DSH 自由语音通话 浏览器半侧控制面板（dsh-free-voice v0.2.0）
 *
 * 挂载位置：
 *   1. conversation.input.right  — 普通对话输入框右下角「声波按钮」
 *   2. conversation.input.dock   — 普通对话输入框上方紧凑流式通话浮条
 *   3. sidebar.panellist         — 左侧导航栏「自由语音」
 *   4. main                      — 独立语音通话与设置工作台
 *   5. plugins.bundle.config     — 「插件 → 已安装 → dsh-free-voice」设置页
 *
 * 核心体验（ChatGPT / Hermes 风格）：
 *   - 直接在当前聊天框里免按键连续通话，语音和打字随时混用
 *   - 订阅 DSH assistant/live-chunk，边出字边逐句预取朗读（跳过代码块与思考块）
 *   - 开口打断（Barge-in）：AI 思考/朗读时持续开口说话即刻停播、取消当前回合并重新聆听
 */
window.__ModuleLoader__.load({
  id: "dsh-free-voice",
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;
    var React = require("react");
    var h = React.createElement;
    var useState = React.useState;
    var useEffect = React.useEffect;
    var useRef = React.useRef;
    var useCallback = React.useCallback;

    var PLUGIN_ID = "dsh-free-voice";
    var API_BASE = "/api/dsh-free-voice";
    var CLIENT_HEADER = "X-DSH-Plugin-Client";
    var STYLE_ID = "dsh-free-voice-styles";

    function apiFetch(path, init) {
      var opts = init ? Object.assign({}, init) : {};
      var headers = Object.assign({}, opts.headers || {});
      headers[CLIENT_HEADER] = PLUGIN_ID;
      opts.headers = headers;
      return fetch(API_BASE + path, opts);
    }
    var TARGET_SAMPLE_RATE = 16000;
    var PRE_ROLL_MAX_FRAMES = 4; // ~340ms @ 4096/48kHz
    var SPEECH_START_FRAMES = 2; // ~170ms
    var BARGE_IN_FRAMES = 4; // ~340ms 持续开口才触发打断，防止回声误触
    var MIN_UTTERANCE_SECONDS = 0.28;
    var MAX_UTTERANCE_SECONDS = 45;

    var CALL_PHASE_META = {
      idle: { label: "未开始通话", sub: "点击下方按钮，像打电话一样直接和 DSH 聊" },
      listening: { label: "正在聆听", sub: "请直接开口说话，停顿后会自动发送" },
      recognizing: { label: "本地识别中", sub: "SenseVoice 离线转写中（0 费用 / 0 显存）" },
      thinking: { label: "DSH 思考中", sub: "正在生成回复，边出字边朗读，随时开口可打断" },
      speaking: { label: "正在朗读", sub: "流式播报中，直接开口说话即可打断" },
    };

    var FALLBACK_VOICES = [
      { id: "zh-CN-XiaoxiaoNeural", name: "晓晓", style: "温暖自然女声（推荐）" },
      { id: "zh-CN-YunxiNeural", name: "云希", style: "阳光青年男声" },
      { id: "zh-CN-XiaoyiNeural", name: "晓伊", style: "温柔活泼女声" },
      { id: "zh-CN-YunjianNeural", name: "云健", style: "沉稳播音男声" },
      { id: "zh-CN-YunyangNeural", name: "云扬", style: "清晰新闻男声" },
      { id: "zh-CN-liaoning-XiaobeiNeural", name: "晓北", style: "东北风趣女声" },
      { id: "zh-CN-shaanxi-XiaoniNeural", name: "晓妮", style: "陕西特色女声" },
    ];

    var FALLBACK_QWEN_SPEAKERS = [
      { id: "Serena", name: "Serena", style: "温柔自然女声（推荐）" },
      { id: "Vivian", name: "Vivian", style: "明亮灵动女声" },
      { id: "Uncle_Fu", name: "Uncle_Fu", style: "沉稳醇厚男声" },
      { id: "Dylan", name: "Dylan", style: "北京青年男声" },
      { id: "Eric", name: "Eric", style: "四川活泼男声" },
      { id: "Ryan", name: "Ryan", style: "节奏感强英文男声" },
      { id: "Aiden", name: "Aiden", style: "阳光美式英文男声" },
      { id: "Ono_Anna", name: "Ono_Anna", style: "轻快日语女声" },
      { id: "Sohee", name: "Sohee", style: "温暖韩语女声" },
    ];

    var SCOPED_CSS = [
      /* —— 独立工作台 —— */
      ".dfv-root{--dfv-bg:#0d0e11;--dfv-surface:#131418;--dfv-card:#181a20;--dfv-line:rgba(255,255,255,.08);--dfv-line-strong:rgba(255,255,255,.15);--dfv-text:#f3f4f6;--dfv-sec:#9ca3af;--dfv-muted:#6b7280;--dfv-ok:#10b981;--dfv-warn:#f59e0b;--dfv-danger:#ef4444;--dfv-accent:#38bdf8;--dfv-indigo:#818cf8;color-scheme:dark;min-height:100%;background:var(--dfv-bg);color:var(--dfv-text);font:400 14px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;overflow-y:auto;}",
      ".dfv-root,.dfv-root *,.dfv-root *::before,.dfv-root *::after{box-sizing:border-box;}",
      ".dfv-shell{max-width:1120px;margin:0 auto;padding:24px 28px 44px;display:grid;gap:18px;}",
      ".dfv-header{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;padding-bottom:16px;border-bottom:1px solid var(--dfv-line);}",
      ".dfv-title-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;}",
      ".dfv-title{margin:0;font-size:21px;font-weight:650;letter-spacing:-.01em;}",
      ".dfv-sub{font-size:12px;color:var(--dfv-muted);margin-top:3px;}",
      ".dfv-badges{display:flex;align-items:center;flex-wrap:wrap;gap:8px;}",
      ".dfv-badge{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;border:1px solid var(--dfv-line);background:var(--dfv-surface);font-size:11.5px;color:var(--dfv-sec);white-space:nowrap;}",
      ".dfv-dot{width:7px;height:7px;border-radius:50%;display:inline-block;flex-shrink:0;}",
      ".dfv-dot.ok{background:var(--dfv-ok);}.dfv-dot.warn{background:var(--dfv-warn);}.dfv-dot.bad{background:var(--dfv-danger);}.dfv-dot.off{background:var(--dfv-muted);}",
      ".dfv-grid{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(300px,.85fr);gap:18px;align-items:start;}",
      ".dfv-card{background:var(--dfv-card);border:1px solid var(--dfv-line);border-radius:14px;padding:18px 20px;}",
      ".dfv-stage{display:flex;flex-direction:column;align-items:center;text-align:center;padding:28px 20px 22px;background:radial-gradient(circle at 50% 38%,rgba(56,189,248,.11),rgba(24,26,32,0) 64%),var(--dfv-card);}",
      ".dfv-orb-wrap{position:relative;width:148px;height:148px;display:flex;align-items:center;justify-content:center;margin-bottom:18px;}",
      ".dfv-orb-ring{position:absolute;inset:0;border-radius:50%;border:1px solid rgba(56,189,248,.2);transition:transform .14s ease,opacity .2s ease;}",
      ".dfv-orb{width:108px;height:108px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:radial-gradient(circle at 35% 30%,#38bdf8,#1d4ed8 65%,#111827);box-shadow:0 0 32px rgba(56,189,248,.26);transition:transform .12s ease,background .3s ease,box-shadow .3s ease;}",
      ".dfv-orb.idle{background:radial-gradient(circle at 35% 30%,#4b5563,#1f2937 70%,#111827);box-shadow:0 0 18px rgba(148,163,184,.12);}",
      ".dfv-orb.listening{background:radial-gradient(circle at 35% 30%,#34d399,#059669 65%,#064e3b);box-shadow:0 0 36px rgba(16,185,129,.35);}",
      ".dfv-orb.recognizing{background:radial-gradient(circle at 35% 30%,#fbbf24,#d97706 68%,#78350f);box-shadow:0 0 34px rgba(245,158,11,.34);}",
      ".dfv-orb.thinking{background:radial-gradient(circle at 35% 30%,#a78bfa,#6366f1 68%,#312e81);box-shadow:0 0 38px rgba(129,140,248,.38);}",
      ".dfv-orb.speaking{background:radial-gradient(circle at 35% 30%,#38bdf8,#0284c7 65%,#0c4a6e);box-shadow:0 0 42px rgba(56,189,248,.46);}",
      ".dfv-phase-label{font-size:18px;font-weight:650;color:var(--dfv-text);margin:0 0 4px;}",
      ".dfv-phase-sub{font-size:12.5px;color:var(--dfv-sec);margin:0 0 14px;}",
      ".dfv-meter{width:220px;height:6px;border-radius:999px;background:rgba(255,255,255,.08);overflow:hidden;margin-bottom:18px;}",
      ".dfv-meter-fill{height:100%;border-radius:999px;background:linear-gradient(90deg,#10b981,#38bdf8);transition:width .08s linear;}",
      ".dfv-btn-row{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:10px;}",
      ".dfv-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:36px;padding:7px 15px;border-radius:999px;border:1px solid var(--dfv-line-strong);background:var(--dfv-surface);color:var(--dfv-text);font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap;transition:background .15s ease,border-color .15s ease;}",
      ".dfv-btn:hover:not(:disabled){background:#1f232c;border-color:rgba(255,255,255,.24);}",
      ".dfv-btn:disabled{opacity:.48;cursor:not-allowed;}",
      ".dfv-btn.hero{min-height:44px;padding:10px 26px;font-size:14.5px;background:var(--dfv-text);color:#0d0e11;border-color:transparent;}",
      ".dfv-btn.hero:hover:not(:disabled){background:#e5e7eb;}",
      ".dfv-btn.danger{background:rgba(239,68,68,.16);color:#f87171;border-color:rgba(239,68,68,.4);}",
      ".dfv-btn.danger:hover:not(:disabled){background:rgba(239,68,68,.24);}",
      ".dfv-btn.warn{background:rgba(245,158,11,.15);color:#fbbf24;border-color:rgba(245,158,11,.36);}",
      ".dfv-btn.sm{min-height:30px;padding:4px 12px;font-size:12px;}",
      ".dfv-banner{padding:10px 14px;border-radius:10px;font-size:12.5px;border:1px solid var(--dfv-line);background:var(--dfv-surface);color:var(--dfv-sec);}",
      ".dfv-banner.bad{border-color:rgba(239,68,68,.38);background:rgba(239,68,68,.1);color:#fca5a5;}",
      ".dfv-banner.warn{border-color:rgba(245,158,11,.38);background:rgba(245,158,11,.1);color:#fcd34d;}",
      ".dfv-banner.ok{border-color:rgba(16,185,129,.35);background:rgba(16,185,129,.1);color:#6ee7b7;}",
      ".dfv-banner.info{border-color:rgba(56,189,248,.32);background:rgba(56,189,248,.09);color:#bae6fd;}",
      ".dfv-sec-title{margin:0 0 12px;font-size:14.5px;font-weight:650;display:flex;align-items:center;justify-content:space-between;gap:8px;}",
      ".dfv-transcript{max-height:360px;min-height:190px;overflow-y:auto;display:grid;gap:10px;padding-right:4px;}",
      ".dfv-msg{padding:10px 13px;border-radius:12px;font-size:13.5px;line-height:1.55;white-space:pre-wrap;word-break:break-word;}",
      ".dfv-msg.user{background:rgba(56,189,248,.11);border:1px solid rgba(56,189,248,.22);margin-left:28px;}",
      ".dfv-msg.assistant{background:var(--dfv-surface);border:1px solid var(--dfv-line);margin-right:28px;}",
      ".dfv-msg-meta{font-size:11px;color:var(--dfv-muted);margin-bottom:4px;display:flex;gap:8px;align-items:center;}",
      ".dfv-empty{text-align:center;color:var(--dfv-muted);font-size:12.5px;padding:34px 10px;}",
      ".dfv-compose{display:flex;gap:8px;margin-top:12px;}",
      ".dfv-input,.dfv-select{width:100%;height:36px;border-radius:9px;border:1px solid var(--dfv-line-strong);background:var(--dfv-bg);color:var(--dfv-text);padding:0 11px;font-size:13px;}",
      ".dfv-input:focus,.dfv-select:focus{outline:none;border-color:var(--dfv-accent);}",
      ".dfv-field{display:flex;flex-direction:column;gap:6px;margin-bottom:13px;}",
      ".dfv-label{font-size:12.5px;color:var(--dfv-sec);font-weight:500;display:flex;align-items:center;justify-content:space-between;gap:8px;}",
      ".dfv-toggle{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:9px 11px;border-radius:9px;background:var(--dfv-surface);border:1px solid var(--dfv-line);margin-bottom:10px;cursor:pointer;}",
      ".dfv-toggle-text{display:flex;flex-direction:column;gap:2px;}",
      ".dfv-toggle-title{font-size:13px;font-weight:550;color:var(--dfv-text);}",
      ".dfv-toggle-desc{font-size:11.5px;color:var(--dfv-muted);}",
      ".dfv-hint{font-size:11.5px;color:var(--dfv-muted);line-height:1.45;}",
      ".dfv-row-inline{display:flex;gap:8px;align-items:center;}",
      /* —— 对话输入框内嵌声波按钮 —— */
      ".dfv-inline-btn{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;padding:0;border-radius:999px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.04);color:#e5e7eb;cursor:pointer;transition:background .15s ease,border-color .15s ease,color .15s ease,box-shadow .2s ease;flex-shrink:0;}",
      ".dfv-inline-btn:hover{background:rgba(56,189,248,.14);border-color:rgba(56,189,248,.45);color:#7dd3fc;}",
      ".dfv-inline-btn.active{background:rgba(16,185,129,.2);border-color:rgba(52,211,153,.7);color:#6ee7b7;box-shadow:0 0 12px rgba(16,185,129,.42);animation:dfvPulse 1.8s ease-in-out infinite;}",
      ".dfv-inline-btn.speaking{background:rgba(56,189,248,.22);border-color:rgba(56,189,248,.75);color:#7dd3fc;box-shadow:0 0 14px rgba(56,189,248,.45);}",
      "@keyframes dfvPulse{0%,100%{box-shadow:0 0 8px rgba(16,185,129,.35);}50%{box-shadow:0 0 16px rgba(16,185,129,.65);}}",
      /* —— 对话输入框上方紧凑通话浮条 —— */
      ".dfv-dock{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;padding:8px 12px;margin:0 0 8px;border-radius:12px;border:1px solid rgba(56,189,248,.24);background:rgba(19,20,24,.94);color:#f3f4f6;font:400 12.5px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.28);backdrop-filter:blur(8px);}",
      ".dfv-dock,.dfv-dock *{box-sizing:border-box;}",
      ".dfv-dock.error{border-color:rgba(239,68,68,.4);background:rgba(40,16,18,.92);}",
      ".dfv-dock-left{display:flex;align-items:center;gap:10px;min-width:0;flex:1 1 220px;}",
      ".dfv-bars{display:inline-flex;align-items:center;gap:2px;height:18px;flex-shrink:0;}",
      ".dfv-bar{width:3px;border-radius:999px;background:#34d399;transition:height .08s linear,background .2s ease;}",
      ".dfv-dock.speaking .dfv-bar{background:#38bdf8;}",
      ".dfv-dock.thinking .dfv-bar{background:#a78bfa;}",
      ".dfv-dock.recognizing .dfv-bar{background:#fbbf24;}",
      ".dfv-dock.muted .dfv-bar{background:#6b7280;}",
      ".dfv-dock-text{min-width:0;display:flex;flex-direction:column;gap:1px;}",
      ".dfv-dock-phase{font-size:12px;font-weight:650;color:#f3f4f6;display:flex;align-items:center;gap:6px;white-space:nowrap;}",
      ".dfv-dock-sub{font-size:11.5px;color:#9ca3af;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:440px;}",
      ".dfv-dock-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}",
      ".dfv-dock-select{height:26px;border-radius:7px;border:1px solid rgba(255,255,255,.14);background:#0d0e11;color:#e5e7eb;font-size:11.5px;padding:0 6px;max-width:110px;}",
      ".dfv-dock-btn{display:inline-flex;align-items:center;justify-content:center;height:26px;padding:0 10px;border-radius:999px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.06);color:#f3f4f6;font-size:11.5px;font-weight:600;cursor:pointer;white-space:nowrap;}",
      ".dfv-dock-btn:hover{background:rgba(255,255,255,.12);}",
      ".dfv-dock-btn.warn{border-color:rgba(245,158,11,.4);background:rgba(245,158,11,.15);color:#fcd34d;}",
      ".dfv-dock-btn.danger{border-color:rgba(239,68,68,.45);background:rgba(239,68,68,.18);color:#fca5a5;}",
      "@media(max-width:920px){.dfv-grid{grid-template-columns:1fr;}}",
    ].join("\n");

    function injectStyles() {
      if (typeof document === "undefined") return;
      if (document.getElementById(STYLE_ID)) return;
      var style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = SCOPED_CSS;
      document.head.appendChild(style);
    }

    function VoiceIcon(props) {
      var size = (props && props.size) || 18;
      return h(
        "svg",
        {
          width: size,
          height: size,
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 2,
          strokeLinecap: "round",
          strokeLinejoin: "round",
          "aria-hidden": "true",
        },
        h("path", { d: "M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" }),
        h("path", { d: "M19 10v2a7 7 0 0 1-14 0v-2" }),
        h("line", { x1: 12, y1: 19, x2: 12, y2: 22 })
      );
    }

    function WaveIcon(props) {
      var size = (props && props.size) || 17;
      return h(
        "svg",
        {
          width: size,
          height: size,
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 2.2,
          strokeLinecap: "round",
          "aria-hidden": "true",
        },
        h("line", { x1: 4, y1: 10, x2: 4, y2: 14 }),
        h("line", { x1: 8, y1: 6, x2: 8, y2: 18 }),
        h("line", { x1: 12, y1: 3, x2: 12, y2: 21 }),
        h("line", { x1: 16, y1: 7, x2: 16, y2: 17 }),
        h("line", { x1: 20, y1: 10, x2: 20, y2: 14 })
      );
    }

    function computeRms(samples) {
      if (!samples || !samples.length) return 0;
      var sum = 0;
      for (var i = 0; i < samples.length; i++) {
        var v = samples[i];
        sum += v * v;
      }
      return Math.sqrt(sum / samples.length);
    }

    function mergeFloat32Chunks(chunks) {
      var total = 0;
      for (var i = 0; i < chunks.length; i++) total += chunks[i].length;
      var out = new Float32Array(total);
      var offset = 0;
      for (var j = 0; j < chunks.length; j++) {
        out.set(chunks[j], offset);
        offset += chunks[j].length;
      }
      return out;
    }

    function downsampleTo16k(input, inputSampleRate) {
      if (inputSampleRate === TARGET_SAMPLE_RATE) return input;
      var ratio = inputSampleRate / TARGET_SAMPLE_RATE;
      var outLen = Math.max(1, Math.round(input.length / ratio));
      var out = new Float32Array(outLen);
      for (var i = 0; i < outLen; i++) {
        var pos = i * ratio;
        var idx = Math.floor(pos);
        var frac = pos - idx;
        var a = input[idx] || 0;
        var b = input[idx + 1] !== undefined ? input[idx + 1] : a;
        out[i] = a + (b - a) * frac;
      }
      return out;
    }

    function encodeWavPcm16(samples, sampleRate) {
      var buf = new ArrayBuffer(44 + samples.length * 2);
      var view = new DataView(buf);
      function writeAscii(off, str) {
        for (var i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
      }
      writeAscii(0, "RIFF");
      view.setUint32(4, 36 + samples.length * 2, true);
      writeAscii(8, "WAVE");
      writeAscii(12, "fmt ");
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, sampleRate, true);
      view.setUint32(28, sampleRate * 2, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      writeAscii(36, "data");
      view.setUint32(40, samples.length * 2, true);
      var off = 44;
      for (var i = 0; i < samples.length; i++) {
        var s = samples[i];
        if (s > 1) s = 1;
        else if (s < -1) s = -1;
        view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        off += 2;
      }
      return new Blob([buf], { type: "audio/wav" });
    }

    function formatClock(ts) {
      try {
        var d = new Date(ts);
        var hh = String(d.getHours()).padStart(2, "0");
        var mm = String(d.getMinutes()).padStart(2, "0");
        var ss = String(d.getSeconds()).padStart(2, "0");
        return hh + ":" + mm + ":" + ss;
      } catch (e) {
        return "";
      }
    }

    /**
     * 流式回复分句器：订阅 DSH session eventSource
     * - 严格忽略历史消息（seq <= baseline）、reasoning 思考块与工具参数
     * - 跳过 Markdown 代码围栏（```...```），只吐出适合口语朗读的句子
     */
    function StreamReplyFeed(onSentence, onTurnEnd) {
      this.onSentence = onSentence;
      this.onTurnEnd = onTurnEnd || function () {};
      this.seen = {};
      this.streamed = {};
      this.pending = "";
      this.baseline = -1;
      this.fence = false;
      this.turn = undefined;
    }

    StreamReplyFeed.prototype.reset = function (entries) {
      this.seen = {};
      this.streamed = {};
      this.pending = "";
      this.fence = false;
      this.turn = undefined;
      var maxSeq = -1;
      if (Array.isArray(entries)) {
        for (var i = 0; i < entries.length; i++) {
          var seq = entries[i] && entries[i].event && typeof entries[i].event.seq === "number" ? entries[i].event.seq : -1;
          if (seq > maxSeq) maxSeq = seq;
        }
      }
      this.baseline = maxSeq;
    };

    StreamReplyFeed.prototype.accept = function (snapshot) {
      if (!snapshot || !snapshot.change) return;
      if (snapshot.change.kind === "prepend") return;
      var entries = [];
      if (snapshot.change.kind === "append") {
        entries = Array.isArray(snapshot.change.entries) ? snapshot.change.entries : [];
      } else if (snapshot.change.kind === "settle-assistant") {
        entries = snapshot.change.entry ? [snapshot.change.entry] : [];
      } else if (Array.isArray(snapshot.entries)) {
        entries = snapshot.entries;
      }

      for (var i = 0; i < entries.length; i++) {
        var ev = entries[i] && entries[i].event;
        if (!ev || typeof ev.seq !== "number" || ev.seq <= this.baseline) continue;
        var attemptId = ev.data && ev.data.attemptId !== undefined ? ev.data.attemptId : "";
        var key = ev.type + ":" + ev.seq + ":" + attemptId;
        if (this.seen[key]) continue;
        this.seen[key] = true;

        var evTurn = ev.data ? ev.data.turn : undefined;
        if (ev.type === "turn/start" && this.turn === undefined && evTurn !== undefined) {
          this.turn = evTurn;
        }
        if (this.turn === undefined || evTurn !== this.turn) continue;

        var step = evTurn + ":" + (ev.data && ev.data.step !== undefined ? ev.data.step : 0);
        if (ev.type === "assistant/live-chunk" && ev.data && ev.data.chunk && ev.data.chunk.type === "text-delta") {
          var delta = ev.data.chunk.text;
          if (typeof delta === "string" && delta.length > 0) {
            this.streamed[step] = (this.streamed[step] || "") + delta;
            this.append(delta);
          }
        } else if (ev.type === "assistant/message" && ev.surfaceOp === "append") {
          var content = ev.data && ev.data.message ? ev.data.message.content : null;
          var fullText = "";
          if (typeof content === "string") {
            fullText = content;
          } else if (Array.isArray(content)) {
            for (var b = 0; b < content.length; b++) {
              var blk = content[b];
              if (blk && blk.type === "text" && typeof blk.text === "string") {
                fullText += blk.text;
              }
            }
          }
          var already = this.streamed[step] || "";
          if (fullText.indexOf(already) === 0) {
            var tail = fullText.slice(already.length);
            if (tail) {
              this.streamed[step] = fullText;
              this.append(tail);
            }
          }
          this.flush();
        } else if (ev.type === "turn/end") {
          this.flush();
          // 允许下一轮（含用户直接打字触发的新回合）继续被朗读
          if (ev.seq > this.baseline) this.baseline = ev.seq;
          this.turn = undefined;
          this.onTurnEnd();
        }
      }
    };

    StreamReplyFeed.prototype.append = function (text) {
      this.pending += text;
      var re = /[。！？!?；;\n]|\.(?:\s|$)/;
      var match = re.exec(this.pending);
      while (match) {
        var at = match.index + match[0].length;
        var part = this.pending.slice(0, at);
        this.pending = this.pending.slice(at);
        this.emit(part);
        match = re.exec(this.pending);
      }
      if (this.pending.length > 140) {
        var commaAt = this.pending.slice(0, 120).lastIndexOf("，");
        var spaceAt = this.pending.slice(0, 120).lastIndexOf(" ");
        var splitAt = commaAt > 24 ? commaAt + 1 : spaceAt > 30 ? spaceAt : 120;
        this.emit(this.pending.slice(0, splitAt));
        this.pending = this.pending.slice(splitAt);
      }
    };

    StreamReplyFeed.prototype.flush = function () {
      if (this.pending && this.pending.trim()) {
        this.emit(this.pending);
      }
      this.pending = "";
    };

    StreamReplyFeed.prototype.emit = function (raw) {
      var parts = raw.split("```");
      var clean = "";
      for (var i = 0; i < parts.length; i++) {
        if (!this.fence) clean += parts[i];
        if (i < parts.length - 1) this.fence = !this.fence;
      }
      clean = clean
        .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
        .replace(/https?:\/\/\S+/g, "")
        .replace(/^[\s#>*-]+/gm, "")
        .replace(/[`*_~]/g, "")
        .trim();

      while (clean.length > 120) {
        var sp = clean.slice(0, 120).lastIndexOf(" ");
        var at = sp > 40 ? sp : 120;
        var seg = clean.slice(0, at).trim();
        if (seg) this.onSentence(seg);
        clean = clean.slice(at).trim();
      }
      if (clean) this.onSentence(clean);
    };

    /**
     * 共享 TTS 播放工具（支持本地 Qwen3-TTS 1.7B / Edge 免费音色，断网回退 speechSynthesis）
     */
    function fetchTtsBlob(sentence, opts, signal) {
      var payload =
        typeof opts === "string"
          ? { text: sentence, voice: opts }
            : {
              text: sentence,
              engine: opts && opts.ttsEngine,
              allowOnlineFallback: Boolean(opts && opts.allowOnlineFallback),
              voice: opts && opts.voice,
              rate: opts && opts.rate,
              speaker: opts && opts.qwenSpeaker,
              instruct: opts && opts.qwenInstruct,
            };
      return apiFetch("/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: signal,
      })
        .then(function (res) {
          if (!res.ok) throw new Error("HTTP " + res.status);
          var engineHeader = res.headers && typeof res.headers.get === "function" ? res.headers.get("X-TTS-Engine") : "";
          return res.blob().then(function (blob) {
            return { blob: blob, engine: engineHeader || "" };
          });
        })
        .catch(function () {
          return null;
        });
    }

    function speakFallbackUtterance(text, shouldContinue) {
      return new Promise(function (resolve) {
        if (!shouldContinue() || typeof window === "undefined" || !window.speechSynthesis) {
          resolve();
          return;
        }
        try {
          var utter = new SpeechSynthesisUtterance(text);
          utter.lang = "zh-CN";
          var voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
          var zh = voices.find(function (v) {
            return v.lang && v.lang.toLowerCase().indexOf("zh") === 0;
          });
          if (zh) utter.voice = zh;
          utter.onend = function () {
            resolve();
          };
          utter.onerror = function () {
            resolve();
          };
          window.speechSynthesis.speak(utter);
        } catch (e) {
          resolve();
        }
      });
    }

    /**
     * 会话内自由语音控制器（绑定单个 DSH 对话 sessionId）
     */
    function InlineVoiceController(binding, conversation, onChange) {
      this.binding = binding;
      this.conversation = conversation;
      this.onChange = onChange;
      this.state = {
        active: false,
        phase: "idle",
        muted: false,
        level: 0,
        transcript: "",
        speakingText: "",
        error: "",
        ttsEngine: "edge",
        allowOnlineFallback: false,
        qwenSpeaker: "Serena",
        qwenSpeakers: FALLBACK_QWEN_SPEAKERS,
        voice: "zh-CN-XiaoxiaoNeural",
        voices: FALLBACK_VOICES,
        capturing: false,
      };
      this.config = {
        ttsEngine: "edge",
        allowOnlineFallback: false,
        qwenSpeaker: "Serena",
        qwenInstruct: "用自然放松、像真人在面对面聊天的温和语气说，语速适中",
        voice: "zh-CN-XiaoxiaoNeural",
        rate: "+0%",
        silenceMs: 1200,
        vadThreshold: 0.022,
        bargeInEnabled: true,
        language: "auto",
      };
      this.generation = 0;
      this.queue = [];
      this.prefetchMap = {};
      this.pumping = false;
      this.awaiting = false;
      this.transcribing = false;
      this.ownTurn = false;
      this.streamRef = null;
      this.audioCtx = null;
      this.processor = null;
      this.sourceNode = null;
      this.currentAudio = null;
      this.currentBlobUrl = null;
      this.ttsAbort = null;
      this.unsubEvents = null;
      this.unsubSession = null;

      // VAD 状态
      this.preRoll = [];
      this.speechChunks = [];
      this.capturingSpeech = false;
      this.startHits = 0;
      this.bargeHits = 0;
      this.lastLoudAt = 0;
      this.speechStartedAt = 0;

      var self = this;
      this.feed = new StreamReplyFeed(
        function (sentence) {
          self.enqueueSentence(sentence);
        },
        function () {
          self.awaiting = false;
          self.ownTurn = false;
          self.refreshPhase();
        }
      );
    }

    InlineVoiceController.prototype.patch = function (p) {
      this.state = Object.assign({}, this.state, p);
      this.onChange(this.state);
    };

    InlineVoiceController.prototype.refreshPhase = function () {
      if (!this.state.active) {
        this.patch({ phase: "idle" });
        return;
      }
      var next = this.transcribing
        ? "recognizing"
        : this.pumping || this.queue.length > 0
          ? "speaking"
          : this.awaiting
            ? "thinking"
            : "listening";
      if (this.state.phase !== next) {
        this.patch({ phase: next });
      }
    };

    InlineVoiceController.prototype.stopAudioOnly = function () {
      if (this.ttsAbort) {
        try {
          this.ttsAbort.abort();
        } catch (e) {}
        this.ttsAbort = null;
      }
      if (this.currentAudio) {
        try {
          this.currentAudio.pause();
          this.currentAudio.src = "";
        } catch (e) {}
        this.currentAudio = null;
      }
      if (this.currentBlobUrl) {
        try {
          URL.revokeObjectURL(this.currentBlobUrl);
        } catch (e) {}
        this.currentBlobUrl = null;
      }
      if (typeof window !== "undefined" && window.speechSynthesis) {
        try {
          window.speechSynthesis.cancel();
        } catch (e) {}
      }
    };

    InlineVoiceController.prototype.resetVad = function () {
      this.speechChunks = [];
      this.capturingSpeech = false;
      this.startHits = 0;
      this.bargeHits = 0;
      this.lastLoudAt = 0;
      this.speechStartedAt = 0;
      if (this.state.capturing) this.patch({ capturing: false });
    };

    InlineVoiceController.prototype.teardownMic = function () {
      if (this.processor) {
        try {
          this.processor.disconnect();
          this.processor.onaudioprocess = null;
        } catch (e) {}
        this.processor = null;
      }
      if (this.sourceNode) {
        try {
          this.sourceNode.disconnect();
        } catch (e) {}
        this.sourceNode = null;
      }
      if (this.audioCtx) {
        try {
          this.audioCtx.close();
        } catch (e) {}
        this.audioCtx = null;
      }
      if (this.streamRef) {
        try {
          var tracks = this.streamRef.getTracks();
          for (var i = 0; i < tracks.length; i++) tracks[i].stop();
        } catch (e) {}
        this.streamRef = null;
      }
    };

    InlineVoiceController.prototype.enqueueSentence = function (sentence) {
      if (!this.state.active) return;
      var text = String(sentence || "").trim();
      if (!text) return;
      var item = { text: text, gen: this.generation };
      // 提前发起 TTS 预取，做到第 i 句播放时第 i+1 句已下载好
      var abortSignal = this.ttsAbort ? this.ttsAbort.signal : undefined;
      item.blobPromise = fetchTtsBlob(text, this.config, abortSignal);
      this.queue.push(item);
      this.patch({ speakingText: text });
      this.pumpQueue();
    };

    InlineVoiceController.prototype.playBlob = function (blob, gen) {
      var self = this;
      return new Promise(function (resolve) {
        if (!blob || gen !== self.generation || !self.state.active) {
          resolve(false);
          return;
        }
        try {
          var url = URL.createObjectURL(blob);
          var audio = new Audio(url);
          self.currentBlobUrl = url;
          self.currentAudio = audio;
          var done = function (ok) {
            if (self.currentAudio === audio) self.currentAudio = null;
            if (self.currentBlobUrl === url) self.currentBlobUrl = null;
            try {
              URL.revokeObjectURL(url);
            } catch (e) {}
            resolve(ok);
          };
          audio.onended = function () {
            done(true);
          };
          audio.onerror = function () {
            done(false);
          };
          var p = audio.play();
          if (p && typeof p.catch === "function") {
            p.catch(function () {
              done(false);
            });
          }
        } catch (e) {
          resolve(false);
        }
      });
    };

    InlineVoiceController.prototype.pumpQueue = async function () {
      if (this.pumping || !this.state.active) return;
      this.pumping = true;
      var myGen = this.generation;
      this.patch({ phase: "speaking" });
      try {
        while (this.queue.length > 0 && this.state.active && myGen === this.generation) {
          var item = this.queue.shift();
          if (!item || item.gen !== myGen) continue;
          this.patch({ speakingText: item.text });
          var fetched = await item.blobPromise;
          if (!this.state.active || myGen !== this.generation) break;
          var blob = fetched && fetched.blob ? fetched.blob : null;
          if (blob && blob.size > 0) {
            var ok = await this.playBlob(blob, myGen);
            if (!ok && this.state.active && myGen === this.generation) {
              await speakFallbackUtterance(item.text, () => this.state.active && myGen === this.generation);
            }
          } else {
            await speakFallbackUtterance(item.text, () => this.state.active && myGen === this.generation);
          }
        }
      } finally {
        if (myGen === this.generation) {
          this.pumping = false;
          this.refreshPhase();
          if (this.queue.length > 0 && this.state.active) {
            this.pumpQueue();
          }
        }
      }
    };

    InlineVoiceController.prototype.interrupt = function (keepSeedFrames) {
      if (!this.state.active) return;
      this.generation += 1;
      this.stopAudioOnly();
      if (typeof AbortController !== "undefined") {
        this.ttsAbort = new AbortController();
      }
      this.queue = [];
      this.pumping = false;
      this.awaiting = false;
      this.transcribing = false;
      if (this.ownTurn && this.binding && this.binding.session && this.binding.session.getSnapshot().running) {
        this.conversation.cancel().catch(function () {});
      }
      this.ownTurn = false;
      if (this.binding && this.binding.eventSource) {
        this.feed.reset(this.binding.eventSource.getSnapshot().entries);
      }
      this.bargeHits = 0;
      if (keepSeedFrames && keepSeedFrames.length) {
        this.capturingSpeech = true;
        this.speechChunks = keepSeedFrames.slice();
        this.speechStartedAt = Date.now();
        this.lastLoudAt = Date.now();
        this.patch({ phase: "listening", error: "", speakingText: "", capturing: true });
      } else {
        this.resetVad();
        this.patch({ phase: "listening", error: "", speakingText: "" });
      }
    };

    InlineVoiceController.prototype.finalizeUtterance = async function () {
      if (!this.capturingSpeech || !this.state.active) return;
      var chunks = this.speechChunks;
      var inputRate = this.audioCtx ? this.audioCtx.sampleRate : 48000;
      this.resetVad();

      if (!chunks.length) {
        this.refreshPhase();
        return;
      }
      var merged = mergeFloat32Chunks(chunks);
      if (merged.length / inputRate < MIN_UTTERANCE_SECONDS) {
        this.refreshPhase();
        return;
      }

      var wav = encodeWavPcm16(downsampleTo16k(merged, inputRate), TARGET_SAMPLE_RATE);
      var myGen = this.generation;
      this.transcribing = true;
      this.patch({ phase: "recognizing", error: "" });

      try {
        var res = await apiFetch(
          "/asr?language=" + encodeURIComponent(this.config.language || "auto"),
          {
            method: "POST",
            headers: { "Content-Type": "audio/wav" },
            body: wav,
          }
        );
        var data = await res.json();
        if (!this.state.active || myGen !== this.generation) return;
        if (!res.ok || !data.ok) {
          this.patch({ error: data.error || "语音识别失败" });
          return;
        }
        var text = String(data.text || "").trim();
        if (!text) return;
        this.patch({ transcript: text, speakingText: "" });

        // 直接走当前对话的原生 send(text)，记录留在本对话中
        this.feed.reset(this.binding.eventSource.getSnapshot().entries);
        this.ownTurn = true;
        this.awaiting = true;
        this.patch({ phase: "thinking" });
        await this.conversation.send(text);
      } catch (err) {
        if (this.state.active && myGen === this.generation) {
          this.ownTurn = false;
          this.awaiting = false;
          this.patch({ error: err && err.message ? err.message : String(err) });
        }
      } finally {
        if (myGen === this.generation) {
          this.transcribing = false;
          this.refreshPhase();
        }
      }
    };

    InlineVoiceController.prototype.setMuted = function (muted) {
      this.patch({ muted: Boolean(muted), level: 0 });
      if (muted) this.resetVad();
    };

    InlineVoiceController.prototype.changeVoice = function (voiceId) {
      if (this.config.ttsEngine === "qwen3-local") {
        this.config.qwenSpeaker = voiceId;
        this.patch({ qwenSpeaker: voiceId });
        apiFetch("/config", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ qwenSpeaker: voiceId }),
        }).catch(function () {});
        return;
      }
      this.config.voice = voiceId;
      this.patch({ voice: voiceId });
      apiFetch("/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voice: voiceId }),
      }).catch(function () {});
    };

    InlineVoiceController.prototype.changeEngine = function (engine) {
      this.config.ttsEngine = engine;
      this.patch({ ttsEngine: engine });
      apiFetch("/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ttsEngine: engine }),
      }).catch(function () {});
    };

    InlineVoiceController.prototype.start = async function () {
      if (this.state.active) return;
      this.patch({ error: "" });

      if (!this.binding || !this.conversation) {
        this.patch({ error: "当前会话尚未就绪，请先发送一条消息或重开会话" });
        return;
      }

      var snap;
      try {
        var r = await apiFetch("/status");
        snap = await r.json();
      } catch (err) {
        this.patch({ error: "无法连接同源自由语音接口（/api/dsh-free-voice）" });
        return;
      }

      if (snap && snap.config) {
        this.config = Object.assign({}, this.config, snap.config);
      }
      this.patch({
        voices: snap && snap.voices && snap.voices.length ? snap.voices : FALLBACK_VOICES,
        qwenSpeakers: snap && snap.qwenSpeakers && snap.qwenSpeakers.length ? snap.qwenSpeakers : FALLBACK_QWEN_SPEAKERS,
        ttsEngine: this.config.ttsEngine || "edge",
        allowOnlineFallback: this.config.allowOnlineFallback === true,
        qwenSpeaker: this.config.qwenSpeaker || "Serena",
        voice: this.config.voice || "zh-CN-XiaoxiaoNeural",
      });
      if (snap && snap.asrStatus && !snap.asrStatus.ready) {
        this.patch({ error: snap.asrStatus.detail });
        return;
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        this.patch({ error: "当前环境不支持麦克风访问（getUserMedia）" });
        return;
      }

      try {
        var stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        this.streamRef = stream;

        var AudioCtx = window.AudioContext || window.webkitAudioContext;
        var audioCtx = new AudioCtx();
        this.audioCtx = audioCtx;
        var source = audioCtx.createMediaStreamSource(stream);
        this.sourceNode = source;
        var processor = audioCtx.createScriptProcessor(4096, 1, 1);
        this.processor = processor;
        var silentGain = audioCtx.createGain();
        silentGain.gain.value = 0;
        source.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(audioCtx.destination);

        if (typeof AbortController !== "undefined") {
          this.ttsAbort = new AbortController();
        }
        this.generation += 1;
        this.queue = [];
        this.pumping = false;
        this.awaiting = false;
        this.transcribing = false;
        this.ownTurn = false;
        this.preRoll = [];
        this.resetVad();

        this.feed.reset(this.binding.eventSource.getSnapshot().entries);

        var self = this;
        this.unsubEvents = this.binding.eventSource.subscribe(function (evSnap) {
          if (!self.state.active) return;
          self.feed.accept(evSnap);
        });
        if (this.binding.session && typeof this.binding.session.subscribe === "function") {
          this.unsubSession = this.binding.session.subscribe(function () {
            if (self.binding.session.getSnapshot().removed) self.stop();
          });
        }

        this.patch({
          active: true,
          phase: "listening",
          muted: false,
          transcript: "",
          speakingText: "",
          error: "",
        });

        processor.onaudioprocess = function (ev) {
          if (!self.state.active) return;
          var input = ev.inputBuffer.getChannelData(0);
          var copy = new Float32Array(input.length);
          copy.set(input);

          if (self.state.muted) {
            if (self.state.level !== 0) self.patch({ level: 0 });
            return;
          }

          var rms = computeRms(copy);
          var uiLevel = Math.min(1, rms * 14);
          self.patch({ level: uiLevel });

          var threshold = Number(self.config.vadThreshold) || 0.022;
          var silenceMs = Number(self.config.silenceMs) || 1200;
          var curPhase = self.state.phase;

          // 开口打断：AI 正在思考或朗读时持续高于阈值立即中断
          if (curPhase === "speaking" || curPhase === "thinking") {
            if (!self.config.bargeInEnabled) {
              self.bargeHits = 0;
              return;
            }
            var bargeTh = Math.max(threshold * 1.85, 0.045);
            if (rms >= bargeTh) {
              self.bargeHits += 1;
              self.preRoll.push(copy);
              if (self.preRoll.length > BARGE_IN_FRAMES + 2) self.preRoll.shift();
              if (self.bargeHits >= BARGE_IN_FRAMES) {
                var seed = self.preRoll.slice();
                self.preRoll = [];
                self.interrupt(seed);
              }
            } else {
              self.bargeHits = 0;
            }
            return;
          }

          if (curPhase !== "listening") return;

          var now = Date.now();
          if (!self.capturingSpeech) {
            self.preRoll.push(copy);
            if (self.preRoll.length > PRE_ROLL_MAX_FRAMES) self.preRoll.shift();
            if (rms >= threshold) {
              self.startHits += 1;
              if (self.startHits >= SPEECH_START_FRAMES) {
                self.capturingSpeech = true;
                self.speechChunks = self.preRoll.slice();
                self.preRoll = [];
                self.speechStartedAt = now;
                self.lastLoudAt = now;
                self.startHits = 0;
                self.patch({ capturing: true });
              }
            } else {
              self.startHits = 0;
            }
          } else {
            self.speechChunks.push(copy);
            if (rms >= threshold * 0.72) self.lastLoudAt = now;
            if (now - self.lastLoudAt >= silenceMs || (now - self.speechStartedAt) / 1000 >= MAX_UTTERANCE_SECONDS) {
              self.finalizeUtterance();
            }
          }
        };
      } catch (err) {
        this.teardownMic();
        this.patch({
          active: false,
          phase: "idle",
          error: "无法启动麦克风：" + (err && err.message ? err.message : String(err)),
        });
      }
    };

    InlineVoiceController.prototype.stop = function () {
      this.generation += 1;
      this.stopAudioOnly();
      if (this.unsubEvents) {
        try {
          this.unsubEvents();
        } catch (e) {}
        this.unsubEvents = null;
      }
      if (this.unsubSession) {
        try {
          this.unsubSession();
        } catch (e) {}
        this.unsubSession = null;
      }
      this.teardownMic();
      this.queue = [];
      this.pumping = false;
      this.awaiting = false;
      this.transcribing = false;
      this.ownTurn = false;
      this.resetVad();
      this.patch({
        active: false,
        phase: "idle",
        level: 0,
        muted: false,
        speakingText: "",
        capturing: false,
      });
    };

    /**
     * 共享给 conversation.input.right 与 conversation.input.dock 的视图状态对象
     */
    function InlineVoiceView(binding, conversation, onDispose) {
      this.onDispose = onDispose;
      this.listeners = [];
      this.refs = 0;
      this.disposed = false;
      var self = this;
      this.controller =
        binding && conversation
          ? new InlineVoiceController(binding, conversation, function (voiceState) {
              self.emit(voiceState);
            })
          : null;
      this.viewState = this.controller
        ? this.controller.state
        : {
            active: false,
            phase: "idle",
            muted: false,
            level: 0,
            transcript: "",
            speakingText: "",
            error: "",
            ttsEngine: "edge",
            allowOnlineFallback: false,
            qwenSpeaker: "Serena",
            qwenSpeakers: FALLBACK_QWEN_SPEAKERS,
            voice: "zh-CN-XiaoxiaoNeural",
            voices: FALLBACK_VOICES,
            capturing: false,
          };
    }

    InlineVoiceView.prototype.snapshot = function () {
      return this.viewState;
    };

    InlineVoiceView.prototype.subscribe = function (fn) {
      var self = this;
      this.listeners.push(fn);
      return function () {
        var idx = self.listeners.indexOf(fn);
        if (idx >= 0) self.listeners.splice(idx, 1);
      };
    };

    InlineVoiceView.prototype.emit = function (next) {
      if (this.disposed) return;
      this.viewState = next;
      var list = this.listeners.slice();
      for (var i = 0; i < list.length; i++) list[i]();
    };

    InlineVoiceView.prototype.retain = function () {
      var self = this;
      this.refs += 1;
      return function () {
        self.refs -= 1;
        queueMicrotask(function () {
          if (self.refs === 0) self.dispose();
        });
      };
    };

    InlineVoiceView.prototype.dispose = function () {
      if (this.disposed) return;
      this.disposed = true;
      if (this.controller) this.controller.stop();
      this.listeners = [];
      if (this.onDispose) this.onDispose();
    };

    InlineVoiceView.prototype.toggle = function () {
      if (!this.controller) {
        this.emit(Object.assign({}, this.viewState, { error: "当前会话尚未就绪，请先打开或新建一个对话" }));
        return;
      }
      if (this.viewState.active) this.controller.stop();
      else this.controller.start();
    };

    InlineVoiceView.prototype.stop = function () {
      if (this.controller) this.controller.stop();
    };

    InlineVoiceView.prototype.dismissError = function () {
      if (this.controller) this.controller.patch({ error: "" });
      else this.emit(Object.assign({}, this.viewState, { error: "" }));
    };

    function useInlineVoiceView(view) {
      var _s = useState(function () {
        return view ? view.snapshot() : null;
      });
      var snap = _s[0];
      var setSnap = _s[1];

      useEffect(
        function () {
          injectStyles();
          if (!view) return;
          var release = view.retain();
          setSnap(view.snapshot());
          var unsub = view.subscribe(function () {
            setSnap(view.snapshot());
          });
          return function () {
            unsub();
            release();
          };
        },
        [view]
      );

      return snap;
    }

    function InlineVoiceButton(props) {
      var view = props && props.view;
      var s = useInlineVoiceView(view);
      var active = Boolean(s && s.active);
      var phase = s ? s.phase : "idle";
      var cls = "dfv-inline-btn" + (active ? (phase === "speaking" ? " speaking" : " active") : "");

      return h(
        "button",
        {
          type: "button",
          className: cls,
          title: active ? "挂断自由语音通话" : "开启自由语音通话（免按键 · 边出字边朗读 · 开口打断）",
          "aria-label": active ? "挂断自由语音通话" : "开启自由语音通话",
          onClick: function () {
            if (view) view.toggle();
          },
        },
        h(WaveIcon, { size: 16 })
      );
    }

    function InlineVoiceDock(props) {
      var view = props && props.view;
      var s = useInlineVoiceView(view);
      if (!s || (!s.active && !s.error)) return null;

      var phaseLabels = {
        idle: "自由语音已待机",
        listening: s.muted ? "麦克风已静音" : "正在聆听，直接开口说话…",
        recognizing: "SenseVoice 正在识别…",
        thinking: "DSH 正在思考…（随时开口可打断）",
        speaking: "正在流式朗读…（随时开口可打断）",
      };

      var sub = s.error
        ? s.error
        : s.phase === "speaking" && s.speakingText
          ? s.speakingText
          : s.transcript
            ? "你说：" + s.transcript
            : "语音与打字共用当前对话上下文";

      var cls =
        "dfv-dock " +
        (s.error ? "error" : s.muted ? "muted" : s.phase);

      var lvl = s.muted ? 0 : Math.min(1, s.level || 0);
      var heights = [0.45, 0.8, 1, 0.72, 0.5].map(function (w) {
        var base = s.phase === "speaking" ? 6 : 4;
        var amp = s.phase === "speaking" ? 11 : 13;
        return Math.round(base + lvl * amp * w) + "px";
      });

      var isQwen = s.ttsEngine === "qwen3-local";
      var voices = isQwen
        ? (s.qwenSpeakers && s.qwenSpeakers.length ? s.qwenSpeakers : FALLBACK_QWEN_SPEAKERS)
        : (s.voices && s.voices.length ? s.voices : FALLBACK_VOICES);
      var selectedVoice = isQwen ? (s.qwenSpeaker || "Serena") : (s.voice || "zh-CN-XiaoxiaoNeural");

      return h(
        "div",
        { className: cls },
        h(
          "div",
          { className: "dfv-dock-left" },
          s.active
            ? h(
                "div",
                { className: "dfv-bars", "aria-hidden": "true" },
                heights.map(function (ht, idx) {
                  return h("span", { key: idx, className: "dfv-bar", style: { height: ht } });
                })
              )
            : null,
          h(
            "div",
            { className: "dfv-dock-text" },
            h("span", { className: "dfv-dock-phase" }, s.error ? "自由语音提示" : phaseLabels[s.phase] || "自由语音"),
            h("span", { className: "dfv-dock-sub", title: sub }, sub)
          )
        ),
        h(
          "div",
          { className: "dfv-dock-actions" },
          s.active
            ? h(
                "select",
                {
                  className: "dfv-dock-select",
                  title: "切换语音引擎",
                  value: s.ttsEngine || "edge",
                  onChange: function (e) {
                    if (view && view.controller) view.controller.changeEngine(e.target.value);
                  },
                },
                h("option", { value: "qwen3-local" }, "5090 真人"),
                h("option", { value: "edge" }, "Edge 免费")
              )
            : null,
          s.active
            ? h(
                "select",
                {
                  className: "dfv-dock-select",
                  title: "切换说话音色",
                  value: selectedVoice,
                  onChange: function (e) {
                    if (view && view.controller) view.controller.changeVoice(e.target.value);
                  },
                },
                voices.map(function (v) {
                  return h("option", { key: v.id, value: v.id }, v.name);
                })
              )
            : null,
          s.active
            ? h(
                "button",
                {
                  type: "button",
                  className: "dfv-dock-btn" + (s.muted ? " warn" : ""),
                  onClick: function () {
                    if (view && view.controller) view.controller.setMuted(!s.muted);
                  },
                },
                s.muted ? "取消静音" : "静音"
              )
            : null,
          s.active && s.phase === "listening" && s.capturing
            ? h(
                "button",
                {
                  type: "button",
                  className: "dfv-dock-btn",
                  onClick: function () {
                    if (view && view.controller) view.controller.finalizeUtterance();
                  },
                },
                "说完了"
              )
            : null,
          s.active && (s.phase === "speaking" || s.phase === "thinking")
            ? h(
                "button",
                {
                  type: "button",
                  className: "dfv-dock-btn warn",
                  onClick: function () {
                    if (view && view.controller) view.controller.interrupt();
                  },
                },
                "打断"
              )
            : null,
          s.active
            ? h(
                "button",
                {
                  type: "button",
                  className: "dfv-dock-btn danger",
                  onClick: function () {
                    if (view) view.stop();
                  },
                },
                "挂断"
              )
            : h(
                "button",
                {
                  type: "button",
                  className: "dfv-dock-btn",
                  onClick: function () {
                    if (view) view.dismissError();
                  },
                },
                "关闭"
              )
        )
      );
    }

    /**
     * 侧边栏独立「自由语音」工作台与音色设置页
     */
    function VoiceWorkbench() {
      var _status = useState(null);
      var status = _status[0];
      var setStatus = _status[1];

      var _inCall = useState(false);
      var inCall = _inCall[0];
      var setInCall = _inCall[1];

      var _phase = useState("idle");
      var phase = _phase[0];
      var setPhase = _phase[1];

      var _muted = useState(false);
      var muted = _muted[0];
      var setMuted = _muted[1];

      var _level = useState(0);
      var level = _level[0];
      var setLevel = _level[1];

      var _notice = useState(null);
      var notice = _notice[0];
      var setNotice = _notice[1];

      var _messages = useState([]);
      var messages = _messages[0];
      var setMessages = _messages[1];

      var _draft = useState("");
      var draft = _draft[0];
      var setDraft = _draft[1];

      var _auditioning = useState(false);
      var auditioning = _auditioning[0];
      var setAuditioning = _auditioning[1];

      var _ttsMode = useState("Qwen3-TTS 真人音色");
      var ttsMode = _ttsMode[0];
      var setTtsMode = _ttsMode[1];

      var _unloading = useState(false);
      var unloading = _unloading[0];
      var setUnloading = _unloading[1];

      var inCallRef = useRef(false);
      var phaseRef = useRef("idle");
      var mutedRef = useRef(false);
      var configRef = useRef({
        ttsEngine: "edge",
        allowOnlineFallback: false,
        localTtsUrl: "http://127.0.0.1:4322",
        qwenSpeaker: "Serena",
        qwenInstruct: "用自然放松、像真人在面对面聊天的温和语气说，语速适中",
        voice: "zh-CN-XiaoxiaoNeural",
        rate: "+0%",
        silenceMs: 1200,
        vadThreshold: 0.022,
        bargeInEnabled: true,
        voicePromptStyle: true,
        workspaceId: "",
        language: "auto",
      });
      var sessionIdRef = useRef(null);
      var turnTokenRef = useRef(0);
      var streamRef = useRef(null);
      var audioCtxRef = useRef(null);
      var processorRef = useRef(null);
      var sourceNodeRef = useRef(null);
      var currentAudioRef = useRef(null);
      var currentBlobUrlRef = useRef(null);
      var chatAbortRef = useRef(null);
      var transcriptEndRef = useRef(null);

      var preRollRef = useRef([]);
      var speechChunksRef = useRef([]);
      var isCapturingSpeechRef = useRef(false);
      var startHitFramesRef = useRef(0);
      var bargeHitFramesRef = useRef(0);
      var lastLoudAtRef = useRef(0);
      var speechStartedAtRef = useRef(0);

      useEffect(function () {
        injectStyles();
      }, []);

      useEffect(function () {
        if (transcriptEndRef.current && typeof transcriptEndRef.current.scrollIntoView === "function") {
          transcriptEndRef.current.scrollIntoView({ behavior: "smooth", block: "end" });
        }
      }, [messages.length]);

      var setCallPhase = useCallback(function (next) {
        phaseRef.current = next;
        setPhase(next);
      }, []);

      var fetchStatus = useCallback(function () {
        return apiFetch("/status")
          .then(function (res) {
            return res.json();
          })
          .then(function (data) {
            if (data && data.config) configRef.current = data.config;
            if (data && data.activeSessionId) sessionIdRef.current = data.activeSessionId;
            setStatus(data);
            return data;
          })
          .catch(function (err) {
            setNotice({ kind: "bad", text: "无法连接同源自由语音接口（/api/dsh-free-voice）：" + (err.message || err) });
            return null;
          });
      }, []);

      useEffect(function () {
        fetchStatus();
      }, [fetchStatus]);

      var updateConfig = useCallback(function (patch) {
        configRef.current = Object.assign({}, configRef.current, patch);
        return apiFetch("/config", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        })
          .then(function (res) {
            return res.json();
          })
          .then(function (data) {
            if (data && data.ok && data.status) {
              configRef.current = data.status.config;
              setStatus(data.status);
            }
          })
          .catch(function () {});
      }, []);

      var stopAudioPlayback = useCallback(function () {
        if (currentAudioRef.current) {
          try {
            currentAudioRef.current.pause();
            currentAudioRef.current.src = "";
          } catch (e) {}
          currentAudioRef.current = null;
        }
        if (currentBlobUrlRef.current) {
          try {
            URL.revokeObjectURL(currentBlobUrlRef.current);
          } catch (e) {}
          currentBlobUrlRef.current = null;
        }
        if (typeof window !== "undefined" && window.speechSynthesis) {
          try {
            window.speechSynthesis.cancel();
          } catch (e) {}
        }
      }, []);

      var resetVadBuffers = useCallback(function () {
        speechChunksRef.current = [];
        isCapturingSpeechRef.current = false;
        startHitFramesRef.current = 0;
        bargeHitFramesRef.current = 0;
        lastLoudAtRef.current = 0;
        speechStartedAtRef.current = 0;
      }, []);

      var interruptCurrentTurn = useCallback(
        function (keepListening, seedFrames) {
          turnTokenRef.current += 1;
          stopAudioPlayback();
          if (chatAbortRef.current) {
            try {
              chatAbortRef.current.abort();
            } catch (e) {}
            chatAbortRef.current = null;
          }
          apiFetch("/cancel", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sessionId: sessionIdRef.current || undefined }),
          }).catch(function () {});

          bargeHitFramesRef.current = 0;
          if (keepListening && inCallRef.current) {
            setCallPhase("listening");
            if (seedFrames && seedFrames.length) {
              isCapturingSpeechRef.current = true;
              speechChunksRef.current = seedFrames.slice();
              speechStartedAtRef.current = Date.now();
              lastLoudAtRef.current = Date.now();
            } else {
              resetVadBuffers();
            }
          } else {
            resetVadBuffers();
            if (!inCallRef.current) setCallPhase("idle");
          }
        },
        [stopAudioPlayback, setCallPhase, resetVadBuffers]
      );

      var appendMessage = useCallback(function (entry) {
        setMessages(function (prev) {
          return prev.concat([entry]);
        });
      }, []);

      var playAudioBlob = useCallback(function (blob, token) {
        return new Promise(function (resolve) {
          if (!blob || token !== turnTokenRef.current) {
            resolve(false);
            return;
          }
          try {
            var url = URL.createObjectURL(blob);
            var audio = new Audio(url);
            currentBlobUrlRef.current = url;
            currentAudioRef.current = audio;

            var done = function (ok) {
              if (currentAudioRef.current === audio) currentAudioRef.current = null;
              if (currentBlobUrlRef.current === url) currentBlobUrlRef.current = null;
              try {
                URL.revokeObjectURL(url);
              } catch (e) {}
              resolve(ok);
            };
            audio.onended = function () {
              done(true);
            };
            audio.onerror = function () {
              done(false);
            };
            var playPromise = audio.play();
            if (playPromise && typeof playPromise.catch === "function") {
              playPromise.catch(function () {
                done(false);
              });
            }
          } catch (e) {
            resolve(false);
          }
        });
      }, []);

      var speakSentences = useCallback(
        async function (sentences, token) {
          if (!sentences || !sentences.length) return;
          setCallPhase("speaking");
          var cfg = configRef.current;
          var nextPromise = fetchTtsBlob(sentences[0], cfg);
          for (var i = 0; i < sentences.length; i++) {
            if (token !== turnTokenRef.current) return;
            var currentBlobPromise = nextPromise;
            nextPromise = i + 1 < sentences.length ? fetchTtsBlob(sentences[i + 1], cfg) : null;

            var fetched = await currentBlobPromise;
            if (token !== turnTokenRef.current) return;
            var blob = fetched && fetched.blob ? fetched.blob : null;
            var engineTag = fetched && fetched.engine ? fetched.engine : "";

            if (blob && blob.size > 0) {
              setTtsMode(
                engineTag === "qwen3-local"
                  ? "本地 5090 · Qwen3-TTS 真人"
                  : engineTag === "edge-fallback"
                    ? "Edge（本地未启动已回退）"
                    : "Edge 免费神经音色"
              );
              var ok = await playAudioBlob(blob, token);
              if (!ok && token === turnTokenRef.current) {
                setTtsMode("浏览器离线朗读（回退）");
                await speakFallbackUtterance(sentences[i], function () {
                  return token === turnTokenRef.current;
                });
              }
            } else {
              setTtsMode("浏览器离线朗读（回退）");
              await speakFallbackUtterance(sentences[i], function () {
                return token === turnTokenRef.current;
              });
            }
          }
        },
        [playAudioBlob, setCallPhase]
      );

      var submitUserText = useCallback(
        async function (text, asrMs) {
          var clean = String(text || "").trim();
          if (!clean) {
            if (inCallRef.current) setCallPhase("listening");
            return;
          }

          turnTokenRef.current += 1;
          var token = turnTokenRef.current;
          stopAudioPlayback();

          appendMessage({
            id: "u-" + Date.now() + "-" + Math.random(),
            role: "user",
            text: clean,
            ts: Date.now(),
            asrMs: asrMs,
          });

          setCallPhase("thinking");
          setNotice(null);

          var abortCtrl = typeof AbortController !== "undefined" ? new AbortController() : null;
          chatAbortRef.current = abortCtrl;

          try {
            var res = await apiFetch("/chat", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                text: clean,
                sessionId: sessionIdRef.current || undefined,
                workspaceId: configRef.current.workspaceId || undefined,
                asrMs: asrMs,
              }),
              signal: abortCtrl ? abortCtrl.signal : undefined,
            });
            var data = await res.json();
            if (token !== turnTokenRef.current) return;
            if (!res.ok || !data.ok) {
              setNotice({ kind: "bad", text: "DSH 回复失败：" + (data.error || "未知错误") });
              setCallPhase(inCallRef.current ? "listening" : "idle");
              return;
            }
            if (data.sessionId) sessionIdRef.current = data.sessionId;
            if (data.status === "cancelled") {
              setCallPhase(inCallRef.current ? "listening" : "idle");
              return;
            }

            appendMessage({
              id: "a-" + Date.now() + "-" + Math.random(),
              role: "assistant",
              text: data.replyText || "",
              ts: Date.now(),
              llmMs: data.llmMs,
            });

            var sentences =
              Array.isArray(data.sentences) && data.sentences.length
                ? data.sentences
                : data.spokenText
                  ? [data.spokenText]
                  : [];

            if (sentences.length > 0) {
              await speakSentences(sentences, token);
            }
          } catch (err) {
            if (token !== turnTokenRef.current) return;
            if (err && err.name === "AbortError") return;
            setNotice({ kind: "bad", text: "请求失败：" + (err.message || err) });
          } finally {
            if (chatAbortRef.current === abortCtrl) chatAbortRef.current = null;
            if (token === turnTokenRef.current) {
              resetVadBuffers();
              setCallPhase(inCallRef.current ? "listening" : "idle");
            }
          }
        },
        [appendMessage, resetVadBuffers, setCallPhase, speakSentences, stopAudioPlayback]
      );

      var finalizeUtterance = useCallback(async () => {
        if (!isCapturingSpeechRef.current) return;
        var chunks = speechChunksRef.current;
        var inputRate = audioCtxRef.current ? audioCtxRef.current.sampleRate : 48000;
        resetVadBuffers();

        if (!chunks.length) {
          if (inCallRef.current) setCallPhase("listening");
          return;
        }

        var merged = mergeFloat32Chunks(chunks);
        if (merged.length / inputRate < MIN_UTTERANCE_SECONDS) {
          if (inCallRef.current) setCallPhase("listening");
          return;
        }

        var wavBlob = encodeWavPcm16(downsampleTo16k(merged, inputRate), TARGET_SAMPLE_RATE);
        setCallPhase("recognizing");
        var myToken = turnTokenRef.current;

        try {
          var res = await apiFetch(
            "/asr?language=" + encodeURIComponent(configRef.current.language || "auto"),
            {
              method: "POST",
              headers: { "Content-Type": "audio/wav" },
              body: wavBlob,
            }
          );
          var data = await res.json();
          if (myToken !== turnTokenRef.current) return;
          if (!res.ok || !data.ok) {
            setNotice({ kind: "warn", text: "语音识别提示：" + (data.error || "请稍后再试") });
            setCallPhase(inCallRef.current ? "listening" : "idle");
            return;
          }
          var recognized = String(data.text || "").trim();
          if (!recognized) {
            setCallPhase(inCallRef.current ? "listening" : "idle");
            return;
          }
          await submitUserText(recognized, data.durationMs);
        } catch (err) {
          if (myToken !== turnTokenRef.current) return;
          setNotice({ kind: "bad", text: "语音识别请求失败：" + (err.message || err) });
          setCallPhase(inCallRef.current ? "listening" : "idle");
        }
      }, [resetVadBuffers, setCallPhase, submitUserText]);

      var teardownAudio = useCallback(function () {
        if (processorRef.current) {
          try {
            processorRef.current.disconnect();
            processorRef.current.onaudioprocess = null;
          } catch (e) {}
          processorRef.current = null;
        }
        if (sourceNodeRef.current) {
          try {
            sourceNodeRef.current.disconnect();
          } catch (e) {}
          sourceNodeRef.current = null;
        }
        if (audioCtxRef.current) {
          try {
            audioCtxRef.current.close();
          } catch (e) {}
          audioCtxRef.current = null;
        }
        if (streamRef.current) {
          try {
            var tracks = streamRef.current.getTracks();
            for (var i = 0; i < tracks.length; i++) tracks[i].stop();
          } catch (e) {}
          streamRef.current = null;
        }
        setLevel(0);
      }, []);

      var endCall = useCallback(
        function () {
          inCallRef.current = false;
          setInCall(false);
          interruptCurrentTurn(false);
          teardownAudio();
          setCallPhase("idle");
        },
        [interruptCurrentTurn, teardownAudio, setCallPhase]
      );

      var startCall = useCallback(async () => {
        setNotice(null);
        var snap = await fetchStatus();
        if (!snap) return;
        if (snap.asrStatus && !snap.asrStatus.ready) {
          setNotice({ kind: "warn", text: snap.asrStatus.detail });
          return;
        }
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          setNotice({ kind: "bad", text: "当前环境不支持麦克风访问（getUserMedia）" });
          return;
        }

        try {
          var stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              channelCount: 1,
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
          streamRef.current = stream;

          var AudioCtx = window.AudioContext || window.webkitAudioContext;
          var audioCtx = new AudioCtx();
          audioCtxRef.current = audioCtx;
          var source = audioCtx.createMediaStreamSource(stream);
          sourceNodeRef.current = source;
          var processor = audioCtx.createScriptProcessor(4096, 1, 1);
          processorRef.current = processor;

          var silentGain = audioCtx.createGain();
          silentGain.gain.value = 0;
          source.connect(processor);
          processor.connect(silentGain);
          silentGain.connect(audioCtx.destination);

          inCallRef.current = true;
          setInCall(true);
          setMuted(false);
          mutedRef.current = false;
          preRollRef.current = [];
          resetVadBuffers();
          setCallPhase("listening");

          processor.onaudioprocess = function (ev) {
            if (!inCallRef.current) return;
            var input = ev.inputBuffer.getChannelData(0);
            var copy = new Float32Array(input.length);
            copy.set(input);

            if (mutedRef.current) {
              setLevel(0);
              return;
            }

            var rms = computeRms(copy);
            setLevel(Math.min(1, rms * 14));

            var cfg = configRef.current;
            var threshold = Number(cfg.vadThreshold) || 0.022;
            var silenceMs = Number(cfg.silenceMs) || 1200;
            var curPhase = phaseRef.current;

            if (curPhase === "speaking" || curPhase === "thinking") {
              if (!cfg.bargeInEnabled) {
                bargeHitFramesRef.current = 0;
                return;
              }
              var bargeThreshold = Math.max(threshold * 1.85, 0.045);
              if (rms >= bargeThreshold) {
                bargeHitFramesRef.current += 1;
                preRollRef.current.push(copy);
                if (preRollRef.current.length > BARGE_IN_FRAMES + 2) preRollRef.current.shift();
                if (bargeHitFramesRef.current >= BARGE_IN_FRAMES) {
                  interruptCurrentTurn(true, preRollRef.current);
                  preRollRef.current = [];
                }
              } else {
                bargeHitFramesRef.current = 0;
              }
              return;
            }

            if (curPhase !== "listening") return;

            var now = Date.now();
            if (!isCapturingSpeechRef.current) {
              preRollRef.current.push(copy);
              if (preRollRef.current.length > PRE_ROLL_MAX_FRAMES) preRollRef.current.shift();
              if (rms >= threshold) {
                startHitFramesRef.current += 1;
                if (startHitFramesRef.current >= SPEECH_START_FRAMES) {
                  isCapturingSpeechRef.current = true;
                  speechChunksRef.current = preRollRef.current.slice();
                  preRollRef.current = [];
                  speechStartedAtRef.current = now;
                  lastLoudAtRef.current = now;
                  startHitFramesRef.current = 0;
                }
              } else {
                startHitFramesRef.current = 0;
              }
            } else {
              speechChunksRef.current.push(copy);
              if (rms >= threshold * 0.72) lastLoudAtRef.current = now;
              if (now - lastLoudAtRef.current >= silenceMs || (now - speechStartedAtRef.current) / 1000 >= MAX_UTTERANCE_SECONDS) {
                finalizeUtterance();
              }
            }
          };
        } catch (err) {
          teardownAudio();
          inCallRef.current = false;
          setInCall(false);
          setCallPhase("idle");
          setNotice({ kind: "bad", text: "无法启动麦克风：" + (err.message || err) });
        }
      }, [fetchStatus, finalizeUtterance, interruptCurrentTurn, resetVadBuffers, setCallPhase, teardownAudio]);

      useEffect(
        function () {
          return function () {
            inCallRef.current = false;
            stopAudioPlayback();
            if (chatAbortRef.current) {
              try {
                chatAbortRef.current.abort();
              } catch (e) {}
            }
            teardownAudio();
          };
        },
        [stopAudioPlayback, teardownAudio]
      );

      var handleToggleMute = useCallback(function () {
        var next = !mutedRef.current;
        mutedRef.current = next;
        setMuted(next);
      }, []);

      var handleNewSession = useCallback(function () {
        interruptCurrentTurn(inCallRef.current);
        sessionIdRef.current = null;
        setMessages([]);
        setNotice({ kind: "ok", text: "已开启全新的语音对话会话" });
        apiFetch("/session/new", { method: "POST" }).catch(function () {});
      }, [interruptCurrentTurn]);

      var handleAudition = useCallback(async () => {
        setAuditioning(true);
        var token = ++turnTokenRef.current;
        stopAudioPlayback();
        try {
          var cfg = configRef.current;
          var fetched = await fetchTtsBlob(
            "你好呀，我是你的自由语音助手，现在可以在普通对话里边出字边朗读，也能随时开口打断我。",
            cfg
          );
          var blob = fetched && fetched.blob ? fetched.blob : null;
          var engineTag = fetched && fetched.engine ? fetched.engine : "";
          if (blob && blob.size > 0) {
            setTtsMode(
              engineTag === "qwen3-local"
                ? "本地 5090 · Qwen3-TTS 真人"
                : engineTag === "edge-fallback"
                  ? "Edge（本地未启动已回退）"
                  : "Edge 免费神经音色"
            );
            var ok = await playAudioBlob(blob, token);
            if (!ok) {
              setTtsMode("浏览器离线朗读（回退）");
              await speakFallbackUtterance("你好，我是你的自由语音助手。", function () {
                return token === turnTokenRef.current;
              });
            }
          } else {
            setTtsMode("浏览器离线朗读（回退）");
            await speakFallbackUtterance("你好，我是你的自由语音助手。", function () {
              return token === turnTokenRef.current;
            });
          }
        } finally {
          setAuditioning(false);
        }
      }, [playAudioBlob, stopAudioPlayback]);

      var handleUnloadLocalTts = useCallback(async () => {
        setUnloading(true);
        try {
          var res = await apiFetch("/local-tts/unload", { method: "POST" });
          var data = await res.json();
          if (data && data.ok) {
            setNotice({ kind: "ok", text: "已释放本地 GPU Qwen3-TTS 显存（下次说话自动重新加载）。" });
          } else {
            setNotice({ kind: "warn", text: (data && data.error) || "释放显存失败" });
          }
          await fetchStatus();
        } catch (err) {
          setNotice({ kind: "bad", text: "释放显存请求失败：" + (err.message || err) });
        } finally {
          setUnloading(false);
        }
      }, [fetchStatus]);

      var handleSendDraft = useCallback(
        function (ev) {
          if (ev && ev.preventDefault) ev.preventDefault();
          var text = draft.trim();
          if (!text) return;
          setDraft("");
          submitUserText(text);
        },
        [draft, submitUserText]
      );

      var meta = CALL_PHASE_META[phase] || CALL_PHASE_META.idle;
      var voices = status && status.voices && status.voices.length ? status.voices : FALLBACK_VOICES;
      var qwenSpeakers =
        status && status.qwenSpeakers && status.qwenSpeakers.length ? status.qwenSpeakers : FALLBACK_QWEN_SPEAKERS;
      var localTtsStatus =
        (status && status.localTtsStatus) || { reachable: false, loaded: false, detail: "检测中..." };
      var workspaces = (status && status.workspaces) || [];
      var cfg = (status && status.config) || configRef.current;
      var isQwen = cfg.ttsEngine === "qwen3-local";
      var asrStatus = (status && status.asrStatus) || { ready: false, mode: "unavailable", detail: "检测中..." };
      var hostReady = (status && status.hostReady) || { sessionController: false, workspaceRegistry: false };
      var orbScale = phase === "listening" ? 1 + level * 0.16 : phase === "speaking" ? 1.08 : 1;

      return h(
        "div",
        { className: "dfv-root" },
        h(
          "div",
          { className: "dfv-shell" },
          h(
            "div",
            { className: "dfv-header" },
            h(
              "div",
              null,
              h(
                "div",
                { className: "dfv-title-row" },
                h("h1", { className: "dfv-title" }, "自由语音"),
                h(
                  "span",
                  { className: "dfv-badge" },
                  h("span", { className: "dfv-dot " + (inCall ? "ok" : "off") }),
                  inCall ? "通话中" : "v0.3.0"
                )
              ),
              h("div", { className: "dfv-sub" }, "本地 RTX 5090 Qwen3-TTS 真人音色 + Edge 免费音色无缝切换 · 闲置自动释放显存")
            ),
            h(
              "div",
              { className: "dfv-badges" },
              h(
                "span",
                { className: "dfv-badge" },
                h("span", { className: "dfv-dot " + (asrStatus.ready ? "ok" : "warn") }),
                asrStatus.ready ? "听写：本地 SenseVoice 就绪" : "听写：待准备"
              ),
              h(
                "span",
                { className: "dfv-badge" },
                h("span", { className: "dfv-dot " + (localTtsStatus.reachable ? "ok" : "warn") }),
                localTtsStatus.reachable
                  ? (localTtsStatus.loaded ? "5090 真人：运行中" : "5090 真人：待命(0显存)")
                  : "5090 真人：未启动"
              ),
              h(
                "span",
                { className: "dfv-badge" },
                h("span", { className: "dfv-dot " + (hostReady.sessionController ? "ok" : "bad") }),
                hostReady.sessionController ? "DSH 会话已连接" : "DSH 会话未就绪"
              )
            )
          ),

          h(
            "div",
            { className: "dfv-banner info" },
            "新版已支持直接在普通对话中使用：打开任意会话，点击输入框右下角的「声波按钮」即可免按键自由通话、边出字边朗读、随时开口打断。本页可用于调音色、试听和独立通话。"
          ),

          notice ? h("div", { className: "dfv-banner " + (notice.kind || "") }, notice.text) : null,
          !asrStatus.ready ? h("div", { className: "dfv-banner warn" }, asrStatus.detail) : null,

          h(
            "div",
            { className: "dfv-grid" },
            h(
              "div",
              { style: { display: "grid", gap: "18px" } },
              h(
                "div",
                { className: "dfv-card dfv-stage" },
                h(
                  "div",
                  { className: "dfv-orb-wrap" },
                  h("div", {
                    className: "dfv-orb-ring",
                    style: {
                      transform: "scale(" + (1 + level * 0.22).toFixed(3) + ")",
                      opacity: inCall ? 0.5 + level * 0.5 : 0.2,
                    },
                  }),
                  h(
                    "div",
                    {
                      className: "dfv-orb " + phase,
                      style: { transform: "scale(" + orbScale.toFixed(3) + ")" },
                    },
                    h(VoiceIcon, { size: 38 })
                  )
                ),
                h("h2", { className: "dfv-phase-label" }, meta.label),
                h("p", { className: "dfv-phase-sub" }, meta.sub),
                h(
                  "div",
                  { className: "dfv-meter" },
                  h("div", {
                    className: "dfv-meter-fill",
                    style: { width: Math.round((inCall && !muted ? level : 0) * 100) + "%" },
                  })
                ),
                h(
                  "div",
                  { className: "dfv-btn-row" },
                  !inCall
                    ? h("button", { className: "dfv-btn hero", onClick: startCall }, "开始自由通话")
                    : h("button", { className: "dfv-btn hero danger", onClick: endCall }, "挂断通话"),
                  inCall
                    ? h(
                        "button",
                        { className: "dfv-btn" + (muted ? " warn" : ""), onClick: handleToggleMute },
                        muted ? "取消静音" : "静音麦克风"
                      )
                    : null,
                  phase === "listening" && isCapturingSpeechRef.current
                    ? h("button", { className: "dfv-btn", onClick: finalizeUtterance }, "说完了")
                    : null,
                  phase === "speaking" || phase === "thinking"
                    ? h(
                        "button",
                        {
                          className: "dfv-btn warn",
                          onClick: function () {
                            interruptCurrentTurn(inCallRef.current);
                          },
                        },
                        "打断 AI"
                      )
                    : null,
                  h("button", { className: "dfv-btn", onClick: handleNewSession }, "新对话")
                )
              ),

              h(
                "div",
                { className: "dfv-card" },
                h(
                  "div",
                  { className: "dfv-sec-title" },
                  h("span", null, "实时对话字幕"),
                  h(
                    "span",
                    { className: "dfv-hint" },
                    sessionIdRef.current ? "会话：" + sessionIdRef.current.slice(0, 10) : "自动创建新会话"
                  )
                ),
                h(
                  "div",
                  { className: "dfv-transcript" },
                  messages.length === 0
                    ? h("div", { className: "dfv-empty" }, "开始自由通话并直接说话，或者在下方输入文字测试语音回答。")
                    : messages.map(function (m) {
                        return h(
                          "div",
                          { key: m.id, className: "dfv-msg " + m.role },
                          h(
                            "div",
                            { className: "dfv-msg-meta" },
                            h("span", null, m.role === "user" ? "你" : "DSH"),
                            h("span", null, formatClock(m.ts)),
                            m.asrMs ? h("span", null, "识别 " + (m.asrMs / 1000).toFixed(2) + "s") : null,
                            m.llmMs ? h("span", null, "回复 " + (m.llmMs / 1000).toFixed(1) + "s") : null
                          ),
                          h("div", null, m.text)
                        );
                      }),
                  h("div", { ref: transcriptEndRef })
                ),
                h(
                  "form",
                  { className: "dfv-compose", onSubmit: handleSendDraft },
                  h("input", {
                    className: "dfv-input",
                    placeholder: "也可以打字发一句测试语音对话…",
                    value: draft,
                    onChange: function (e) {
                      setDraft(e.target.value);
                    },
                  }),
                  h("button", { className: "dfv-btn", type: "submit" }, "发送")
                )
              )
            ),

            h(
              "div",
              { className: "dfv-card" },
              h("div", { className: "dfv-sec-title" }, h("span", null, "音色与通话设置")),

              h(
                "div",
                { className: "dfv-field" },
                h("label", { className: "dfv-label" }, "语音引擎"),
                h(
                  "div",
                  { className: "dfv-row-inline" },
                  h(
                    "select",
                    {
                      className: "dfv-select",
                      value: cfg.ttsEngine || "edge",
                      onChange: function (e) {
                        updateConfig({ ttsEngine: e.target.value });
                      },
                    },
                    h("option", { value: "edge" }, "微软 Edge 免费神经音色（0 显存，推荐）"),
                    h("option", { value: "qwen3-local" }, "本地 5090 · Qwen3-TTS 1.7B 真人音色（需自建后端）")
                  ),
                  localTtsStatus.loaded
                    ? h(
                        "button",
                        { className: "dfv-btn sm warn", disabled: unloading, onClick: handleUnloadLocalTts },
                        unloading ? "释放中" : "释放显存"
                      )
                    : null
                ),
                h("span", { className: "dfv-hint" }, localTtsStatus.detail)
              ),

              isQwen
                ? h(
                    "div",
                    null,
                    h(
                      "div",
                      { className: "dfv-field" },
                      h("label", { className: "dfv-label" }, "Qwen3-TTS 说话人"),
                      h(
                        "div",
                        { className: "dfv-row-inline" },
                        h(
                          "select",
                          {
                            className: "dfv-select",
                            value: cfg.qwenSpeaker || "Serena",
                            onChange: function (e) {
                              updateConfig({ qwenSpeaker: e.target.value });
                            },
                          },
                          qwenSpeakers.map(function (v) {
                            return h("option", { key: v.id, value: v.id }, v.name + " · " + v.style);
                          })
                        ),
                        h(
                          "button",
                          { className: "dfv-btn sm", disabled: auditioning, onClick: handleAudition },
                          auditioning ? "播放中" : "试听"
                        )
                      )
                    ),
                    h(
                      "div",
                      { className: "dfv-field" },
                      h("label", { className: "dfv-label" }, "语气 / 口音提示词"),
                      h("input", {
                        className: "dfv-input",
                        value: cfg.qwenInstruct || "",
                        placeholder: "例如：用自然放松、像真人在面对面聊天的温和语气说",
                        onChange: function (e) {
                          updateConfig({ qwenInstruct: e.target.value });
                        },
                      })
                    )
                  )
                : h(
                    "div",
                    { className: "dfv-field" },
                    h("label", { className: "dfv-label" }, "AI 说话音色（Edge）"),
                    h(
                      "div",
                      { className: "dfv-row-inline" },
                      h(
                        "select",
                        {
                          className: "dfv-select",
                          value: cfg.voice,
                          onChange: function (e) {
                            updateConfig({ voice: e.target.value });
                          },
                        },
                        voices.map(function (v) {
                          return h("option", { key: v.id, value: v.id }, v.name + " · " + v.style);
                        })
                      ),
                      h(
                        "button",
                        { className: "dfv-btn sm", disabled: auditioning, onClick: handleAudition },
                        auditioning ? "播放中" : "试听"
                      )
                    )
                  ),

              h(
                "div",
                { className: "dfv-field" },
                h(
                  "label",
                  { className: "dfv-label" },
                  h("span", null, "语速"),
                  h("span", { className: "dfv-hint" }, cfg.rate)
                ),
                h(
                  "select",
                  {
                    className: "dfv-select",
                    value: cfg.rate,
                    onChange: function (e) {
                      updateConfig({ rate: e.target.value });
                    },
                  },
                  h("option", { value: "-20%" }, "慢速 (-20%)"),
                  h("option", { value: "-10%" }, "稍慢 (-10%)"),
                  h("option", { value: "+0%" }, "自然 (+0%)"),
                  h("option", { value: "+10%" }, "稍快 (+10%)"),
                  h("option", { value: "+20%" }, "偏快 (+20%)"),
                  h("option", { value: "+30%" }, "快速 (+30%)")
                )
              ),

              h(
                "div",
                { className: "dfv-field" },
                h(
                  "label",
                  { className: "dfv-label" },
                  h("span", null, "停顿多久自动发送"),
                  h("span", { className: "dfv-hint" }, (cfg.silenceMs / 1000).toFixed(1) + " 秒")
                ),
                h(
                  "select",
                  {
                    className: "dfv-select",
                    value: String(cfg.silenceMs),
                    onChange: function (e) {
                      updateConfig({ silenceMs: Number(e.target.value) });
                    },
                  },
                  h("option", { value: "800" }, "快节奏（0.8 秒）"),
                  h("option", { value: "1200" }, "自然默认（1.2 秒）"),
                  h("option", { value: "1800" }, "从容思考（1.8 秒）"),
                  h("option", { value: "2500" }, "较长停顿（2.5 秒）")
                )
              ),

              h(
                "div",
                { className: "dfv-field" },
                h("label", { className: "dfv-label" }, "麦克风防误触灵敏度"),
                h(
                  "select",
                  {
                    className: "dfv-select",
                    value: String(cfg.vadThreshold),
                    onChange: function (e) {
                      updateConfig({ vadThreshold: Number(e.target.value) });
                    },
                  },
                  h("option", { value: "0.014" }, "灵敏（安静房间 / 耳机）"),
                  h("option", { value: "0.022" }, "标准（推荐）"),
                  h("option", { value: "0.036" }, "抗噪（外放 / 环境较吵）")
                )
              ),

              h(
                "div",
                { className: "dfv-field" },
                h("label", { className: "dfv-label" }, "对话工作区（独立通话用）"),
                h(
                  "select",
                  {
                    className: "dfv-select",
                    value: cfg.workspaceId || "",
                    onChange: function (e) {
                      updateConfig({ workspaceId: e.target.value });
                    },
                  },
                  h("option", { value: "" }, "自动选择第一个工作区"),
                  workspaces.map(function (w) {
                    return h("option", { key: w.id, value: w.id }, w.title);
                  })
                )
              ),

              h(
                "label",
                { className: "dfv-toggle" },
                h(
                  "span",
                  { className: "dfv-toggle-text" },
                  h("span", { className: "dfv-toggle-title" }, "本地失败时允许回退在线 Edge"),
                  h("span", { className: "dfv-toggle-desc" }, "默认关闭：使用本地 TTS 时绝不把文本静默发往外部云端")
                ),
                h("input", {
                  type: "checkbox",
                  checked: cfg.allowOnlineFallback === true,
                  onChange: function (e) {
                    updateConfig({ allowOnlineFallback: e.target.checked });
                  },
                })
              ),

              h(
                "label",
                { className: "dfv-toggle" },
                h(
                  "span",
                  { className: "dfv-toggle-text" },
                  h("span", { className: "dfv-toggle-title" }, "开口打断（Barge-in）"),
                  h("span", { className: "dfv-toggle-desc" }, "AI 说话时直接开口，自动停播并听你说")
                ),
                h("input", {
                  type: "checkbox",
                  checked: cfg.bargeInEnabled !== false,
                  onChange: function (e) {
                    updateConfig({ bargeInEnabled: e.target.checked });
                  },
                })
              ),

              h(
                "label",
                { className: "dfv-toggle" },
                h(
                  "span",
                  { className: "dfv-toggle-text" },
                  h("span", { className: "dfv-toggle-title" }, "口语简短回复模式"),
                  h("span", { className: "dfv-toggle-desc" }, "提示独立通话控制在 2～5 句内")
                ),
                h("input", {
                  type: "checkbox",
                  checked: cfg.voicePromptStyle !== false,
                  onChange: function (e) {
                    updateConfig({ voicePromptStyle: e.target.checked });
                  },
                })
              ),

              h(
                "div",
                { className: "dfv-hint", style: { marginTop: "6px" } },
                "提示：在普通对话里改动音色、语速、灵敏度和开口打断开关会立即同步生效。外放音箱建议设为「抗噪」或戴耳机。"
              )
            )
          )
        )
      );
    }

    var inject = ["slots"];

    function registerInChatSlots(slots, sessions) {
      var views = new Map();
      var injectView = function (sessionId) {
        var view = views.get(sessionId);
        if (!view) {
          var binding = sessions && typeof sessions.binding === "function" ? sessions.binding(sessionId) : null;
          var scope = sessions && typeof sessions.scope === "function" ? sessions.scope(sessionId) : null;
          var conversation = scope && typeof scope.get === "function" ? scope.get("conversation") : null;
          view = new InlineVoiceView(binding, conversation, function () {
            if (views.get(sessionId) === view) views.delete(sessionId);
          });
          views.set(sessionId, view);
        }
        return { view: view };
      };

      var disposers = [];
      var d1 = slots.inject("conversation.input.right", function () {
        return slots.register(
          {
            name: "conversation.input.right",
            id: "dsh-free-voice-btn",
            order: 22,
            inject: injectView,
          },
          InlineVoiceButton
        );
      });
      if (typeof d1 === "function") disposers.push(d1);

      var d2 = slots.inject("conversation.input.dock", function () {
        return slots.register(
          {
            name: "conversation.input.dock",
            id: "dsh-free-voice-dock",
            order: 12,
            inject: injectView,
          },
          InlineVoiceDock
        );
      });
      if (typeof d2 === "function") disposers.push(d2);

      return function cleanup() {
        for (var i = 0; i < disposers.length; i++) {
          try {
            disposers[i]();
          } catch (e) {}
        }
        views.forEach(function (v) {
          v.dispose();
        });
        views.clear();
      };
    }

    function apply(ctx) {
      var slots = ctx.get("slots");
      if (!slots) return;

      slots.inject("sidebar.panellist", function () {
        return slots.register(
          {
            name: "sidebar.panellist",
            id: "dsh-free-voice",
            order: 28,
            label: "自由语音",
          },
          VoiceIcon
        );
      });

      slots.inject("main", function () {
        return slots.register(
          {
            name: "main",
            key: "dsh-free-voice",
          },
          VoiceWorkbench
        );
      });

      slots.inject("plugins.bundle.config", function () {
        return slots.register(
          {
            name: "plugins.bundle.config",
            key: "dsh-free-voice",
          },
          VoiceWorkbench
        );
      });

      // 动态可选绑定 sessions 服务：热重载干净卸载，不影响低版本宿主激活
      var directSessions = typeof ctx.get === "function" ? ctx.get("sessions") : null;
      if (directSessions) {
        if (typeof ctx.effect === "function") {
          ctx.effect(function () {
            return registerInChatSlots(slots, directSessions);
          }, "dsh-free-voice:in-chat");
        } else {
          registerInChatSlots(slots, directSessions);
        }
      } else if (typeof ctx.inject === "function") {
        ctx.inject(["sessions"], function (subCtx) {
          var s = typeof subCtx.get === "function" ? subCtx.get("sessions") : null;
          if (!s) return;
          if (typeof subCtx.effect === "function") {
            subCtx.effect(function () {
              return registerInChatSlots(slots, s);
            }, "dsh-free-voice:in-chat");
          } else {
            registerInChatSlots(slots, s);
          }
        });
      }
    }

    exports.VoiceIcon = VoiceIcon;
    exports.WaveIcon = WaveIcon;
    exports.VoiceWorkbench = VoiceWorkbench;
    exports.InlineVoiceButton = InlineVoiceButton;
    exports.InlineVoiceDock = InlineVoiceDock;
    exports.InlineVoiceView = InlineVoiceView;
    exports.InlineVoiceController = InlineVoiceController;
    exports.StreamReplyFeed = StreamReplyFeed;
    exports.encodeWavPcm16 = encodeWavPcm16;
    exports.downsampleTo16k = downsampleTo16k;
    exports.inject = inject;
    exports.apply = apply;
    return module.exports;
  },
});
