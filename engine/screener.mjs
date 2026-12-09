#!/usr/bin/env node
// 素材筛选核心引擎：扫描 -> 抽帧 -> 测指标 -> 分组 -> 报告
// 用法: node screener.mjs <素材目录> [--out 输出目录]
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

// 工具自动探测：环境变量 → PATH
function resolveTool(envKey, name) {
  const fromEnv = process.env[envKey];
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  const r = spawnSync(name, ['-version'], { stdio: 'ignore' });
  if (r.status === 0) return name;
  console.error('找不到 ' + name + '，请装到 PATH 或用 ' + envKey + ' 指定完整路径');
  process.exit(1);
}
const FFMPEG = resolveTool('SCREENER_FFMPEG', 'ffmpeg');
const FFPROBE = resolveTool('SCREENER_FFPROBE', 'ffprobe');
const VIDEO_EXT = /\.(mp4|mov|mkv|avi|webm|m4v)$/i;
const IMG_EXT = /\.(jpg|jpeg|png|webp)$/i;

// ---------- 工具 ----------
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: 'buffer', maxBuffer: 1 << 28 });
  return { ok: r.status === 0, out: r.stdout?.toString() || '', err: r.stderr?.toString() || '' };
};
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const mean = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;

// ---------- 1. 扫描 ----------
export function scan(dir) {
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name === '_废弃') continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (VIDEO_EXT.test(e.name) || IMG_EXT.test(e.name)) files.push(p);
    }
  };
  walk(dir);
  return files.map(p => probe(p));
}

export function probe(file) {
  const isVideo = VIDEO_EXT.test(file);
  const r = run(FFPROBE, ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,duration', '-show_entries', 'format=duration',
    '-of', 'csv=p=0', file]);
  const parts = r.out.trim().split(/[,\s]+/).map(Number);
  const w = parts[0] || 0, h = parts[1] || 0, dur1 = parts[2] || 0, dur2 = parts[3] || 0;
  const dur = isVideo ? (dur1 || dur2) : 0;
  const hasAudio = isVideo && run(FFPROBE, ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', file]).out.trim().length > 0;
  return { file, isVideo, w, h, dur, portrait: h > w, hasAudio, size: fs.statSync(file).size };
}

