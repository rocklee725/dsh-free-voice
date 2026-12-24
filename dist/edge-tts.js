/**
 * 零依赖 Microsoft Edge 神经语音合成（TTS）+ 口语清洗与分句
 * - 完整实现 Sec-MS-GEC v2（CS64 + adjusted SHA-256），免 API Key、0 显存、0 费用
 * - 自动处理时钟偏移（403 Date 响应头）与 RFC 6455 分片帧
 */
import * as crypto from 'node:crypto';
import * as tls from 'node:tls';
export const VOICE_PRESETS = [
    {
        id: 'zh-CN-XiaoxiaoNeural',
        name: '晓晓',
        gender: 'female',
        locale: 'zh-CN',
        style: '温暖自然女声（推荐）',
    },
    {
        id: 'zh-CN-YunxiNeural',
        name: '云希',
        gender: 'male',
        locale: 'zh-CN',
        style: '阳光青年男声',
    },
    {
        id: 'zh-CN-XiaoyiNeural',
        name: '晓伊',
        gender: 'female',
        locale: 'zh-CN',
        style: '温柔活泼女声',
    },
    {
        id: 'zh-CN-YunjianNeural',
        name: '云健',
        gender: 'male',
        locale: 'zh-CN',
        style: '沉稳播音男声',
    },
    {
        id: 'zh-CN-YunyangNeural',
        name: '云扬',
        gender: 'male',
        locale: 'zh-CN',
        style: '清晰新闻男声',
    },
    {
        id: 'zh-CN-liaoning-XiaobeiNeural',
        name: '晓北',
        gender: 'female',
        locale: 'zh-CN',
        style: '东北风趣女声',
    },
    {
        id: 'zh-CN-shaanxi-XiaoniNeural',
        name: '晓妮',
        gender: 'female',
        locale: 'zh-CN',
        style: '陕西特色女声',
    },
];
export const ALLOWED_VOICE_IDS = new Set(VOICE_PRESETS.map((v) => v.id));
const TTS_HOST = 'speech.platform.bing.com';
const TTS_PATH_BASE = '/consumer/speech/synthesize/readaloud/edge/v1';
const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const CHROMIUM_FULL_VERSION = '143.0.3650.75';
const CHROMIUM_MAJOR = CHROMIUM_FULL_VERSION.split('.')[0];
const SEC_MS_GEC_VERSION = `2-${CHROMIUM_FULL_VERSION}`;
const WIN_EPOCH = 11644473600;
const SHA256_INITIAL = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];
const SHA256_STATE = [
    0xfd9fbea2, 0x91243ce7, 0xbe499094, 0xcd2e1e0a,
    0x6c006f49, 0x04bd35ab, 0xfeb0a7e4, 0x03effbd2,
];
const SHA256_SCHEDULE = [
    0xeb24bf9e, 0x1558691f, 0xa0c09ee2, 0x0cfa32ba,
    0xa622ee8c, 0xd1dd9491, 0xc0dd25a0, 0xf9e70ab6,
    0xf0c31573, 0x7058ce4e, 0x7188e606, 0x00e5ab33,
    0xd258b060, 0x72766564,
];
const SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
const SHA256_ADJUSTMENT = 0xc9dc06a7;
const SHA256_BLOCK_K = [...SHA256_K.slice(0, 14), SHA256_ADJUSTMENT, ...SHA256_K.slice(15)];
const SHA256_S0_ADJ = 0x059c0b80;
const SHA256_S1_ADJ = 0x000b92c0;
const CS64_COEFFS = [
    [0xe82e91b1, 0xb32700d0],
    [0x44de24c6, 0x88dff51d],
    [0x3beb65bc, 0x29514038],
    [0xc89c5933, 0xb328cbdf],
    [0x8d1ec211, 0xd405b4d5],
    [0x314ef5d5, 0x26e55f3c],
    [0xe92491b1, 0x607801c6],
    [0xf0a5b9d5, 0x82b2c1fb],
    [0x06064cf3, 0xfa51a3da],
    [0xda79fa60, 0x207cc464],
    [0xbed20560, 0x3c3c74f3],
    [0x89f9c9f8, 0xd2d14b61],
    [0x35fa38c6, 0xbb04a2c1],
    [0xcb49e3c6, 0xc5626167],
];
let clockSkewSeconds = 0;
function rotr(v, n) {
    return ((v >>> n) | (v << (32 - n))) >>> 0;
}
function rol16(v) {
    return ((v << 16) | (v >>> 16)) >>> 0;
}
function s0(v) {
    return (rotr(v, 7) ^ rotr(v, 18) ^ (v >>> 3)) >>> 0;
}
function s1(v) {
    return (rotr(v, 17) ^ rotr(v, 19) ^ (v >>> 10)) >>> 0;
}
function mul(a, b) {
    return Math.imul(a, b) >>> 0;
}
function sha256Rounds(state, words, firstRound = 0) {
    let [a, b, c, d, e, f, g, h] = state;
    const K = firstRound === 14 ? SHA256_BLOCK_K : SHA256_K;
    for (let i = firstRound; i < 64; i++) {
        const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
        const ch = ((e & f) ^ (~e & g)) >>> 0;
        const t1 = (h + S1 + ch + K[i] + words[i]) >>> 0;
        const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
        const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
        const t2 = (S0 + maj) >>> 0;
        h = g;
        g = f;
        f = e;
        e = (d + t1) >>> 0;
        d = c;
        c = b;
        b = a;
        a = (t1 + t2) >>> 0;
    }
    return [a, b, c, d, e, f, g, h];
}
function expandSchedule(words, first = 16) {
    for (let i = first; i < 64; i++) {
        words[i] = (s1(words[i - 2]) + words[i - 7] + s0(words[i - 15]) + words[i - 16]) >>> 0;
    }
}
function sha256Init(prefix7) {
    const words = new Array(64).fill(0);
    words[14] = ((prefix7[0] << 16) | (prefix7[1] << 8) | prefix7[2]) >>> 0;
    words[15] = prefix7.readUInt32BE(3);
    for (let i = 16; i < 30; i++) {
        let val = SHA256_SCHEDULE[i - 16];
        if (i - 2 >= 14) {
            val = (val + (i === 16 ? (s1(words[i - 2]) ^ SHA256_S1_ADJ) : s1(words[i - 2]))) >>> 0;
        }
        if (i - 7 >= 14) {
            val = (val + words[i - 7]) >>> 0;
        }
        if (i - 15 >= 14) {
            val = (val + (i === 29 ? (s0(words[i - 15]) ^ SHA256_S0_ADJ) : s0(words[i - 15]))) >>> 0;
        }
        words[i] = val >>> 0;
    }
    words[30] =
        (s1(words[28]) + words[23] + s0(words[15]) + words[14] + SHA256_ADJUSTMENT - SHA256_K[14]) >>>
            0;
    expandSchedule(words, 31);
    const working = sha256Rounds(SHA256_STATE, words, 14);
    return SHA256_INITIAL.map((x, idx) => (x + working[idx]) >>> 0);
}
function sha256Digest(data) {
    const length = 57 + data.length;
    const padZeros = (((55 - length) % 64) + 64) % 64;
    const tail = Buffer.alloc(data.length - 7 + 1 + padZeros + 8);
    data.copy(tail, 0, 7);
    tail[data.length - 7] = 0x80;
    tail.writeBigUInt64BE(BigInt(length) * 8n, tail.length - 8);
    let state = sha256Init(data.subarray(0, 7));
    for (let off = 0; off < tail.length; off += 64) {
        const words = new Array(64).fill(0);
        for (let j = 0; j < 16; j++) {
            words[j] = tail.readUInt32BE(off + j * 4);
        }
        expandSchedule(words, 16);
        const working = sha256Rounds(state, words, 0);
        state = state.map((x, idx) => (x + working[idx]) >>> 0);
    }
    const out = Buffer.alloc(32);
    for (let i = 0; i < 8; i++) {
        out.writeUInt32BE(state[i], i * 4);
    }
    return out;
}
function cs64Digest(data, digest) {
    const keyA = (digest.readUInt32LE(0) | 1) >>> 0;
    const keyB = (digest.readUInt32LE(4) | 1) >>> 0;
    const f0 = mul(keyA, 0x82893933);
    const f1 = mul(keyB, 0x82893933);
    const terms = CS64_COEFFS.map(([c], idx) => mul(c, idx % 2 === 0 ? f0 : f1));
    const offsets = CS64_COEFFS.map(([, o]) => o >>> 0);
    const prefixed = Buffer.concat([Buffer.from([0]), data]);
    const padLen = (4 - (prefixed.length % 4)) % 4;
    const padded = padLen ? Buffer.concat([prefixed, Buffer.alloc(padLen)]) : prefixed;
    const words = [];
    for (let i = 0; i < padded.length; i += 4) {
        words.push(padded.readUInt32LE(i));
    }
    if (words.length % 2 === 1)
        words.push(0);
    for (let i = 0; i < words.length; i++) {
        let term = mul(words[i], i % 2 === 0 ? keyA : keyB);
        let offset = mul(rol16(words[i]), i % 2 === 0 ? 0xef0569fb : 0xc31713db);
        if (i === 0) {
            term = (term + mul(0xf2f90b1a, f0)) >>> 0;
            offset = (offset + 0x0b1a0000) >>> 0;
        }
        terms.push(term >>> 0);
        offsets.push(offset >>> 0);
    }
    let swapAcc = 0;
    let swapLast = 0;
    let state = 0;
    let acc = 0;
    for (let i = 0; i < terms.length; i += 2) {
        const x = terms[i];
        const y = terms[i + 1];
        let t = rol16((offsets[i] + x) >>> 0);
        let q = mul(t, 0x76f50f34);
        swapAcc = (swapAcc + ((mul(rol16(q), 0xc3efea97) + q) >>> 0)) >>> 0;
        t = rol16((offsets[i + 1] + y) >>> 0);
        q = mul(t, 0x1881ce3c);
        swapLast = (mul(rol16(q), 0x35bd1ec9) + q) >>> 0;
        swapAcc = (swapAcc + swapLast) >>> 0;
        state = (mul(state, keyA) + x) >>> 0;
        state = mul(rol16(state), 0xcf98b111);
        state = mul(rol16(state), 0x87085b9f);
        state = mul(rol16(state), 0x12ceb96d);
        state = mul(rol16(state), 0x257e1d83);
        acc = (acc + state) >>> 0;
        t = (mul(state, keyB) + y) >>> 0;
        t = mul(rol16(t), 0xa27416f5);
        t = mul(rol16(t), 0xd38396ff);
        state = mul(rol16(mul(rol16(t), 0x7c932b89)), 0xbfa49f69);
        acc = (acc + state) >>> 0;
    }
    const out = Buffer.alloc(8);
    out.writeUInt32LE((swapLast ^ state) >>> 0, 0);
    out.writeUInt32LE((swapAcc ^ acc) >>> 0, 4);
    return out.toString('hex').toUpperCase();
}
export function generateSecMsGecV2(unixSeconds) {
    const base = unixSeconds !== undefined ? unixSeconds : Date.now() / 1000 + clockSkewSeconds;
    let ticks = Math.floor(base) + WIN_EPOCH;
    ticks -= ticks % 300;
    const ticksStr = (BigInt(ticks) * 10000000n).toString();
    const data = Buffer.from(ticksStr + TRUSTED_CLIENT_TOKEN, 'ascii');
    const sha = sha256Digest(data);
    const cs64 = cs64Digest(data, sha);
    return `${cs64}-${sha.toString('hex').toUpperCase()}`;
}
function escapeXml(raw) {
    return raw
        .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ' ')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}
