# DSH 自由语音（`dsh-free-voice`）

免费、**0 显存**、零第三方运行时依赖的 DeepSeek Harness 自由语音通话插件，带来接近 ChatGPT 新版 / Hermes 语音模式的 **普通对话内直接流式通话** 体验。

## 核心特性（`v0.2.0`）

- **直接嵌在普通对话里用（不切页面）**：任意会话输入框右下角新增 **声波按钮**，点一下就在输入框上方浮出紧凑通话条；聊天记录、代码、工具结果全在眼前，**语音和打字随时混用**。
- **边想边说，流式逐句朗读**：订阅 DSH 原生 `assistant/live-chunk` 流式输出，AI 刚写出第一句话立刻开口朗读，后台同步预取下一句音频，大幅降低等待感（自动跳过代码块与 Markdown 符号，绝不朗读思考过程）。
- **真正开口打断（Barge-in）**：AI 正在思考或朗读时，直接开口说话就会立刻停播、取消当前回答并重新聆听，不丢已有上下文。
- **0 费用、0 显存**：
  - **语音识别（ASR）**：优先复用 DSH 宿主 `ctx.speechToText`；未开启时自动复用本机已下载的 **SenseVoice INT8** 离线模型（CPU 运行，不占显卡显存）。
  - **语音合成（TTS）**：零依赖直连 Microsoft Edge 免费自然神经音色（7 款中文音色，内置 `Sec-MS-GEC v2` 与时钟偏移自动校正）；断网自动回退浏览器 `speechSynthesis`。
- **保留独立通话与设置页**：左侧栏 **「自由语音」** 仍可用于音色试听、参数微调或独立语音通话。

## 安装与更新

- **仓库地址**：`https://github.com/rocklee725/dsh-free-voice`
- **插件源索引**：`https://raw.githubusercontent.com/rocklee725/dsh-free-voice/main/index.json`

1. 打开 DeepSeek Harness → **「插件 → 添加插件」**，填入上面仓库地址（或将插件源索引加入发现源后安装/更新）。
2. 打开任意对话（包括「新会话」），点击输入框右下角的 **声波按钮** 即可直接开口聊。

> 提示：如果提示“未检测到本地 SenseVoice 模型”，在 DSH「插件 → 实验性插件」中开启一次内置 **「语音输入」** 并下载免费离线模型即可。

## 本地开发与测试

```bash
npm install
npm run typecheck
npm run build
npm test
```

本地控制服务仅绑定 `127.0.0.1:4321`（仅本机可访问）。

## License

MIT
