# DSH 自由语音（`dsh-free-voice`）

免费、零第三方运行时依赖的 DeepSeek Harness 对话内流式语音插件，带来接近 ChatGPT 新版 / Hermes 的自然连续语音通话体验。

## 核心特性（`v0.3.0`）

- **双引擎自由切换（本地 GPU 真人音色 + 0 显存云端免费音色）**：
  - **本地 GPU · Qwen3-TTS 1.7B**（`http://127.0.0.1:4322`）：9 款官方高自然度说话人（`Serena` / `Vivian` / `Uncle_Fu` / `Dylan` / `Eric` 等），支持自然语言语气控制，闲置自动释放显存；未启动时自动无感回退 Edge 音色。
  - **微软 Edge 免费神经音色**：7 款中文音色，0 费用、0 显存，断网再自动回退浏览器 `speechSynthesis`。
- **直接嵌在普通对话里用（不切页面）**：任意会话输入框右下角点击 **声波按钮** 即可展开紧凑通话浮条，语音和打字随时混用。
- **边想边说 + 开口打断（Barge-in）**：订阅 DSH 原生 `assistant/live-chunk`，AI 刚吐出第一句立刻朗读并后台预取下一句，跳过代码块与思考块；说话时直接开口即可打断。
- **本地离线听写（ASR）**：复用 DSH `ctx.speechToText` 或本机已下载的 **SenseVoice INT8**（CPU 运行，0 显存）。

## 安装与更新

- **仓库地址**：`https://github.com/rocklee725/dsh-free-voice`
- **插件源索引**：`https://raw.githubusercontent.com/rocklee725/dsh-free-voice/main/index.json`

## License

MIT
