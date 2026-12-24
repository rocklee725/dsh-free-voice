# DSH 自由语音（`dsh-free-voice`）

免费、**0 显存**、零第三方运行时依赖的 DeepSeek Harness 自由语音通话插件，让你像使用 ChatGPT / Hermes 语音模式一样免按键直接和 DSH 聊天。

## 核心特性

- **免按键自由连续对话（VAD）**：开口即听，停顿（默认 1.2 秒）自动识别并发送给 DSH；前置缓冲避免吞字。
- **真正支持开口打断（Barge-in）**：AI 正在思考或朗读时，直接开口说话就会立即停止播放、取消上一轮任务并切换回聆听。
- **0 费用、0 显存**：
  - **语音识别（ASR）**：优先复用 DSH 宿主 `ctx.speechToText`；未开启时自动复用本机已下载的 **SenseVoice INT8** 离线模型（CPU 运行，不占显卡显存）。
  - **语音合成（TTS）**：零依赖直连 Microsoft Edge 免费自然神经音色（7 款中文音色，内置 `Sec-MS-GEC v2` 与时钟偏移自动校正）；逐句流水线预取播放，断网自动回退浏览器 `speechSynthesis`。
- **深度集成 DSH 会话**：真实调用 `ctx.sessionController` 与 `ctx.workspaceRegistry`，严格过滤 `reasoning` 思考块，并内置口语简短回复模式。

## 安装方式

- **仓库地址**：`https://github.com/rocklee725/dsh-free-voice`
- **插件源索引**：`https://raw.githubusercontent.com/rocklee725/dsh-free-voice/main/index.json`

1. 打开 DeepSeek Harness → **「插件 → 添加插件」**，填入上面仓库地址（或将插件源索引加入发现源后一键安装）。
2. 安装并启用后，点击左侧栏 **「自由语音」**，点 **「开始自由通话」** 即可直接说话。

> 提示：如果面板提示“未检测到本地 SenseVoice 模型”，在 DSH「插件 → 实验性插件」中开启一次内置 **「语音输入」** 并下载免费离线模型即可。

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
