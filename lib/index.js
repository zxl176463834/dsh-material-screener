'use strict'
/**
 * dsh-material-screener — 素材筛选（宿主半边）
 *
 * 只做两件事：技术缺陷筛查 + 同画面分组候选。
 * 不判断构图、动作完整性、内容价值 —— 那三样留给人。
 *
 * 界面在 设置 → 素材筛选（client.js）。
 * 引擎在 engine/screener.mjs，用子进程跑，宿主只负责调度和缩略图。
 */
import { spawn, spawnSync } from 'node:child_process'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const ENGINE = path.join(__dirname, '..', 'engine', 'screener.mjs')
function resolveTool(envKey, name) {
  const fromEnv = process.env[envKey]
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv
  const r = spawnSync(name, ['-version'], { stdio: 'ignore' })
  return r.status === 0 ? name : name
}
const FFMPEG = resolveTool('SCREENER_FFMPEG', 'ffmpeg')
const HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const STORE = path.join(HOME, 'material-screener')
const THUMBS = path.join(STORE, 'thumbs')
const RESULT = path.join(STORE, 'screener-result.json')

// 单例状态：同一时刻只跑一个扫描
const state = {
  running: false, dir: '', total: 0, done: 0, phase: 'idle',
  items: [], error: '', startedAt: 0, finishedAt: 0, archived: [],
  type: 'generic', note: '',
}

const ensure = () => { fs.mkdirSync(THUMBS, { recursive: true }) }
const thumbName = (file) => path.basename(file).replace(/[^\w.\-]/g, '_') + '.jpg'

function makeThumb(file) {
  return new Promise((resolve) => {
    try { ensure() } catch { return resolve('') }
    const name = thumbName(file)
    const out = path.join(THUMBS, name)
    if (fs.existsSync(out)) return resolve(name)
    const p = spawn(FFMPEG, [
      '-y', '-ss', '0.8', '-i', file, '-frames:v', '1',
      '-vf', 'scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2:color=black',
      out,
    ], { stdio: 'ignore' })
    p.on('exit', () => resolve(fs.existsSync(out) ? name : ''))
    p.on('error', () => resolve(''))
  })
}