function encodeWsFrame(opcode, payload) {
    const mask = crypto.randomBytes(4);
    let header;
    if (payload.length < 126) {
        header = Buffer.from([0x80 | (opcode & 0x0f), 0x80 | payload.length]);
    }
    else if (payload.length < 65536) {
        header = Buffer.alloc(4);
        header[0] = 0x80 | (opcode & 0x0f);
        header[1] = 0x80 | 126;
        header.writeUInt16BE(payload.length, 2);
    }
    else {
        header = Buffer.alloc(10);
        header[0] = 0x80 | (opcode & 0x0f);
        header[1] = 0x80 | 127;
        header.writeBigUInt64BE(BigInt(payload.length), 2);
    }
    const masked = Buffer.alloc(payload.length);
    for (let i = 0; i < payload.length; i++) {
        masked[i] = payload[i] ^ mask[i % 4];
    }
    return Buffer.concat([header, mask, masked]);
}
function formatEdgeTimestamp() {
    return new Date().toUTCString().replace('GMT', 'GMT+0000 (Coordinated Universal Time)');
}
function formatSsmlVoiceName(voiceId) {
    // zh-CN-XiaoxiaoNeural -> zh-CN, XiaoxiaoNeural
    // zh-CN-liaoning-XiaobeiNeural -> zh-CN-liaoning, XiaobeiNeural
    const lastDash = voiceId.lastIndexOf('-');
    if (lastDash <= 0)
        return voiceId;
    const locale = voiceId.slice(0, lastDash);
    const shortName = voiceId.slice(lastDash + 1);
    return `Microsoft Server Speech Text to Speech Voice (${locale}, ${shortName})`;
}
class ClockSkewRetryError extends Error {
    constructor(message) {
        super(message);
        this.name = 'ClockSkewRetryError';
    }
}
function synthesizeOnce(opts) {
    return new Promise((resolve, reject) => {
        if (opts.signal?.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
        }
        const connId = crypto.randomUUID().replace(/-/g, '');
        const reqId = crypto.randomUUID().replace(/-/g, '');
        const muid = crypto.randomBytes(16).toString('hex').toUpperCase();
        const wsKey = crypto.randomBytes(16).toString('base64');
        const gec = generateSecMsGecV2();
        const fullPath = `${TTS_PATH_BASE}?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}` +
            `&ConnectionId=${connId}&Sec-MS-GEC=${gec}&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}`;
        const audioChunks = [];
        let settled = false;
        let upgraded = false;
        let rxBuf = Buffer.alloc(0);
        let fragOpcode = 0;
        let fragParts = [];
        let sock;
        const cleanup = () => {
            clearTimeout(timer);
            if (opts.signal)
                opts.signal.removeEventListener('abort', onAbort);
            if (sock && !sock.destroyed)
                sock.destroy();
        };
        const fail = (err) => {
            if (settled)
                return;
            settled = true;
            cleanup();
            reject(err);
        };
        const finish = () => {
            if (settled)
                return;
            settled = true;
            cleanup();
            const audio = Buffer.concat(audioChunks);
            if (audio.length === 0) {
                reject(new Error('Edge TTS 未返回有效音频数据'));
                return;
            }
            resolve(audio);
        };
        const onAbort = () => {
            fail(new DOMException('Aborted', 'AbortError'));
        };
        const timer = setTimeout(() => {
            fail(new Error(`Edge TTS 合成超时（${opts.timeoutMs}ms）`));
        }, opts.timeoutMs);
        if (typeof timer.unref === 'function')
            timer.unref();
        if (opts.signal)
            opts.signal.addEventListener('abort', onAbort, { once: true });
        const handleCompleteMessage = (opcode, payload) => {
            if (opcode === 2) {
                if (payload.length < 2)
                    return;
                const headerLen = payload.readUInt16BE(0);
                if (2 + headerLen > payload.length)
                    return;
                const headerStr = payload.subarray(2, 2 + headerLen).toString('utf8');
                if (headerStr.includes('Path:audio')) {
                    const audioData = payload.subarray(2 + headerLen);
                    if (audioData.length > 0)
                        audioChunks.push(audioData);
                }
            }
            else if (opcode === 1) {
                const textMsg = payload.toString('utf8');
                if (textMsg.includes('Path:turn.end')) {
                    finish();
                }
            }
            else if (opcode === 9) {
                // Ping -> Pong
                if (sock && !sock.destroyed) {
                    sock.write(encodeWsFrame(10, payload));
                }
            }
            else if (opcode === 8) {
                if (audioChunks.length > 0) {
                    finish();
                }
                else {
                    fail(new Error('Edge TTS 连接被服务端关闭'));
                }
            }
        };
        sock = tls.connect({
            host: TTS_HOST,
            port: 443,
            servername: TTS_HOST,
        }, () => {
            const req = [
                `GET ${fullPath} HTTP/1.1`,
                `Host: ${TTS_HOST}`,
                'Upgrade: websocket',
                'Connection: Upgrade',
                `Sec-WebSocket-Key: ${wsKey}`,
                'Sec-WebSocket-Version: 13',
                'Pragma: no-cache',
                'Cache-Control: no-cache',
                'Origin: chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
                `User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROMIUM_MAJOR}.0.0.0 Safari/537.36 Edg/${CHROMIUM_MAJOR}.0.0.0`,
                'Accept-Language: zh-CN,zh;q=0.9,en;q=0.8',
                `Cookie: muid=${muid};`,
                '',
                '',
            ].join('\r\n');
            sock?.write(req);
        });
        sock.on('data', (chunk) => {
            if (settled)
                return;
            rxBuf = Buffer.concat([rxBuf, chunk]);
            if (!upgraded) {
                const headerEnd = rxBuf.indexOf('\r\n\r\n');
                if (headerEnd === -1)
                    return;
                const headerText = rxBuf.subarray(0, headerEnd).toString('utf8');
                const statusLine = headerText.split('\r\n')[0] ?? '';
                if (!statusLine.includes(' 101 ')) {
                    if (statusLine.includes(' 403 ')) {
                        const dateMatch = /^date:\s*(.+)$/im.exec(headerText);
                        if (dateMatch?.[1]) {
                            const serverMs = Date.parse(dateMatch[1].trim());
                            if (Number.isFinite(serverMs)) {
                                clockSkewSeconds = serverMs / 1000 - Date.now() / 1000;
                                fail(new ClockSkewRetryError(`Edge TTS 403，已同步时钟偏移 (${statusLine})`));
                                return;
                            }
                        }
                    }
                    fail(new Error(`Edge TTS 握手失败：${statusLine}`));
                    return;
                }
                upgraded = true;
                rxBuf = rxBuf.subarray(headerEnd + 4);
                const ts = formatEdgeTimestamp();
                const cfgPayload = `X-Timestamp:${ts}\r\n` +
                    `Content-Type:application/json; charset=utf-8\r\n` +
                    `Path:speech.config\r\n\r\n` +
                    `{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r\n`;
                const xmlLang = opts.voice.split('-').slice(0, 2).join('-') || 'zh-CN';
                const ssml = `X-RequestId:${reqId}\r\n` +
                    `Content-Type:application/ssml+xml\r\n` +
                    `X-Timestamp:${ts}Z\r\n` +
                    `Path:ssml\r\n\r\n` +
                    `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${xmlLang}'>` +
                    `<voice name='${formatSsmlVoiceName(opts.voice)}'>` +
                    `<prosody pitch='+0Hz' rate='${opts.rate}' volume='+0%'>${escapeXml(opts.text)}</prosody>` +
                    `</voice></speak>`;
                sock?.write(encodeWsFrame(1, Buffer.from(cfgPayload, 'utf8')));
                sock?.write(encodeWsFrame(1, Buffer.from(ssml, 'utf8')));
            }
            while (!settled && rxBuf.length >= 2) {
                const fin = (rxBuf[0] & 0x80) !== 0;
                const opcode = rxBuf[0] & 0x0f;
                const masked = (rxBuf[1] & 0x80) !== 0;
                let payloadLen = rxBuf[1] & 0x7f;
                let offset = 2;
                if (payloadLen === 126) {
                    if (rxBuf.length < 4)
                        break;
                    payloadLen = rxBuf.readUInt16BE(2);
                    offset = 4;
                }
                else if (payloadLen === 127) {
                    if (rxBuf.length < 10)
                        break;
                    payloadLen = Number(rxBuf.readBigUInt64BE(2));
                    offset = 10;
                }
                const maskBytes = masked ? 4 : 0;
                if (rxBuf.length < offset + maskBytes + payloadLen)
                    break;
                let payload = rxBuf.subarray(offset + maskBytes, offset + maskBytes + payloadLen);
                if (masked) {
                    const maskKey = rxBuf.subarray(offset, offset + 4);
                    const unmasked = Buffer.alloc(payloadLen);
                    for (let i = 0; i < payloadLen; i++) {
                        unmasked[i] = payload[i] ^ maskKey[i % 4];
                    }
                    payload = unmasked;
                }
                rxBuf = rxBuf.subarray(offset + maskBytes + payloadLen);
                // 控制帧（ping/pong/close）不可分片
                if (opcode >= 8) {
                    handleCompleteMessage(opcode, payload);
                    continue;
                }
                if (opcode === 0) {
                    fragParts.push(payload);
                    if (fin) {
                        const full = Buffer.concat(fragParts);
                        const fullOp = fragOpcode;
                        fragParts = [];
                        fragOpcode = 0;
                        handleCompleteMessage(fullOp, full);
                    }
                }
                else if (fin) {
                    handleCompleteMessage(opcode, payload);
                }
                else {
                    fragOpcode = opcode;
                    fragParts = [payload];
                }
            }
        });
        sock.on('error', (err) => {
            if (settled)
                return;
            if (audioChunks.length > 0) {
                finish();
            }
            else {
                fail(err);
            }
        });
        sock.on('end', () => {
            if (settled)
                return;
            if (audioChunks.length > 0) {
                finish();
            }
            else {
                fail(new Error('Edge TTS 连接提前结束'));
            }
        });
    });
}
export async function synthesizeEdgeTts(opts) {
    const cleanText = opts.text.trim();
    if (!cleanText) {
        throw new Error('合成文本不能为空');
    }
    const voice = opts.voice && ALLOWED_VOICE_IDS.has(opts.voice) ? opts.voice : 'zh-CN-XiaoxiaoNeural';
    const rate = opts.rate && /^[+-]?\d{1,3}%$/.test(opts.rate) ? opts.rate : '+0%';
    const timeoutMs = opts.timeoutMs ?? 15000;
    try {
        return await synthesizeOnce({ text: cleanText, voice, rate, timeoutMs, signal: opts.signal });
    }
    catch (err) {
        if (err instanceof ClockSkewRetryError) {
            return await synthesizeOnce({
                text: cleanText,
                voice,
                rate,
                timeoutMs,
                signal: opts.signal,
            });
        }
        throw err;
    }
}
export function cleanForSpeech(markdown) {
    if (!markdown)
        return '';
    let text = markdown;
    // 代码块替换为自然口语提示
    text = text.replace(/```[\s\S]*?```/g, '。相关代码已显示在文字记录中。');
    // 图片 syntax
    text = text.replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1');
    // 链接 [label](url) -> label
    text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
    // 裸链接
    text = text.replace(/https?:\/\/\S+/g, '网页链接');
    // 去掉行内代码反引号但保留文字
    text = text.replace(/`([^`]+)`/g, '$1');
    // 去掉 Markdown 标题、引用、无序列表前缀
    text = text.replace(/^\s{0,3}(?:#{1,6}|>+|[-*+]|\d+\.)\s+/gm, '');
    // 去掉粗体、斜体、删除线标记
    text = text.replace(/(\*\*|__|~~|\*|_)/g, '');
    // 去掉多余表格分隔线
    text = text.replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, '');
    text = text.replace(/\|/g, '，');
    // 压缩空白
    text = text.replace(/[ \t]+/g, ' ');
    text = text.replace(/\n{2,}/g, '\n');
    text = text.replace(/。{2,}/g, '。');
    return text.trim();
}
export function splitSpokenSentences(input, maxChunkChars = 110) {
    const cleaned = input.trim();
    if (!cleaned)
        return [];
    const rawParts = cleaned
        .split(/(?<=[。！？!?；;\n])/)
        .map((s) => s.replace(/\s+/g, ' ').trim())
        .filter((s) => s.length > 0);
    // 合并过短碎片（如“好的。”）以减少频繁网络往返，但首句尽量快速吐出
    const merged = [];
    for (const part of rawParts) {
        if (merged.length > 0 && part.length < 10 && merged[merged.length - 1].length + part.length <= maxChunkChars) {
            merged[merged.length - 1] += part;
        }
        else if (merged.length > 0 && merged[merged.length - 1].length < 8 && merged[merged.length - 1].length + part.length <= maxChunkChars) {
            merged[merged.length - 1] += part;
        }
        else {
            merged.push(part);
        }
    }
    // 超长句按逗号进一步切分
    const result = [];
    for (const sentence of merged) {
        if (sentence.length <= maxChunkChars) {
            result.push(sentence);
            continue;
        }
        const subParts = sentence
            .split(/(?<=[，,、：:])/)
            .map((s) => s.trim())
            .filter(Boolean);
        let current = '';
        for (const sub of subParts) {
            if (!current) {
                current = sub;
            }
            else if (current.length + sub.length <= maxChunkChars) {
                current += sub;
            }
            else {
                result.push(current);
                current = sub;
            }
        }
        if (current) {
            // 如果单段依然超长，硬切避免超时
            for (let i = 0; i < current.length; i += maxChunkChars) {
                result.push(current.slice(i, i + maxChunkChars));
            }
        }
    }
    return result;
}
//# sourceMappingURL=edge-tts.js.map