// ---------- 1.5 人声检测 ----------
// 判据：有音轨且平均音量 > -45dB 视为「有人声」。实测茉莉花茶：口播 -17~-41dB，倒茶/环境音 -45~-65dB。
export function detectVoice(file) {
  const codec = run(FFPROBE, ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', file]).out.trim();
  if (!codec) return { hasAudio: false, meanDb: null, voice: false };
  const o = run(FFMPEG, ['-i', file, '-af', 'volumedetect', '-f', 'null', '-']).err;
  const m = /mean_volume:\s*(-?[\d.]+)\s*dB/.exec(o);
  const meanDb = m ? parseFloat(m[1]) : null;
  return { hasAudio: true, meanDb, voice: meanDb !== null && meanDb > -45 };
}


// ---------- 1.6 可选增强：Silero VAD 人声检测 ----------
// 需要：python + onnxruntime + models/silero_vad.onnx。缺任一项自动降级到音量阈值。
const ENGINE_DIR = path.dirname(fileURLToPath(import.meta.url));
const VAD_MODEL = path.join(ENGINE_DIR, 'models', 'silero_vad.onnx');
const VAD_SCRIPT = path.join(ENGINE_DIR, 'vad.py');

function findVadPython() {
  const cands = [process.env.SCREENER_PYTHON, 'python', 'python3', 'py'].filter(Boolean);
  for (const p of cands) {
    try {
      const r = spawnSync(p, ['-c', 'import onnxruntime'], { stdio: 'ignore', timeout: 15000 });
      if (r.status === 0) return p;
    } catch {}
  }
  return null;
}

function detectVoiceBatch(files) {
  const py = findVadPython();
  if (!py || !fs.existsSync(VAD_MODEL) || !fs.existsSync(VAD_SCRIPT) || !files.length) return null;
  const r = spawnSync(py, [VAD_SCRIPT, VAD_MODEL, ...files], {
    encoding: 'utf8', maxBuffer: 1 << 26, env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
  });
  if (r.status !== 0 || !r.stdout) return null;
  const map = new Map();
  for (const line of r.stdout.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    try {
      const j = JSON.parse(t);
      const full = files.find((f) => path.basename(f) === j.file);
      if (full && !j.error) map.set(full, { voice: j.voice, voiceRatio: j.voiceRatio, speechSec: j.speechSec, via: 'vad' });
    } catch {}
  }
  return map.size ? map : null;
}

// ---------- 2. 抽帧（保持原始宽高比，竖屏不拉伸） ----------
export function sample(item, workDir, seconds = 2, fps = 12) {
  const out = path.join(workDir, path.basename(item.file).replace(/\W+/g, '_') + '.raw');
  // 统一缩放到 960x540（竖屏 540x960）：实测 480 会把 1-2 像素的手持微抖平均掉（173417 在 960 下 1.25、480 下 0.47）
  const scale = item.portrait ? '540:960' : '960:540';
  run(FFMPEG, ['-y', '-t', String(seconds), '-i', item.file,
    '-vf', 'fps=' + fps + ',scale=' + scale + ':flags=bilinear,format=gray',
    '-f', 'rawvideo', out]);
  if (!fs.existsSync(out)) return null;
  const buf = fs.readFileSync(out);
  fs.unlinkSync(out);
  const W = item.portrait ? 540 : 960, H = item.portrait ? 960 : 540;
  const N = Math.floor(buf.length / (W * H));
  return N >= 4 ? { buf, W, H, N } : null;
}

// ---------- 3. 测指标 ----------
export function measureShake({ buf, W, H, N }) {
  const rows = Array.from({ length: 24 }, (_, k) => Math.floor(H * 0.05 + k * H * 0.9 / 24));
  const shift = (from, to, y) => {
    const err = (s) => { let e = 0, c = 0; for (let x = 12; x < W - 12; x++) { e += Math.abs(buf[from * W * H + y * W + x] - buf[to * W * H + y * W + x + s]); c++; } return e / c; };
    let best = { s: 0, e: Infinity };
    for (let s = -6; s <= 6; s++) { const e = err(s); if (e < best.e) best = { s, e }; }
    const e0 = best.e, em = err(best.s - 1), ep = err(best.s + 1);
    const den = em - 2 * e0 + ep;
    const sub = den !== 0 ? (em - ep) / (2 * den) : 0;
    return best.s + (Number.isFinite(sub) ? sub : 0);
  };
  const cents = [];
  for (let i = 1; i < N; i++) cents.push(median(rows.map(y => shift(i - 1, i, y))));
  const shake = cents.slice(1).reduce((a, v, i) => a + Math.abs(v - cents[i]), 0) / Math.max(1, cents.length - 1);
  // 运镜指数：位移有多「单向」。抖动正负交替 → 接近 0；推拉摇移 → 接近 1
  const sumShift = cents.reduce((a, v) => a + v, 0);
  const absSum = cents.reduce((a, v) => a + Math.abs(v), 0);
  const bias = absSum > 0.01 ? Math.abs(sumShift) / absSum : 0;
  return { shake, dx: cents, bias, totalShift: sumShift };
}

export function measureBright({ buf, W, H, N }) {
  const br = [];
  for (let i = 0; i < N; i++) { let s = 0; for (let j = 0; j < W * H; j++) s += buf[i * W * H + j]; br.push(s / (W * H)); }
  const jumps = br.slice(1).map((v, i) => Math.abs(v - br[i]));
  return {
    brightRange: Math.max(...br) - Math.min(...br),
    maxJump: Math.max(0, ...jumps),
    darkRate: br.filter(b => b < 20).length / N,
    hotRate: br.filter(b => b > 235).length / N,
    meanBright: mean(br), series: br
  };
}

// 清晰度：拉普拉斯方差 ÷ 图像方差（归一化锐度）
// 只用梯度能量分不清「内容简单」和「真糊」——黑底茶席 gradient 8.68 比 blur3 的 11.11 还低。
// 拉普拉斯对方差归一化后：原图 0.304 / blur3 0.116 / blur8 0.037 / blur20 0.023 / 黑底茶席 0.113。
// 所以只能判「明显糊」（< 0.05），不能判「轻微柔」——那是内容复杂度，不是缺陷。
export function measureSharp({ buf, W, H, N }) {
  const mid = Math.floor(N / 2), off = mid * W * H;
  let lapSum = 0, lapSum2 = 0, cnt = 0, imgSum = 0, imgSum2 = 0;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = off + y * W + x;
      const c = buf[i];
      const lap = 4 * c - buf[i - 1] - buf[i + 1] - buf[i - W] - buf[i + W];
      lapSum += lap; lapSum2 += lap * lap; cnt++;
      imgSum += c; imgSum2 += c * c;
    }
  }
  if (!cnt) return { sharp: 0, lapStd: 0, sharpRatio: 0 };
  const lapMean = lapSum / cnt;
  const lapVar = Math.max(0, lapSum2 / cnt - lapMean * lapMean);
  const imgMean = imgSum / cnt;
  const imgVar = Math.max(0, imgSum2 / cnt - imgMean * imgMean);
  const lapStd = Math.sqrt(lapVar);
  const imgStd = Math.sqrt(imgVar);
  return {
    sharp: lapStd,
    lapStd,
    sharpRatio: lapStd / (imgStd + 1),  // 判据用这个
    centerMean: imgMean / 255,
  };
}

