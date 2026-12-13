import { useEffect, useMemo, useState } from 'react'
import { useProject, useRoute, useApp, go, toast } from '../lib/store'
import { sb, must, translateError } from '../lib/supabase'
import { STATES, UNITS, fmtDate, todayStr, addDays, diffDays, rollup, downloadCsv, num } from '../lib/util'
import { Icon, Badge, Tabs, Empty, DualBar, Modal } from '../components/ui'
import { Gantt } from '../components/Gantt'
import { ActivityDrawer, QuickProgress } from './ActivityDrawer'
import { ImportBox, importInto } from '../components/Importer'

const FILTERS = [
  ['all', 'الكل'], ['late', 'المتأخرة'], ['in_progress', 'قيد التنفيذ'], ['not_started', 'لم تبدأ'], ['completed', 'المكتملة'], ['pending', 'بانتظار الاعتماد'], ['mine', 'بنودي'],
]

export function Schedule() {
  const P = useProject()
  const { acts, wbs, pid, trade, can, canOnAct, project, myMember, reload } = P
  const [quick, setQuick] = useState(null)
  const { ref, user } = useApp()
  const { query } = useRoute()
  const [q, setQ] = useState('')
  const [f, setF] = useState(query.f || 'all')
  const [w, setW] = useState(query.w || '')
  const [t, setT] = useState(query.t || (myMember?.trades?.length === 1 ? String(myMember.trades[0]) : ''))
  const [view, setView] = useState(() => (innerWidth < 760 ? 'list' : 'gantt'))
  const [win, setWin] = useState('3m')
  const [importing, setImporting] = useState(false)
  const open = acts.find((a) => a.id === query.a)
  const today = todayStr()

  useEffect(() => { if (query.f) setF(query.f); if (query.w) setW(query.w); if (query.t) setT(query.t) }, [query.f, query.w, query.t])

  const list = useMemo(() => acts.filter((a) => {
    if (w && a.wbs_id !== w) return false
    if (t && String(a.trade_id) !== t) return false
    if (q && !(a.code + ' ' + a.name).toLowerCase().includes(q.toLowerCase())) return false
    if (f === 'late') return ['behind', 'late_start', 'overdue'].includes(a.state)
    if (f === 'pending') return a.pending_entries > 0
    if (f === 'mine') return a.responsible_id === user.id || (myMember?.trades?.length && myMember.trades.includes(a.trade_id))
    if (f === 'in_progress') return ['in_progress', 'behind', 'overdue'].includes(a.state) && a.actual_pct > 0
    if (f !== 'all') return a.state === f
    return true
  }), [acts, w, t, q, f, user.id, myMember])

  const counts = useMemo(() => ({
    all: acts.length, late: acts.filter((a) => ['behind', 'late_start', 'overdue'].includes(a.state)).length,
    pending: acts.filter((a) => a.pending_entries > 0).length,
  }), [acts])

  const range = useMemo(() => {
    const s = acts.reduce((m, a) => (!m || a.planned_start < m ? a.planned_start : m), null) || today
    const e = acts.reduce((m, a) => (!m || a.planned_finish > m ? a.planned_finish : m), null) || addDays(today, 30)
    if (win === 'all') return [s, e]
    const back = { '1m': 7, '3m': 14, '6m': 30 }[win], fwd = { '1m': 30, '3m': 90, '6m': 180 }[win]
    return [addDays(today, -back), addDays(today, fwd)]
  }, [acts, win, today])

  const groups = wbs.map((g) => {
    const rows = list.filter((a) => a.wbs_id === g.id)
    const all = acts.filter((a) => a.wbs_id === g.id)
    const r = rollup(all)
    return { key: g.id, label: g.name, rows, start: r.start, finish: r.finish, actual: r.actual, meta: `${r.actual.toFixed(0)}% / ${r.planned.toFixed(0)}%` }
  }).filter((g) => g.rows.length)
  const orphans = list.filter((a) => !a.wbs_id)
  if (orphans.length) groups.push({ key: 'none', label: 'بدون مجموعة', rows: orphans })

  const close = () => go(`#/p/${pid}/schedule`)
  const exportCsv = () => downloadCsv(`${project.code}-activities-${today}.csv`, [
    ['الرمز', 'البند', 'المرحلة', 'التخصص', 'الوحدة', 'الكمية المخططة', 'المنفذ', 'الإنجاز الفعلي %', 'المخطط حتى اليوم %', 'بداية مخططة', 'نهاية مخططة', 'بداية أساسية', 'نهاية أساسية', 'بداية فعلية', 'نهاية فعلية', 'الحالة'],
    ...list.map((a) => [a.code, a.name, wbs.find((x) => x.id === a.wbs_id)?.name, trade(a.trade_id)?.name, UNITS[a.unit], a.planned_qty, a.qty_done, a.actual_pct.toFixed(1), a.planned_pct.toFixed(1), a.planned_start, a.planned_finish, a.baseline_start, a.baseline_finish, a.actual_start, a.actual_finish, STATES[a.state].label]),
  ])

  return (
    <div className="page">
      <div className="page-h">
        <div><h1>الجدول الزمني والبنود</h1><p className="muted">{acts.length} بنداً · اضغط أي بند لتسجيل الإنجاز والقياسات أو مراجعتها</p></div>
        <div className="row-a">
          <button className="btn ghost" onClick={exportCsv}><Icon n="dl" />تصدير</button>
          {can('schedule.manage') && <button className="btn ghost" onClick={() => setImporting(true)}><Icon n="up" />استيراد / تحديث</button>}
          {can('schedule.propose') && <a className="btn" href={`#/p/${pid}/revisions?new=1`}><Icon n="rev" />طلب تعديل الجدول</a>}
        </div>
      </div>

      <div className="toolbar">
        <div className="search"><Icon n="search" s={18} /><input placeholder="ابحث برمز أو اسم البند" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <select value={w} onChange={(e) => setW(e.target.value)} aria-label="المرحلة"><option value="">كل المراحل</option>{wbs.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <select value={t} onChange={(e) => setT(e.target.value)} aria-label="التخصص"><option value="">كل التخصصات</option>{ref.trades.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <Tabs value={view} onChange={setView} items={[['gantt', 'مخطط زمني'], ['list', 'قائمة']]} />
      </div>
      <div className="chips">
        {FILTERS.map(([k, l]) => <button key={k} className={'chip' + (f === k ? ' on' : '')} onClick={() => setF(k)}>{l}{counts[k] != null && <em>{counts[k]}</em>}</button>)}
        {view === 'gantt' && <span className="chips-end"><Tabs value={win} onChange={setWin} items={[['1m', 'شهر'], ['3m', '3 أشهر'], ['6m', '6 أشهر'], ['all', 'كامل المشروع']]} /></span>}
      </div>

      {!list.length ? <Empty icon="search" title="لا توجد بنود مطابقة">جرّب تغيير المرشحات.</Empty>
        : view === 'gantt' ? (
          <div className="card flush"><Gantt groups={groups} from={range[0]} to={range[1]} trade={trade} onOpen={(a) => go(`#/p/${pid}/schedule?a=${a.id}`)} />
            <div className="g-legend"><span><i className="lg-bar" />المخطط الحالي (لون التخصص) والجزء الداكن = المنجز</span><span><i className="lg-base" />الخط الأساسي إن تغيّر</span><span><i className="lg-act" />الفترة الفعلية</span></div>
          </div>
        ) : (
          <div className="act-list">
            {groups.map((g) => (
              <section key={g.key}>
                <h3 className="grp-h">{g.label}<small>{g.meta}</small></h3>
                {g.rows.map((a) => (
                  <div key={a.id} className={'act-item s-' + a.state}>
                    <button className="ai-click" onClick={() => go(`#/p/${pid}/schedule?a=${a.id}`)}>
                      <div className="ai-top"><span className="code">{a.code}</span><Badge tone={STATES[a.state].tone} dot>{STATES[a.state].label}</Badge>{a.is_critical && <Badge tone="bad">حرِج</Badge>}{a.pending_entries > 0 && <Badge tone="warn">{a.pending_entries} بانتظار الاعتماد</Badge>}</div>
                      <b className="ai-name">{a.name}</b>
                      <DualBar actual={a.actual_pct} planned={a.planned_pct} />
                      <div className="ai-meta">
                        <span><b>{a.actual_pct.toFixed(0)}%</b> فعلي / {a.planned_pct.toFixed(0)}% مخطط</span>
                        {a.planned_qty > 0 && <span>{num(a.qty_done, 1)} / {num(a.planned_qty)} {UNITS[a.unit]}</span>}
                        <span>{fmtDate(a.planned_start, false)} ← {fmtDate(a.planned_finish, false)}</span>
                        {a.state !== 'completed' && a.planned_finish >= today && a.planned_start <= today && <span>متبقٍ {diffDays(a.planned_finish, today)} يوم</span>}
                        {!a.is_critical && a.total_float > 0 && <span>سماح {a.total_float} يوم</span>}
                        <span className="tr" style={{ '--c': trade(a.trade_id)?.color }}>{trade(a.trade_id)?.name}</span>
                      </div>
                    </button>
                    {a.state !== 'completed' && a.planned_start <= today && canOnAct(a, 'progress.enter') && <button className="btn sm primary ai-quick" onClick={() => setQuick(a)}><Icon n="check" s={14} />تسجيل سريع</button>}
                  </div>
                ))}
              </section>
            ))}
          </div>
        )}
      {open && <ActivityDrawer a={open} onClose={close} />}
      {quick && <QuickProgress a={quick} onClose={() => setQuick(null)} onDone={() => reload?.()} />}
      {importing && <ImportModal onClose={() => setImporting(false)} onDone={() => { setImporting(false); reload() }} />}
    </div>
  )
}

function ImportModal({ onClose, onDone }) {
  const { pid, acts } = useProject()
  const [items, setItems] = useState([])
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    try { const n = await importInto(pid, items, acts); toast(`تم استيراد/تحديث ${n} بنداً`); onDone() } catch (e) { toast(translateError(e), 'bad') } finally { setBusy(false) }
  }
  return (
    <Modal title="استيراد أو تحديث الجدول" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>إلغاء</button><button className="btn primary" disabled={!items.length || busy} onClick={run}>استيراد {items.length || ''}</button></>}>
      <p className="small muted">البنود ذات الرمز الموجود تُحدَّث تواريخها المخططة ويبقى خطها الأساسي كما هو، والبنود الجديدة تُضاف. لتعديل جدول معتمد بتوصية الاستشاري استخدم «طلب تعديل الجدول» ليمر بالاعتماد الكتابي.</p>
      <ImportBox onParsed={setItems} />
    </Modal>
  )
}

export { must, sb }