async function runScan(dir, type, note) {
  state.running = true
  state.dir = dir
  state.type = type || 'generic'
  state.note = note || ''
  state.items = []
  state.done = 0
  state.total = 0
  state.phase = 'scanning'
  state.error = ''
  state.startedAt = Date.now()
  state.finishedAt = 0
  state.archived = []

  try { ensure() } catch {}
  try { fs.rmSync(RESULT, { force: true }) } catch {}

  return new Promise((resolve) => {
    const cfg0 = loadConfig()
    const p = spawn(process.execPath, [ENGINE, dir, '--type', state.type,
      '--keep', String(cfg0.keepPerGroup ?? 3),
      '--group', String(cfg0.groupThreshold ?? 0.38)], { cwd: STORE, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    p.stdout.on('data', (d) => { stdout += d.toString() })
    p.stderr.on('data', (d) => {
      const m = /(\d+)\/(\d+)/.exec(d.toString())
      if (m) { state.done = Number(m[1]); state.total = Number(m[2]) }
    })
    p.on('error', (e) => {
      state.running = false; state.phase = 'error'; state.error = '引擎启动失败：' + e.message
      state.finishedAt = Date.now(); resolve(state)
    })
    p.on('close', async (code) => {
      try {
        if (code !== 0) throw new Error('引擎退出码 ' + code + '：' + stdout.slice(-300))
        const raw = JSON.parse(fs.readFileSync(RESULT, 'utf8'))
        state.phase = 'thumbnails'
        const items = []
        for (const it of raw.items) {
          const thumb = await makeThumb(it.file)
          items.push({ ...it, thumb })
        }
        state.items = items.sort((a, b) => (a.shake < 0 ? 9 : a.shake) - (b.shake < 0 ? 9 : b.shake))
        state.total = items.length
        state.done = items.length
        state.phase = 'done'
        state.running = false
        state.finishedAt = Date.now()
        resolve(state)
      } catch (e) {
        state.running = false; state.phase = 'error'
        state.error = String(e && e.message ? e.message : e)
        state.finishedAt = Date.now()
        resolve(state)
      }
    })
  })
}

// ---------- 分类整理 ----------
const CONFIG = path.join(STORE, 'config.json')
const DEFAULT_CONFIG = { root: '', byDate: true, keepPerGroup: 3, groupThreshold: 0.38 }

function loadConfig() {
  try { return { ...DEFAULT_CONFIG, ...JSON.parse(fs.readFileSync(CONFIG, 'utf8')) } }
  catch { return { ...DEFAULT_CONFIG } }
}
function saveConfig(patch) {
  const next = { ...loadConfig(), ...patch }
  try { fs.mkdirSync(STORE, { recursive: true }); fs.writeFileSync(CONFIG, JSON.stringify(next, null, 2), 'utf8') } catch {}
  return next
}

// 分类规则：没有人声的素材就当普通产品展示处理
function categoryOf(item) {
  if (item.grade === 'D') return '_建议删'
  if (item.dupExcess) return '_重复'
  if (item.voice) return '02-人物口播'
  return '01-产品展示'
}

function organize(items, cfg) {
  const root = String(cfg.root || '').trim()
  if (!root) throw new Error('还没设置整理根目录')
  const day = new Date().toISOString().slice(0, 10)
  const baseDir = cfg.byDate ? path.join(root, day) : root
  const moved = []
  const batches = new Map()
  for (const it of items) {
    if (!fs.existsSync(it.file)) continue
    const cat = categoryOf(it)
    const dir = path.join(baseDir, cat)
    try {
      fs.mkdirSync(dir, { recursive: true })
      let target = path.join(dir, path.basename(it.file))
      let n = 1
      while (fs.existsSync(target)) {
        const ext = path.extname(target)
        target = path.join(dir, path.basename(target, ext).replace(/_\d+$/, '') + '_' + (n++) + ext)
      }
      fs.renameSync(it.file, target)
      moved.push({ file: it.file, to: target, cat, grade: it.grade, shake: it.shake })
      if (!batches.has(cat)) batches.set(cat, [])
      batches.get(cat).push(it)
    } catch (e) {
      moved.push({ file: it.file, ok: false, cat, why: String(e && e.message ? e.message : e) })
    }
  }
  try {
    const lines = ['# 素材分类整理 ' + new Date().toISOString().slice(0, 19).replace('T', ' '), '', '规则：有人声→人物口播，无人声→产品展示，D 级→_建议删（不删除，人工决定）', '']
    for (const [cat, list] of batches) {
      lines.push('## ' + cat + '（' + list.length + ' 条）')
      for (const it of list) lines.push('- ' + path.basename(it.file) + '  抖动 ' + (it.shake >= 0 ? it.shake.toFixed(2) : '—') + '  档 ' + it.grade + (it.voice ? '  人声 ' + (it.meanDb !== null ? it.meanDb.toFixed(0) + 'dB' : '') : ''))
      lines.push('')
    }
    fs.writeFileSync(path.join(baseDir, '_清单.txt'), lines.join('\n'), 'utf8')
  } catch {}
  return moved
}

// 归档：移到 <原目录>/_废弃/<日期>-<原因>/，写清单，绝不删除
function archive(moves, reason) {
  const day = new Date().toISOString().slice(0, 10)
  const done = []
  const groups = new Map()
  for (const file of moves) {
    if (!fs.existsSync(file)) { done.push({ file, ok: false, why: '文件不存在' }); continue }
    const dir = path.dirname(file)
    const root = dir.includes('_废弃') ? path.dirname(dir) : dir
    const destDir = path.join(root, '_废弃', day + '-' + (reason || '素材筛选'))
    try {
      fs.mkdirSync(destDir, { recursive: true })
      fs.renameSync(file, path.join(destDir, path.basename(file)))
      done.push({ file, ok: true, dest: destDir })
      if (!groups.has(destDir)) groups.set(destDir, [])
      groups.get(destDir).push(file)
    } catch (e) {
      done.push({ file, ok: false, why: String(e && e.message ? e.message : e) })
    }
  }
  for (const [destDir, files] of groups) {
    try {
      const lines = ['# 素材筛选归档 ' + new Date().toISOString().slice(0, 19).replace('T', ' '), '', '原因：' + (reason || '素材筛选'), '']
      for (const f of files) lines.push('- ' + path.basename(f))
      fs.appendFileSync(path.join(destDir, '_清单.txt'), lines.join('\n') + '\n', 'utf8')
    } catch {}
  }
  state.archived = done
  return done
}

function apply(ctx) {
  ctx.inject?.(['webServer'], (c) => {
    const ws = c.webServer ?? c.get?.('webServer')
    if (!ws || typeof ws.register !== 'function') return

    const sendJson = (res, code, obj) => {
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify(obj))
    }
    const readBody = (req) => new Promise((resolve) => {
      const chunks = []
      req.on('data', (b) => chunks.push(b))
      req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')) } catch { resolve({}) } })
      req.on('error', () => resolve({}))
    })

    ws.register({
      kind: 'exact',
      path: '/dsh-material-screener/state',
      handler: async (_req, res) => sendJson(res, 200, { ok: true, state }),
    })

    ws.register({
      kind: 'exact',
      path: '/dsh-material-screener/scan',
      handler: async (req, res) => {
        if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method' })
        const body = await readBody(req)
        const dir = String(body.dir || '').trim()
        if (!dir) return sendJson(res, 400, { ok: false, error: '缺少目录' })
        if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return sendJson(res, 400, { ok: false, error: '目录不存在：' + dir })
        if (state.running) return sendJson(res, 409, { ok: false, error: '已有扫描在跑' })
        runScan(dir, String(body.type || 'generic'), String(body.note || '')).catch(() => {})
        return sendJson(res, 200, { ok: true, started: true })
      },
    })

    ws.register({
      kind: 'exact',
      path: '/dsh-material-screener/config',
      handler: async (req, res) => {
        if (req.method === 'GET') return sendJson(res, 200, { ok: true, config: loadConfig() })
        if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method' })
        const body = await readBody(req)
        return sendJson(res, 200, { ok: true, config: saveConfig(body) })
      },
    })

    ws.register({
      kind: 'exact',
      path: '/dsh-material-screener/organize',
      handler: async (req, res) => {
        if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method' })
        const body = await readBody(req)
        const files = new Set(Array.isArray(body.files) ? body.files.map(String) : [])
        const picked = state.items.filter((it) => files.size === 0 || files.has(it.file))
        if (!picked.length) return sendJson(res, 400, { ok: false, error: '没有可整理的素材' })
        try {
          const moved = organize(picked, loadConfig())
          state.items = state.items.filter((it) => !moved.some((m) => m.file === it.file && m.to))
          return sendJson(res, 200, { ok: true, moved })
        } catch (e) {
          return sendJson(res, 500, { ok: false, error: String(e && e.message ? e.message : e) })
        }
      },
    })

    ws.register({
      kind: 'exact',
      path: '/dsh-material-screener/archive',
      handler: async (req, res) => {
        if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method' })
        const body = await readBody(req)
        const files = Array.isArray(body.files) ? body.files.map(String) : []
        if (!files.length) return sendJson(res, 400, { ok: false, error: '没选文件' })
        try { return sendJson(res, 200, { ok: true, done: archive(files, String(body.reason || '素材筛选')) }) }
        catch (e) { return sendJson(res, 500, { ok: false, error: String(e && e.message ? e.message : e) }) }
      },
    })

    ws.register({
      kind: 'exact',
      path: '/dsh-material-screener/thumb',
      handler: async (req, res) => {
        let name = ''
        try { name = new URL(String(req.url || '/'), 'http://127.0.0.1').searchParams.get('f') || '' } catch {}
        const file = path.join(THUMBS, path.basename(decodeURIComponent(name)))
        if (!file.startsWith(THUMBS) || !fs.existsSync(file)) { res.writeHead(404); return res.end('not found') }
        res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'max-age=3600' })
        fs.createReadStream(file).pipe(res)
      },
    })
  })
}

export const name = 'material-screener'
export const inject = ['webServer']
export { apply }
