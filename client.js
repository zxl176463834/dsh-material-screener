/**
 * dsh-material-screener — 设置页「素材筛选」板块（客户端半边）
 *
 * 数据从 /dsh-material-screener/state 轮询（1.5 秒）；扫描和工作区交互都走 HTTP。
 * 一件事：把一批素材里技术上有毛病的挑出来，剩下的人眼看。
 */
window.__ModuleLoader__.load({
  id: 'dsh-material-screener',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement
    const VERSION = '1.1.0'

    const CSS = [
      '.msr-wrap{display:flex;flex-direction:column;gap:16px;padding:2px 0 12px;font-size:13px;color:var(--dsw-alias-label-primary);max-width:980px}',
      '.msr-head{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}',
      '.msr-title{font-size:20px;font-weight:600;line-height:1.2}',
      '.msr-sub{font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.msr-card{padding:14px;border-radius:10px;background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.08);display:flex;flex-direction:column;gap:10px}',
      '.msr-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
      '.msr-input{flex:1;min-width:260px;padding:7px 10px;border-radius:7px;border:1px solid rgba(255,255,255,.16);background:rgba(0,0,0,.22);color:inherit;font:inherit;font-size:12.5px}',
      '.msr-select{padding:7px 10px;border-radius:7px;border:1px solid rgba(255,255,255,.16);background:rgba(0,0,0,.22);color:inherit;font:inherit;font-size:12.5px;min-width:140px}',
      '.msr-btn{padding:7px 14px;border-radius:7px;border:1px solid rgba(99,215,208,.45);background:rgba(99,215,208,.14);color:#63d7d0;font:inherit;font-size:12.5px;cursor:pointer;white-space:nowrap}',
      '.msr-btn:hover:not(:disabled){background:rgba(99,215,208,.24)}',
      '.msr-btn.ghost{border-color:rgba(255,255,255,.18);background:rgba(255,255,255,.05);color:inherit}',
      '.msr-btn.warn{border-color:rgba(240,140,140,.45);background:rgba(240,140,140,.13);color:#f0a0a0}',
      '.msr-btn:disabled{opacity:.45;cursor:default}',
      '.msr-bar{height:6px;border-radius:3px;background:rgba(255,255,255,.09);overflow:hidden}',
      '.msr-bar>i{display:block;height:100%;background:linear-gradient(90deg,#4bb8b0,#63d7d0);transition:width .3s}',
      '.msr-stat{display:flex;gap:16px;font-size:12px;color:var(--dsw-alias-label-secondary);flex-wrap:wrap}',
      '.msr-stat b{color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}',
      '.msr-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px}',
      '.msr-item{border-radius:9px;overflow:hidden;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.08);cursor:pointer;transition:border-color .12s}',
      '.msr-item.sel{border-color:#63d7d0;box-shadow:0 0 0 1px rgba(99,215,208,.35)}',
      '.msr-item.d{border-color:rgba(200,90,90,.4)}',
      '.msr-item img{width:100%;display:block;background:#000;aspect-ratio:16/9;object-fit:cover}',
      '.msr-meta{padding:8px 10px;display:flex;flex-direction:column;gap:4px}',
      '.msr-name{font-size:11px;color:var(--dsw-alias-label-secondary);word-break:break-all;line-height:1.3}',
      '.msr-val{display:flex;align-items:baseline;gap:6px;font-size:11.5px}',
      '.msr-val b{font-size:15px;font-variant-numeric:tabular-nums}',
      '.msr-tag{font-size:10.5px;padding:1px 6px;border-radius:4px;background:rgba(255,255,255,.09)}',
      '.msr-tag.a{background:rgba(120,220,150,.16);color:#8fe0a8}',
      '.msr-tag.c{background:rgba(230,200,120,.16);color:#e8cf8f}',
      '.msr-tag.d{background:rgba(230,120,120,.16);color:#f0a0a0}',
      '.msr-why{font-size:10.5px;color:var(--dsw-alias-label-secondary);line-height:1.35}',
      '.msr-empty{font-size:12px;color:var(--dsw-alias-label-secondary);font-style:italic;padding:8px 0}',
      '.msr-err{font-size:12px;color:#f0a0a0;padding:8px 10px;border-radius:7px;background:rgba(240,120,120,.1);border:1px solid rgba(240,120,120,.25)}',
      '.msr-check{width:14px;height:14px;accent-color:#63d7d0}',
      '.msr-note{font-size:11.5px;color:var(--dsw-alias-label-secondary);line-height:1.5}',
      '.msr-check-row{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-secondary);white-space:nowrap}',
      '.msr-num{width:62px;min-width:62px;flex:0 0 62px;text-align:center;padding:5px 6px}',
    ].join('')

    const GRADE_NAME = { A: '可用', B: '待看', C: '轻微', D: '建议删', X: '失败' }
    const TYPE_ZH = { generic: '通用', talking: '人像口播', product: '产品特写', ambient: '摆拍氛围', outdoor: '户外空镜', factory: '生产现场' }
    const fmtSec = (s) => s >= 60 ? Math.floor(s / 60) + ' 分 ' + Math.round(s % 60) + ' 秒' : Math.round(s) + ' 秒'

    function Panel() {
      const [st, setSt] = React.useState(null)
      const [dir, setDir] = React.useState('')
      const [note, setNote] = React.useState('')
      const [type, setType] = React.useState('generic')
      const [cfg, setCfg] = React.useState({ root: '', byDate: true })
      const [sel, setSel] = React.useState({})
      const [msg, setMsg] = React.useState('')
      const [busy, setBusy] = React.useState(false)

      React.useEffect(() => {
        let alive = true
        fetch('/dsh-material-screener/config', { cache: 'no-store' })
          .then(r => r.json()).then(j => { if (alive && j.ok) setCfg(j.config) }).catch(() => {})
        const tick = async () => {
          try {
            const r = await fetch('/dsh-material-screener/state', { cache: 'no-store' })
            const j = await r.json()
            if (alive && j.ok) setSt(j.state)
          } catch (e) { /* 忽略瞬断 */ }
        }
        tick()
        const t = setInterval(tick, 1500)
        return () => { alive = false; clearInterval(t) }
      }, [])

      const items = (st && st.items) || []
      const running = !!(st && st.running)
      const selCount = Object.keys(sel).filter(k => sel[k]).length

      const start = async () => {
        if (!dir.trim() || busy) return
        setBusy(true); setMsg('')
        try {
          const r = await fetch('/dsh-material-screener/scan', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ dir: dir.trim(), type, note: note.trim() }),
          })
          const j = await r.json()
          if (!j.ok) setMsg(j.error || '启动失败')
          else { setSel({}); setMsg('') }
        } catch (e) { setMsg('启动失败：' + (e && e.message ? e.message : e)) }
        setBusy(false)
      }

      const saveCfg = async (patch) => {
        const next = { ...cfg, ...patch }
        setCfg(next)
        try {
          await fetch('/dsh-material-screener/config', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify(patch),
          })
        } catch (e) { /* 忽略 */ }
      }

      const organize = async () => {
        if (busy) return
        if (!cfg.root.trim()) { setMsg('先在下面填「整理根目录」，再点整理'); return }
        const files = Object.keys(sel).filter(k => sel[k])
        setBusy(true); setMsg('')
        try {
          const r = await fetch('/dsh-material-screener/organize', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ files }),
          })
          const j = await r.json()
          if (!j.ok) setMsg(j.error || '整理失败')
          else {
            const n = (j.moved || []).filter((m) => m.to).length
            setMsg('已按类型整理 ' + n + ' 条到 ' + cfg.root + (cfg.byDate ? '\\' + new Date().toISOString().slice(0, 10) : ''))
            setSel({})
          }
        } catch (e) { setMsg('整理失败：' + (e && e.message ? e.message : e)) }
        setBusy(false)
      }

      const toggle = (f) => setSel((s) => ({ ...s, [f]: !s[f] }))
      const selectAll = (grade) => {
        const next = {}
        items.forEach(i => { if (i.grade === grade) next[i.file] = true })
        setSel(next)
      }

      const doArchive = async () => {
        const files = Object.keys(sel).filter(k => sel[k])
        if (!files.length || busy) return
        setBusy(true); setMsg('')
        try {
          const r = await fetch('/dsh-material-screener/archive', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ files, reason: '素材筛选' }),
          })
          const j = await r.json()
          if (!j.ok) setMsg(j.error || '归档失败')
          else {
            const okN = (j.done || []).filter(d => d.ok).length
            setMsg('已移动 ' + okN + ' 个文件到 _废弃')
            setSel({})
          }
        } catch (e) { setMsg('归档失败：' + (e && e.message ? e.message : e)) }
        setBusy(false)
      }

      const counts = { A: 0, B: 0, C: 0, D: 0, X: 0 }
      items.forEach(i => { counts[i.grade] = (counts[i.grade] || 0) + 1 })

      return h('div', { className: 'msr-wrap' },
        h('div', { className: 'msr-head' },
          h('div', { className: 'msr-title' }, '素材筛选'),
          h('div', { className: 'msr-sub' }, 'v' + VERSION + ' · 只查技术毛病，好不好看人眼看'),
        ),
        h('div', { className: 'msr-card' },
          h('div', { className: 'msr-row' },
            h('input', {
              className: 'msr-input', value: dir, placeholder: '素材文件夹完整路径，例如 D:\\素材\\某产品',
              onChange: (e) => setDir(e.target.value),
              onKeyDown: (e) => { if (e.key === 'Enter') start() },
            }),
            h('button', { className: 'msr-btn', onClick: start, disabled: running || busy || !dir.trim() }, running ? '扫描中…' : '开始扫描'),
          ),
          h('div', { className: 'msr-row' },
            h('input', {
              className: 'msr-input', value: note, placeholder: '这是什么产品的素材？（选填，例如 茉莉花茶 / 手机壳 / 门店环境）',
              onChange: (e) => setNote(e.target.value),
              onKeyDown: (e) => { if (e.key === 'Enter') start() },
            }),
            h('select', { className: 'msr-select', value: type, onChange: (e) => setType(e.target.value), disabled: running },
              h('option', { value: 'generic' }, '通用（标准阈值）'),
              h('option', { value: 'talking' }, '人像口播（放宽抖动）'),
              h('option', { value: 'product' }, '产品特写（放宽抖动）'),
              h('option', { value: 'ambient' }, '摆拍氛围（收紧抖动）'),
              h('option', { value: 'outdoor' }, '户外空镜'),
              h('option', { value: 'factory' }, '生产现场（大幅放宽）'),
            ),
          ),
          h('div', { className: 'msr-row' },
            h('input', {
              className: 'msr-input', value: cfg.root, placeholder: '整理根目录（分类后的素材放这里，例如 D:\\素材\\_整理）',
              onChange: (e) => setCfg({ ...cfg, root: e.target.value }),
              onBlur: (e) => saveCfg({ root: e.target.value }),
            }),
            h('label', { className: 'msr-check-row' },
              h('input', { type: 'checkbox', className: 'msr-check', checked: cfg.byDate, onChange: (e) => saveCfg({ byDate: e.target.checked }) }),
              h('span', null, '按日期建子文件夹'),
            ),
          ),
          h('div', { className: 'msr-row' },
            h('label', { className: 'msr-check-row', title: '同一画面拍了很多遍时，每组只保留这么多条，其余归到「_重复」' },
              h('span', null, '同画面每组最多保留'),
              h('input', {
                className: 'msr-input msr-num', type: 'number', min: 1, max: 20,
                value: cfg.keepPerGroup ?? 3,
                onChange: (e) => { const v = Math.max(1, Math.min(20, parseInt(e.target.value, 10) || 3)); setCfg({ ...cfg, keepPerGroup: v }) },
                onBlur: (e) => saveCfg({ keepPerGroup: Math.max(1, Math.min(20, parseInt(e.target.value, 10) || 3)) }),
              }),
              h('span', null, '条'),
            ),
            h('label', { className: 'msr-check-row', title: '调大=更容易判为同画面（可能误并）；调小=更严格（宁可漏）' },
              h('span', null, '判定严格度'),
              h('input', {
                className: 'msr-input msr-num', type: 'number', min: 20, max: 60, step: 1,
                value: Math.round((cfg.groupThreshold ?? 0.38) * 100),
                onChange: (e) => { const v = Math.max(20, Math.min(60, parseInt(e.target.value, 10) || 38)) / 100; setCfg({ ...cfg, groupThreshold: v }) },
                onBlur: (e) => saveCfg({ groupThreshold: Math.max(20, Math.min(60, parseInt(e.target.value, 10) || 38)) / 100 }),
              }),
              h('span', null, '（38 默认）'),
            ),
          ),
          running ? h('div', null,
            h('div', { className: 'msr-bar' }, h('i', { style: { width: (st.total ? Math.round(st.done / st.total * 100) : 5) + '%' } })),
            h('div', { className: 'msr-stat', style: { marginTop: 6 } },
              h('span', null, st.phase === 'thumbnails' ? '生成缩略图…' : '抽帧测量中 '),
              h('span', null, h('b', null, st.done + '/' + (st.total || '?')))),
          ) : null,
          !running && items.length ? h('div', { className: 'msr-stat' },
            st.note ? h('span', null, '素材：', h('b', null, st.note)) : null,
            h('span', null, '类型：', h('b', null, TYPE_ZH[st.type] || st.type)),
            h('span', null, '共 ', h('b', null, items.length), ' 个'),
            h('span', null, '可用 ', h('b', null, counts.A || 0)),
            h('span', null, '轻微 ', h('b', null, counts.C || 0)),
            h('span', null, '建议删 ', h('b', null, counts.D || 0)),
            h('span', null, '｜ 口播 ', h('b', null, items.filter(i => i.voice && i.grade !== 'D').length), ' · 产品 ', h('b', null, items.filter(i => !i.voice && i.grade !== 'D').length)),
            st.finishedAt ? h('span', null, '耗时 ', h('b', null, fmtSec((st.finishedAt - st.startedAt) / 1000))) : null,
          ) : null,
          msg ? h('div', { className: 'msr-err' }, msg) : null,
          st && st.error ? h('div', { className: 'msr-err' }, st.error) : null,
        ),

        items.length ? h('div', { className: 'msr-grid' },
          items.map((it) => h('div', {
            className: 'msr-item' + (sel[it.file] ? ' sel' : '') + (it.grade === 'D' ? ' d' : ''),
            key: it.file,
            onClick: () => toggle(it.file),
          },
            it.thumb ? h('img', { src: '/dsh-material-screener/thumb?f=' + encodeURIComponent(it.thumb), loading: 'lazy' })
                     : h('div', { style: { aspectRatio: '16/9', background: '#111' } }),
            h('div', { className: 'msr-meta' },
              h('div', { className: 'msr-name' }, it.file.split(/[\\/]/).pop()),
              h('div', { className: 'msr-val' },
                h('span', { className: 'msr-tag ' + String(it.grade).toLowerCase() }, GRADE_NAME[it.grade] || it.grade),
                typeof it.shake === 'number' ? h('b', null, it.shake.toFixed(2)) : null,
                h('span', { style: { fontSize: 10.5, opacity: .7 } }, it.shake >= 0 ? '抖动' : ''),
                h('span', { style: { fontSize: 10.5, opacity: .55, marginLeft: 'auto' } }, (typeof it.dur === 'number' ? it.dur : 0).toFixed(1) + 's · ' + (it.w || '?') + '×' + (it.h || '?')),
              ),
              h('div', { className: 'msr-why' },
                it.grade === 'D' ? '建议删' : (it.voice ? '人物口播 · ' + (typeof it.meanDb === 'number' ? it.meanDb.toFixed(0) + 'dB' : '') : '产品展示'),
                it.why && it.why.length ? ' · ' + it.why.join(' / ') : ''),
              it.why && it.why.length ? null : null,
            ),
          )),
        ) : (st && st.phase === 'done' && !items.length ? h('div', { className: 'msr-empty' }, '这个目录没找到视频') : null),

        items.length ? h('div', { className: 'msr-row' },
          h('button', {
            className: 'msr-btn ghost',
            onClick: () => { const next = {}; items.forEach((it) => { if (it.grade !== 'D') next[it.file] = true }); setSel(next) },
            disabled: running || busy,
          }, '全选可分类（' + items.filter((it) => it.grade !== 'D').length + '）'),
          h('button', {
            className: 'msr-btn ghost',
            onClick: () => { const next = {}; items.forEach((it) => { if (it.grade === 'D') next[it.file] = true }); setSel(next) },
            disabled: running || busy,
          }, '全选建议删（' + items.filter((it) => it.grade === 'D').length + '）'),
          h('button', { className: 'msr-btn', onClick: organize, disabled: busy || !selCount }, '按类型整理' + (selCount ? '（选中 ' + selCount + '）' : '（未选中）')),
          h('button', { className: 'msr-btn warn', onClick: doArchive, disabled: !selCount || busy }, '移到 _废弃（' + selCount + '）'),
          h('div', { className: 'msr-note' }, '只移动不删除，按日期归到 <原目录>\\_废弃\\' + new Date().toISOString().slice(0, 10) + '-素材筛选\\，附 _清单.txt'),
        ) : null,

        h('div', { className: 'msr-note' },
          '判据：抖动（边缘追踪）、曝光跳变（≥25）、黑场过曝（>25%）、时长（<1 秒）；抖动阈值随镜头类型浮动（通用 0.6/1.0，摆拍氛围收紧到 0.5/0.9，生产现场放宽到 1.0/1.6）。',
          h('br'),
          '查不出「动作拍没拍全」和「构图好不好」，那两样得你自己看。'),
      )
    }

    function apply(ctx) {
      // 样式注入（随 ctx 释放）
      try {
        const styleEl = document.createElement('style')
        styleEl.setAttribute('data-dsh-material-screener', '')
        styleEl.textContent = CSS
        document.head.appendChild(styleEl)
        ctx.effect(() => () => { try { styleEl.remove() } catch (e) { /* ignore */ } }, 'material-screener: styles')
      } catch (e) { /* ignore */ }

      // settings.section 要等官方设置外壳激活后才可用，插件客户端可能先于外壳激活 —— 轮询重试
      const slots = (typeof ctx.get === 'function' ? ctx.get('slots') : undefined) || ctx.slots
      if (!slots || typeof slots.register !== 'function') return

      let disposed = false
      let disposeEntry = null
      let timer = null

      // 出错时把原因显示出来，而不是整块白屏
      class SafePanel extends React.Component {
        constructor(props) { super(props); this.state = { err: null, info: '' } }
        static getDerivedStateFromError(err) { return { err } }
        componentDidCatch(err, info) { try { console.error('[素材筛选] 面板崩溃', err, info && info.componentStack) } catch (e) {} }
        render() {
          const err = this.state.err
          if (!err) return h(Panel, this.props)
          return h('div', { style: { padding: '14px', fontSize: '12.5px', lineHeight: 1.6, color: '#f0a0a0' } },
            h('div', { style: { fontWeight: 600, marginBottom: '6px' } }, '素材筛选面板出错了'),
            h('div', { style: { opacity: .8, wordBreak: 'break-word' } }, String((err && err.message) || err)),
            h('div', { style: { marginTop: '10px', opacity: .6, fontSize: '11.5px' } }, '把这段发给墨，她能照着修'),
          )
        }
      }
      const SLOT = { name: 'settings.section', id: 'material-screener', order: 42, label: '素材筛选', inject: () => ({}) }

      const tryRegister = () => {
        if (disposed) return
        try { if (disposeEntry) { disposeEntry(); disposeEntry = null } } catch (e) { /* ignore */ }
        try {
          disposeEntry = slots.register(SLOT, SafePanel)
        } catch (e) {
          disposeEntry = null
          timer = setTimeout(tryRegister, 400)
        }
      }
      tryRegister()

      ctx.effect(() => () => {
        disposed = true
        if (timer) { try { clearTimeout(timer) } catch (e) { /* ignore */ } }
        try { if (disposeEntry) disposeEntry() } catch (e) { /* ignore */ }
      }, 'material-screener: settings section')
    }

    exports.apply = apply
    exports.inject = {}
    return exports
  },
})