// ---------- 4. 分档 ----------
// 阈值随镜头形态调整：形态决定「多稳才算稳」，但怎么算抖是一样的
export function fingerprint(s) {
  const FS = 16;
  const staticFp = new Float32Array(FS * FS);
  const bw = Math.floor(s.W / FS), bh = Math.floor(s.H / FS);
  const mid = Math.floor(s.N / 2);
  const off = mid * s.W * s.H;
  for (let y = 0; y < FS; y++) {
    for (let x = 0; x < FS; x++) {
      let sum = 0, cnt = 0;
      for (let dy = 0; dy < bh; dy += 2) {
        for (let dx = 0; dx < bw; dx += 2) {
          sum += s.buf[off + (y * bh + dy) * s.W + (x * bw + dx)];
          cnt++;
        }
      }
      staticFp[y * FS + x] = cnt ? sum / cnt : 0;
    }
  }
  // 去均值 + 归一化：只留结构，不留亮度
  let mean = 0;
  for (let i = 0; i < staticFp.length; i++) mean += staticFp[i];
  mean /= staticFp.length;
  let norm = 0;
  for (let i = 0; i < staticFp.length; i++) { const d = staticFp[i] - mean; norm += d * d; }
  norm = Math.sqrt(norm / staticFp.length) || 1;
  for (let i = 0; i < staticFp.length; i++) staticFp[i] = (staticFp[i] - mean) / norm;

  // 运动掩码 8x8：相邻帧差超过阈值的像素落在哪个格子
  const MS = 8;
  const motion = new Float32Array(MS * MS);
  const total = MS * MS;
  for (let f = 1; f < s.N; f++) {
    const p0 = (f - 1) * s.W * s.H, p1 = f * s.W * s.H;
    for (let y = 0; y < s.H; y += 4) {
      for (let x = 0; x < s.W; x += 4) {
        if (Math.abs(s.buf[p1 + y * s.W + x] - s.buf[p0 + y * s.W + x]) > 12) {
          motion[Math.min(MS - 1, Math.floor(y / s.H * MS)) * MS + Math.min(MS - 1, Math.floor(x / s.W * MS))] += 1;
        }
      }
    }
  }
  let mt = 0;
  for (let i = 0; i < motion.length; i++) mt += motion[i];
  mt = mt || 1;
  for (let i = 0; i < motion.length; i++) motion[i] /= mt;

  const out = new Float32Array(staticFp.length + motion.length);
  out.set(staticFp, 0);
  out.set(motion, staticFp.length);
  return out;
}

