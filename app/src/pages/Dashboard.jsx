import { useMemo, useState } from 'react'
import { useProject, go } from '../lib/store'
import { sb, must } from '../lib/supabase'
import { projectMetrics, sCurve, fmtDate, todayStr, addDays, diffDays, STATES, groupBy, rollup, fmtTime, num, UNITS } from '../lib/util'
import { Ring, Kpi, Badge, Icon, useAsync, Tabs, Avatar } from '../components/ui'
import { SCurve, GroupBars, StatusStrip } from '../components/charts'

export function Dashboard() {
  const P = useProject()
  const { project, acts, wbs, entries, members, pid, trade, person } = P
  const today = todayStr()
  const m = useMemo(() => projectMetrics(acts, today), [acts, today])
  const curve = useMemo(() => sCurve(acts, entries, today), [acts, entries, today])
  const [look, setLook] = useState('14')
  const [byTab, setByTab] = useState('wbs')

  const extra = useAsync(async () => {
    const [t, r, rv] = await Promise.all([
      sb.from('tasks').select('id,title,status,due_date,assignees,priority,period').eq('project_id', pid).eq('is_template', false).not('status', 'in', '(done,cancelled)'),
      sb.from('daily_reports').select('id,author_id,report_date,status,manpower').eq('project_id', pid).gte('report_date', addDays(today, -7)),
      sb.from('revisions').select('id,rev_no,title,status').eq('project_id', pid).eq('status', 'pending'),
    ])
    return { tasks: must(t), reports: must(r), revisions: must(rv) }
  }, [pid])

  const lateActs = acts.filter((a) => ['overdue', 'late_start', 'behind'].includes(a.state))
    .sort((a, b) => ({ overdue: 0, late_start: 1, behind: 2 }[a.state] - { overdue: 0, late_start: 1, behind: 2 }[b.state]) || b.variance - a.variance)
  const pendingEntries = entries.filter((e) => e.status === 'pending')
  const tasks = extra.data?.tasks || []
  const overdueTasks = tasks.filter((t) => t.due_date < today)
  const required = members.filter((x) => x.daily_report_required)
  const reports = extra.data?.reports || []
  const yday = (() => { let d = addDays(today, -1); if (new Date(d).getDay() === 5) d = addDays(d, -1); return d })()
  const missing = required.filter((x) => !reports.some((r) => r.author_id === x.user_id && r.report_date === yday && r.status !== 'draft'))
  const todayIn = required.filter((x) => reports.some((r) => r.author_id === x.user_id && r.report_date === today && r.status !== 'draft'))
  const manpowerToday = reports.filter((r) => r.report_date === today).reduce((s, r) => s + (r.manpower || []).reduce((a, b) => a + Number(b.count || 0), 0), 0)

  const variance = m.actual - m.planned
  const headline = !acts.length ? 'لا توجد بنود في هذا المشروع بعد'
    : m.actual >= 99.9 ? 'اكتمل تنفيذ المشروع'
    : variance >= -1 ? `المشروع يسير وفق المخطط — الإنجاز ${m.actual.toFixed(1)}% مقابل ${m.planned.toFixed(1)}% مخطط`
    : `المشروع متأخر ${Math.abs(variance).toFixed(1)} نقطة عن المخطط${m.delayDays ? ` — التأخير المتوقع على التسليم ${m.delayDays} يوماً` : ''}`

  const groupRows = byTab === 'wbs'
    ? wbs.map((w) => { const r = rollup(acts.filter((a) => a.wbs_id === w.id)); return { key: w.id, label: w.name, actual: r.actual, planned: r.planned, meta: `${r.done}/${r.n} مكتمل${r.late ? ` · ${r.late} متأخر` : ''} · ${fmtDate(r.start, false)} ← ${fmtDate(r.finish, false)}`, onClick: () => go(`#/p/${pid}/schedule?w=${w.id}`) } }).filter((x) => x.meta)
    : [...groupBy(acts, 'trade_id')].map(([tid, list]) => { const r = rollup(list); const t = trade(tid); return { key: tid, label: t?.name || 'غير محدد', color: t?.color, actual: r.actual, planned: r.planned, meta: `${r.n} بنود${r.late ? ` · ${r.late} متأخر` : ''}`, onClick: () => go(`#/p/${pid}/schedule?t=${tid}`) } })

  const horizon = addDays(today, Number(look))
  const upcoming = acts.filter((a) => a.state !== 'completed' && ((a.planned_start >= today && a.planned_start <= horizon) || (a.planned_finish >= today && a.planned_finish <= horizon)))
    .sort((a, b) => (a.planned_start < b.planned_start ? -1 : 1))
  const recent = entries.slice(0, 8)

  return (
    <div className="page dash">
      <section className="hero">
        <div className="hero-ring">
          <Ring value={m.actual} planned={m.planned} size={168} stroke={14} sub={`المخطط ${m.planned.toFixed(1)}%`} />
          <div className="legend-s"><span><i className="k-act" />فعلي</span><span><i className="k-plan" />مخطط حتى اليوم</span></div>
        </div>
        <div className="hero-txt">
          <small className="muted">بتاريخ {fmtDate(today)} · اليوم {Math.max(0, m.elapsed)} من {m.total}</small>
          <h1 className={variance < -1 ? 'warn-h' : ''}>{headline}</h1>
          <div className="kpis">
            <Kpi label="مؤشر الأداء الزمني SPI" value={m.spi.toFixed(2)} tone={m.spi < 0.9 ? 'bad' : m.spi < 1 ? 'warn' : 'ok'} sub={m.spi >= 1 ? 'أسرع من المخطط' : 'كل يوم عمل ينجز ' + (m.spi * 100).toFixed(0) + '% من المطلوب'} />
            <Kpi label="الانتهاء المتوقع" value={m.noForecast ? 'لا يمكن توقعه بعد' : fmtDate(m.forecast)} tone={m.noForecast ? 'warn' : m.delayDays ? 'bad' : 'ok'} sub={m.noForecast ? `لم يُسجَّل إنجاز كافٍ · المخطط ${fmtDate(m.finish)}` : m.delayDays ? `بعد المخطط بـ ${m.delayDays} يوم` : `المخطط ${fmtDate(m.finish)}`} />
            <Kpi label="بنود تحتاج تدخلاً" value={lateActs.length} tone={lateActs.length ? 'warn' : 'ok'} sub={`${m.counts.overdue || 0} تجاوزت موعدها · ${m.counts.late_start || 0} تأخر بدؤها`} />
            <Kpi label="تقارير اليوم" value={`${todayIn.length}/${required.length}`} tone={missing.length ? 'warn' : ''} sub={manpowerToday ? `${num(manpowerToday)} عامل في الموقع اليوم` : 'العمالة تظهر من التقارير'} />
          </div>
        </div>
      </section>

      <div className="grid-2">
        <section className="card span-2-lg">
          <div className="card-h"><h2>منحنى الإنجاز (S-Curve)</h2>
            <div className="legend-s"><span><i className="k-base" />الخط الأساسي</span><span><i className="k-plan" />المخطط الحالي</span><span><i className="k-act" />الفعلي</span></div></div>
          <SCurve data={curve} />
          <StatusStrip counts={m.counts} states={STATES} total={acts.length} />
          <div className="status-legend">{Object.entries(STATES).map(([k, s]) => <span key={k}><i style={{ background: s.color }} />{s.label} <b>{m.counts[k] || 0}</b></span>)}</div>
        </section>

        <section className="card alerts">
          <div className="card-h"><h2><Icon n="alert" />ما يحتاج انتباهك الآن</h2></div>
          <ul className="alist">
            {missing.length > 0 && <li className="bad"><Icon n="report" /><div><b>تقارير يومية لم تُرفع ({fmtDate(yday, false)})</b><span>{missing.map((x) => x.profile.full_name).join('، ')}</span></div><a href={`#/p/${pid}/reports`}>متابعة</a></li>}
            {(extra.data?.revisions || []).map((r) => <li key={r.id} className="warn"><Icon n="sign" /><div><b>تعديل جدول بانتظار الاعتماد — مراجعة {r.rev_no}</b><span>{r.title}</span></div><a href={`#/p/${pid}/revisions?r=${r.id}`}>مراجعة</a></li>)}
            {pendingEntries.length > 0 && <li className="warn"><Icon n="check" /><div><b>{pendingEntries.length} إدخال إنجاز بانتظار الاعتماد</b><span>أقدمها منذ {fmtTime(pendingEntries[pendingEntries.length - 1].entered_at)}</span></div><a href={`#/p/${pid}/schedule?f=pending`}>اعتماد</a></li>}
            {overdueTasks.length > 0 && <li className="bad"><Icon n="clock" /><div><b>{overdueTasks.length} مهمة متأخرة عن موعدها</b><span>{overdueTasks.slice(0, 3).map((t) => t.title).join('، ')}</span></div><a href={`#/p/${pid}/tasks?v=late`}>عرض</a></li>}
            {lateActs.slice(0, 7).map((a) => (
              <li key={a.id} className={a.state === 'overdue' ? 'bad' : 'warn'}>
                <span className="code">{a.code}</span>
                <div><b>{a.name}</b><span>{STATES[a.state].label} · {a.state === 'late_start' ? `كان مقرراً ${fmtDate(a.planned_start, false)} (${diffDays(today, a.planned_start)} يوم)` : a.state === 'overdue' ? `انتهى موعده ${fmtDate(a.planned_finish, false)} · منجز ${a.actual_pct.toFixed(0)}%` : `فعلي ${a.actual_pct.toFixed(0)}% مقابل ${a.planned_pct.toFixed(0)}%`}</span></div>
                <a href={`#/p/${pid}/schedule?a=${a.id}`}>فتح</a>
              </li>
            ))}
            {lateActs.length > 7 && <li className="more"><a href={`#/p/${pid}/schedule?f=late`}>عرض كل البنود المتأخرة ({lateActs.length})</a></li>}
            {!lateActs.length && !missing.length && !pendingEntries.length && !overdueTasks.length && <li className="ok"><Icon n="check" /><div><b>لا توجد مخالفات لسير العمل</b><span>كل البنود والمهام والتقارير في مواعيدها</span></div></li>}
          </ul>
        </section>
      </div>

      <div className="grid-2">
        <section className="card">
          <div className="card-h"><h2>الإنجاز حسب {byTab === 'wbs' ? 'المرحلة' : 'التخصص'}</h2><Tabs value={byTab} onChange={setByTab} items={[['wbs', 'المراحل'], ['trade', 'التخصصات']]} /></div>
          <GroupBars rows={groupRows} />
        </section>
        <section className="card">
          <div className="card-h"><h2>استشراف البنود القادمة</h2><Tabs value={look} onChange={setLook} items={[['7', 'أسبوع'], ['14', 'أسبوعان'], ['30', 'شهر']]} /></div>
          {!upcoming.length ? <p className="muted">لا بنود تبدأ أو تنتهي خلال هذه الفترة.</p> : (
            <ul className="look">
              {upcoming.slice(0, 12).map((a) => {
                const starts = a.planned_start >= today
                const d = starts ? a.planned_start : a.planned_finish
                return (
                  <li key={a.id}>
                    <a href={`#/p/${pid}/schedule?a=${a.id}`}>
                      <span className="when"><b>{diffDays(d, today) === 0 ? 'اليوم' : diffDays(d, today)}</b>{diffDays(d, today) ? <small>يوم</small> : null}</span>
                      <span className="what"><b>{a.name}</b><small><Badge tone={starts ? 'brand' : 'warn'}>{starts ? 'يبدأ' : 'ينتهي'}</Badge> {fmtDate(d, false)} · {trade(a.trade_id)?.name || ''}{a.responsible_id ? ` · ${person(a.responsible_id)}` : ''}</small></span>
                      {!starts && <span className="pctc">{a.actual_pct.toFixed(0)}%</span>}
                    </a>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>

      <section className="card">
        <div className="card-h"><h2>آخر ما سُجّل في الموقع</h2><a className="btn ghost sm" href={`#/p/${pid}/schedule`}>كل البنود</a></div>
        {!recent.length ? <p className="muted">لم يُسجَّل أي إنجاز بعد. يبدأ المهندسون والمشرفون بالتسجيل من صفحة «الجدول والبنود» أو «مهامي اليوم».</p> : (
          <ul className="feed">
            {recent.map((e) => {
              const a = acts.find((x) => x.id === e.activity_id)
              return (
                <li key={e.id}>
                  <Avatar name={person(e.entered_by)} />
                  <div><b>{person(e.entered_by)}</b> سجّل {e.qty != null ? `${num(e.qty, 2)} ${UNITS[a?.unit] || ''}` : `${e.percent}%`} على <a href={`#/p/${pid}/schedule?a=${e.activity_id}`}>{a?.code} {a?.name}</a>
                    <small>{fmtDate(e.entry_date)}{e.location ? ` · ${e.location}` : ''} · {fmtTime(e.entered_at)}</small></div>
                  <Badge tone={{ approved: 'ok', pending: 'warn', rejected: 'bad' }[e.status]}>{{ approved: 'معتمد', pending: 'بانتظار الاعتماد', rejected: 'مرفوض' }[e.status]}</Badge>
                </li>
              )
            })}
          </ul>
        )}
      </section>
      {project.consultant || project.client ? <p className="small muted foot-note">المالك: {project.client || '—'} · الاستشاري: {project.consultant || '—'} · نسبة الإنجاز محسوبة بالوزن النسبي لكل بند</p> : <p className="small muted foot-note">نسبة إنجاز المشروع محسوبة بالوزن النسبي لكل بند (افتراضياً: مدته)، ويمكن تعديل الأوزان من صفحة البند.</p>}
    </div>
  )
}
