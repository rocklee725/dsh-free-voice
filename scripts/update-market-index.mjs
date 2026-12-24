/**
 * 生成符合 DeepSeek Harness 官方 format: 1 规范的插件市场索引 index.json
 * 用法：node scripts/update-market-index.mjs <40位完整CommitSHA>
 */

import { execSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = nodePath.dirname(fileURLToPath(import.meta.url));
const repoRoot = nodePath.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(nodePath.join(repoRoot, 'package.json'), 'utf8'));

const rawCommit = (
  process.argv[2] ||
  execSync('git rev-parse HEAD', { cwd: repoRoot, encoding: 'utf8' })
)
  .trim()
  .toLowerCase();

if (!/^[0-9a-f]{40}$/.test(rawCommit)) {
  throw new Error(`无效的 40 位提交 SHA: ${rawCommit}`);
}

const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <rect width="64" height="64" rx="16" fill="#131418"/>
  <rect x="4" y="4" width="56" height="56" rx="13" stroke="rgba(255,255,255,0.12)" stroke-width="1.5"/>
  <rect x="25" y="14" width="14" height="24" rx="7" stroke="#38bdf8" stroke-width="3"/>
  <path d="M18 31a14 14 0 0 0 28 0" stroke="#34d399" stroke-width="3" stroke-linecap="round"/>
  <path d="M32 45v6M25 51h14" stroke="#38bdf8" stroke-width="3" stroke-linecap="round"/>
</svg>`;

const iconDataUrl = `data:image/svg+xml;base64,${Buffer.from(iconSvg, 'utf8').toString('base64')}`;

const indexDoc = {
  format: 1,
  title: {
    en: 'DSH Free Voice Index',
    zh: 'DSH 自由语音插件源',
  },
  description: {
    en: 'Free, zero-VRAM hands-free voice conversation plugin for DeepSeek Harness with local SenseVoice ASR, Edge Neural TTS, and barge-in.',
    zh: '免费、0 显存的 DSH 自由语音通话插件：本地离线 SenseVoice 识别 + 微软 Edge 自然神经音色，支持免按键对话与开口打断。',
  },
  metadata: {
    categories: {
      utilities: {
        title: { en: 'Utilities', zh: '实用工具' },
      },
    },
    labels: {
      'voice-call': {
        title: { en: 'Voice Call', zh: '自由语音' },
      },
    },
  },
  plugins: [
    {
      name: pkg.name,
      title: {
        en: 'Free Voice Call',
        zh: '自由语音',
      },
      description: {
        en: 'Talk to DeepSeek Harness hands-free like ChatGPT Voice Mode: VAD auto-send, barge-in interruption, offline SenseVoice ASR, and natural Edge TTS voices with zero VRAM usage.',
        zh: '像 ChatGPT 语音模式一样免按键直接和 DSH 自由对话：停顿自动发送、开口打断、本地离线 SenseVoice 听写 + 7 款自然中文神经音色，0 费用、0 显存。',
      },
      icon: iconDataUrl,
      author: 'rocklee725',
      homepage: 'https://github.com/rocklee725/dsh-free-voice',
      repository: {
        url: 'https://github.com/rocklee725/dsh-free-voice',
      },
      metadata: {
        category: 'utilities',
        labels: ['voice-call'],
      },
      versions: [
        {
          version: pkg.version,
          publishTimestamp: Math.floor(Date.now() / 1000),
          source: {
            type: 'git',
            url: 'https://github.com/rocklee725/dsh-free-voice',
            commit: rawCommit,
          },
          engines: {
            dsh: pkg.engines?.dsh ?? '>=0.2.1-rc.1',
          },
        },
      ],
    },
  ],
};

const outPath = nodePath.join(repoRoot, 'index.json');
fs.writeFileSync(outPath, `${JSON.stringify(indexDoc, null, 2)}\n`, 'utf8');
console.log(`Updated index.json -> v${pkg.version} @ ${rawCommit}`);