export function fpDistance(a, b) {
  const FS = 256; // 16x16 静态部分
  // 静态：归一化后的平均绝对差（0~2，典型 0~0.6）
  let d = 0;
  for (let i = 0; i < FS; i++) d += Math.abs(a[i] - b[i]);
  d /= FS;
  // 运动：64 格分布的 L1 距离（0~2，两个动作完全不同时接近 1）
  let m = 0;
  for (let i = FS; i < a.length; i++) m += Math.abs(a[i] - b[i]);
  m /= 2;
  // 两个线索各占一半
  return d * 0.5 + m * 0.5;
}

// 贪心聚类：距离 < threshold 归同组；每组按质量排序，超出 keepPerGroup 的标 dupExcess
export function groupByScene(items, threshold = 0.38, keepPerGroup = 3) {
  const pool = items.filter((i) => i.grade !== 'D' && i._fp);
  const groups = [];
  for (const it of pool) {
    let best = null, bestD = Infinity;
    for (const g of groups) {
      const d = fpDistance(g.rep._fp, it._fp);
      if (d < threshold && d < bestD) { best = g; bestD = d; }
    }
    if (best) best.items.push(it);
    else groups.push({ rep: it, items: [it] });
  }
  const rank = { A: 3, B: 2, C: 1, D: 0 };
  groups.forEach((g, gi) => {
    g.items.sort((a, b) => {
      const dr = (rank[b.grade] || 0) - (rank[a.grade] || 0);
      if (dr) return dr;
      return (a.shake || 0) - (b.shake || 0);
    });
    g.items.forEach((it, i) => {
      it.groupId = gi;
      it.groupSize = g.items.length;
      it.groupRank = i + 1;
      it.dupExcess = i >= keepPerGroup;
    });
  });
  return groups;
}

export const TYPES = {
  generic: { zh: '通用', shakeMid: 0.6, shakeBad: 1.0 },
  talking: { zh: '人像口播', shakeMid: 0.8, shakeBad: 1.3, shakeCheck: false },
  product: { zh: '产品特写', shakeMid: 0.8, shakeBad: 1.3, shakeCheck: false },
  ambient: { zh: '摆拍氛围', shakeMid: 0.5, shakeBad: 0.9 },
  outdoor: { zh: '户外空镜', shakeMid: 0.6, shakeBad: 1.0 },
  factory: { zh: '生产现场', shakeMid: 1.0, shakeBad: 1.6 },
};
export function grade(m, type = 'generic') {
  const T = TYPES[type] || TYPES.generic;
  const shakeMid = T.shakeMid, shakeBad = T.shakeBad;
  // 运镜识别：位移高度单向（bias > 0.7）且累计不小 → 那是推拉摇移/人物走动，不是抖
  const panning = (m.bias || 0) > 0.7 && Math.abs(m.totalShift || 0) > 6;
  // 该类型不查抖动（口播/特写里人物动作天然会让画面动）
  const skipShake = T.shakeCheck === false;
  const why = [];
  if (m.dur > 0 && m.dur < 1) return { grade: 'D', why: ['时长<1秒'] };
  // 清晰度：只判「明显糊」。真实素材最低 0.097，boxblur8 0.037 / boxblur20 0.023
  const fuzzy = typeof m.sharpRatio === 'number' && m.sharpRatio < 0.05;
  if (m.darkRate > 0.25) why.push('黑场' + (m.darkRate * 100).toFixed(0) + '%');
  if (m.hotRate > 0.25) why.push('过曝' + (m.hotRate * 100).toFixed(0) + '%');
  if (m.maxJump >= 25) why.push('曝光跳变' + m.maxJump.toFixed(0));
  if (!skipShake && !panning && m.shake >= shakeBad) why.push('抖动' + m.shake.toFixed(2));
  if (fuzzy) why.push('画面糊' + (m.sharpRatio * 100).toFixed(1));
  if (why.length) return { grade: (!skipShake && !panning && m.shake >= shakeBad) || m.darkRate > 0.25 || m.maxJump >= 25 || fuzzy ? 'D' : 'C', why };
  if (!skipShake && !panning && m.shake >= shakeMid) return { grade: 'C', why: ['轻微抖动' + m.shake.toFixed(2)] };
  if (panning) return { grade: 'A', why: ['有运镜/移动（' + (m.totalShift > 0 ? '右移' : '左移') + Math.abs(m.totalShift).toFixed(0) + 'px）'] };
  if (m.dur > 0 && m.dur < 2) return { grade: 'B', why: ['时长<2秒待人工'] };
  return { grade: 'A', why: [] };
}

// ---------- 5. 主流程 ----------
export async function screen(dir, opts = {}) {
  const type = opts.type || 'generic';
  const work = path.join(opts.workDir || process.env.TEMP || '.', 'screener_' + Date.now());
  fs.mkdirSync(work, { recursive: true });
  const items = scan(dir).filter(i => i.isVideo && i.w > 0);
  const vadMap = detectVoiceBatch(items.map(i => i.file));
  if (vadMap) process.stderr.write('  人声检测(VAD)：' + vadMap.size + '/' + items.length + ' 条\\n');
  const results = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const s = sample(it, work);
    if (!s) { results.push({ ...it, shake: -1, grade: 'X', why: ['抽帧失败'] }); continue; }
    const sh = measureShake(s);
    const shake = sh.shake;
    const v = (vadMap && vadMap.get(it.file)) || detectVoice(it.file);
    const b = measureBright(s);
    const sp = measureSharp(s);
    const m = { ...it, shake, bias: sh.bias, totalShift: sh.totalShift, ...b, ...v, ...sp, _fp: fingerprint(s) };
    const g = grade(m, type);
    results.push({ ...m, grade: g.grade, why: g.why });
    if ((i + 1) % 10 === 0) process.stderr.write('\r  ' + (i + 1) + '/' + items.length);
  }
  fs.rmSync(work, { recursive: true, force: true });
  const groups = groupByScene(results, opts.groupThreshold ?? 0.38, opts.keepPerGroup ?? 3);
  if (!opts.keepFp) for (const r of results) delete r._fp;
  return { dir, count: results.length, items: results, groupCount: groups.filter((g) => g.items.length > 1).length };
}

// ---------- CLI ----------
if (process.argv[1] && process.argv[1].endsWith('screener.mjs')) {
  const dir = process.argv[2];
  if (!dir) { console.error('用法: node screener.mjs <目录> [--type generic|talking|product|ambient|outdoor|factory] [--keep N] [--group 0.38]'); process.exit(1); }
  const ti = process.argv.indexOf('--type');
  const type = ti > 0 ? (process.argv[ti + 1] || 'generic') : 'generic';
  const ki = process.argv.indexOf('--keep');
  const keepPerGroup = ki > 0 ? Math.max(1, parseInt(process.argv[ki + 1], 10) || 3) : 3;
  const gi = process.argv.indexOf('--group');
  const groupThreshold = gi > 0 ? (parseFloat(process.argv[gi + 1]) || 0.38) : 0.38;
  const t0 = Date.now();
  const r = await screen(dir, { type, keepPerGroup, groupThreshold });
  r.type = type;
  const counts = {};
  r.items.forEach(i => counts[i.grade] = (counts[i.grade] || 0) + 1);
  const outJson = path.join(process.cwd(), 'screener-result.json');
  fs.writeFileSync(outJson, JSON.stringify(r, null, 1), 'utf8');
  console.log('\n扫描 ' + r.count + ' 个视频，耗时 ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
  console.log('分档:', JSON.stringify(counts));
  const dupOver = r.items.filter(i => i.dupExcess).length;
  const grouped = r.items.filter(i => (i.groupSize || 1) > 1).length;
  console.log('同画面: ' + grouped + ' 条进了组，超出保留数(' + keepPerGroup + ')的 ' + dupOver + ' 条');
  console.log('\n抖动最高 10:');
  r.items.filter(i => i.shake >= 0).sort((a, b) => b.shake - a.shake).slice(0, 10)
    .forEach(i => console.log('  ' + i.shake.toFixed(2).padStart(5) + '  ' + i.grade + '  ' + path.basename(i.file)));
  console.log('\n结果已写入 ' + outJson);
}
