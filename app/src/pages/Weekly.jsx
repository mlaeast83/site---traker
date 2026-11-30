import { useMemo, useState } from 'react'
import { useProject } from '../lib/store'
import { sb, must } from '../lib/supabase'
import { todayStr, addDays, weekStart, fmtDate, dayName, parse, activityPctAt, plannedPctAt, sCurve, projectMetrics, STATES, num, downloadCsv, diffDays } from '../lib/util'
import { Icon, Badge, Loading, useAsync, Kpi } from '../components/ui'
import { SCurve, MiniBars } from '../components/charts'

export function Weekly() {
  const P = useProject()
  const { project, acts, entries, pid, person, trade, members } = P
  const [ws, setWs] = useState(weekStart(addDays(todayStr(), -0)))
  const we = addDays(ws, 6)
  const until = we > todayStr() ? todayStr() : we
  const D = useAsync(async () => {
    const [r, t] = await Promise.all([
      sb.from('daily_reports').select('*').eq('project_id', pid).gte('report_date', ws).lte('report_date', we),
      sb.from('tasks').select('id,title,status,due_date,completed_at,assignees').eq('project_id', pid).eq('is_template', false).lte('start_date', we).gte('due_date', addDays(ws, -30)),
    ])
    return { reports: must(r), tasks: must(t) }
  }, [pid, ws])

  const W = acts.reduce((s, a) => s + a.weight, 0) || 1
  const calc = useMemo(() => {
    const prev = addDays(ws, -1)
    const rows = acts.map((a) => {
      const p0 = activityPctAt(a, entries, prev), p1 = activityPctAt(a, entries, until)
      return { ...a, p0, p1, delta: p1 - p0, plan1: plannedPctAt(a.planned_start, a.planned_finish, until), plan0: plannedPctAt(a.planned_start, a.planned_finish, prev) }
    })
    const act0 = rows.reduce((s, a) => s + a.weight * a.p0, 0) / W
    const act1 = rows.reduce((s, a) => s + a.weight * a.p1, 0) / W
    const pl0 = rows.reduce((s, a) => s + a.weight * a.plan0, 0) / W
    const pl1 = rows.reduce((s, a) => s + a.weight * a.plan1, 0) / W
    return { rows, act0, act1, pl0, pl1 }
  }, [acts, entries, ws, until, W])

  const m = projectMetrics(acts)
  const curve = useMemo(() => sCurve(acts, entries), [acts, entries])
  const progressed = calc.rows.filter((a) => a.delta > 0.01).sort((a, b) => b.delta - a.delta)
  const shouldRun = calc.rows.filter((a) => a.planned_start <= until && a.planned_finish >= ws && a.delta <= 0.01 && a.p1 < 100)
  const started = acts.filter((a) => a.actual_start >= ws && a.actual_start <= we)
  const finished = acts.filter((a) => a.actual_finish >= ws && a.actual_finish <= we)
  const nws = addDays(ws, 7), nwe = addDays(ws, 13)
  const nextWeek = acts.filter((a) => a.state !== 'completed' && a.planned_start <= nwe && a.planned_finish >= nws)
  const reports = D.data?.reports || []
  const days = Array.from({ length: 7 }, (_, i) => addDays(ws, i))
  const men = days.map((d) => ({ d, v: reports.filter((r) => r.report_date === d).reduce((s, r) => s + (r.manpower || []).reduce((a, b) => a + Number(b.count || 0), 0), 0) }))
  const issues = reports.filter((r) => r.issues?.trim())
  const tasks = D.data?.tasks || []
  const tDone = tasks.filter((t) => t.status === 'done' && t.completed_at?.slice(0, 10) >= ws && t.completed_at?.slice(0, 10) <= we)
  const tLate = tasks.filter((t) => !['done', 'cancelled'].includes(t.status) && t.due_date <= until)
  const req = members.filter((x) => x.daily_report_required)
  const workDays = days.filter((d) => parse(d).getDay() !== 5 && d <= todayStr())
  const expected = req.length * workDays.length
  const got = reports.filter((r) => r.status !== 'draft' && req.some((x) => x.user_id === r.author_id)).length
  const weekNo = Math.floor(diffDays(ws, weekStart(project.start_date || ws)) / 7) + 1

  const csv = () => downloadCsv(`${project.code}-weekly-${ws}.csv`, [
    ['الرمز', 'البند', 'الإنجاز بداية الأسبوع %', 'الإنجاز نهاية الأسبوع %', 'التقدم خلال الأسبوع', 'المخطط نهاية الأسبوع %', 'الحالة'],
    ...calc.rows.map((a) => [a.code, a.name, a.p0.toFixed(1), a.p1.toFixed(1), a.delta.toFixed(1), a.plan1.toFixed(1), STATES[a.state].label]),
  ])

  return (
    <div className="page weekly">
      <div className="page-h no-print">
        <div><h1>التقرير الأسبوعي</h1><p className="muted">يُبنى تلقائياً من الإنجاز المعتمد والتقارير اليومية والمهام — جاهز للطباعة أو الحفظ PDF.</p></div>
        <div className="row-a">
          <button className="icon-btn" onClick={() => setWs(addDays(ws, 7))} aria-label="الأسبوع التالي"><Icon n="chevL" /></button>
          <input type="date" value={ws} onChange={(e) => setWs(weekStart(e.target.value))} />
          <button className="icon-btn" onClick={() => setWs(addDays(ws, -7))} aria-label="الأسبوع السابق"><Icon n="chev" /></button>
          <button className="btn ghost" onClick={csv}><Icon n="dl" />CSV</button>
          <button className="btn primary" onClick={() => print()}><Icon n="print" />طباعة / PDF</button>
        </div>
      </div>

      <article className="sheet">
        <header className="sheet-h">
          <div><small>شغف للإعمار — تقرير متابعة أسبوعي رقم {weekNo}</small><h1>{project.name}</h1><p>الأسبوع من {fmtDate(ws)} إلى {fmtDate(we)}</p></div>
          <img src="./icon.svg" width="52" height="52" alt="" />
        </header>

        <p className="verdict">
          تقدّم المشروع خلال الأسبوع <b>{(calc.act1 - calc.act0).toFixed(1)} نقطة</b> مقابل <b>{(calc.pl1 - calc.pl0).toFixed(1)}</b> نقطة مخططة،
          ليصل الإنجاز التراكمي إلى <b>{calc.act1.toFixed(1)}%</b> مقابل <b>{calc.pl1.toFixed(1)}%</b> مخطط
          {calc.act1 + 1 < calc.pl1 ? <> — <span className="bad-t">بتأخير {(calc.pl1 - calc.act1).toFixed(1)} نقطة</span></> : ' — وفق المخطط'}.
          {m.delayDays > 0 && <> الانتهاء المتوقع بالمعدل الحالي {fmtDate(m.forecast)} أي بعد الموعد المخطط بـ {m.delayDays} يوماً.</>}
        </p>

        <div className="kpis k4">
          <Kpi label="الإنجاز التراكمي" value={`${calc.act1.toFixed(1)}%`} sub={`المخطط ${calc.pl1.toFixed(1)}%`} tone={calc.act1 + 1 < calc.pl1 ? 'warn' : 'ok'} />
          <Kpi label="تقدّم الأسبوع" value={`+${(calc.act1 - calc.act0).toFixed(1)}`} sub={`المخطط +${(calc.pl1 - calc.pl0).toFixed(1)}`} />
          <Kpi label="SPI" value={m.spi.toFixed(2)} tone={m.spi < 0.9 ? 'bad' : m.spi < 1 ? 'warn' : 'ok'} />
          <Kpi label="التزام التقارير اليومية" value={expected ? `${Math.round((got / expected) * 100)}%` : '—'} sub={`${got} من ${expected}`} tone={expected && got / expected < 0.8 ? 'warn' : ''} />
        </div>

        <section><h2>منحنى الإنجاز</h2><SCurve data={curve} height={230} /></section>

        <section>
          <h2>البنود التي تقدّمت هذا الأسبوع <small>{progressed.length}</small></h2>
          {!progressed.length ? <p className="muted">لم يُعتمد أي إنجاز خلال هذا الأسبوع.</p> : (
            <table className="tbl"><thead><tr><th>البند</th><th>التقدم</th><th>التراكمي</th><th>المخطط</th><th>الحالة</th></tr></thead>
              <tbody>{progressed.map((a) => <tr key={a.id}><td><b>{a.code}</b> {a.name}</td><td className="num ok-t">+{a.delta.toFixed(0)}%</td><td className="num">{a.p1.toFixed(0)}%</td><td className="num">{a.plan1.toFixed(0)}%</td><td><Badge tone={STATES[a.state].tone}>{STATES[a.state].label}</Badge></td></tr>)}</tbody></table>
          )}
        </section>

        {shouldRun.length > 0 && (
          <section>
            <h2 className="bad-t">بنود كان يجب أن تعمل ولم تتقدّم <small>{shouldRun.length}</small></h2>
            <table className="tbl"><thead><tr><th>البند</th><th>الفترة المخططة</th><th>التراكمي</th><th>المخطط</th><th>المسؤول</th></tr></thead>
              <tbody>{shouldRun.map((a) => <tr key={a.id}><td><b>{a.code}</b> {a.name}</td><td>{fmtDate(a.planned_start, false)} ← {fmtDate(a.planned_finish, false)}</td><td className="num">{a.p1.toFixed(0)}%</td><td className="num">{a.plan1.toFixed(0)}%</td><td>{a.responsible_id ? person(a.responsible_id) : trade(a.trade_id)?.name}</td></tr>)}</tbody></table>
          </section>
        )}

        <div className="cols-2">
          <section><h2>بدأت هذا الأسبوع</h2>{started.length ? <ul className="plain">{started.map((a) => <li key={a.id}><b>{a.code}</b> {a.name} <small className={a.actual_start > a.planned_start ? 'warn-t' : 'muted'}>({fmtDate(a.actual_start, false)}{a.actual_start > a.planned_start ? ` — متأخر ${diffDays(a.actual_start, a.planned_start)} يوم` : ''})</small></li>)}</ul> : <p className="muted">—</p>}</section>
          <section><h2>اكتملت هذا الأسبوع</h2>{finished.length ? <ul className="plain">{finished.map((a) => <li key={a.id}><b>{a.code}</b> {a.name}</li>)}</ul> : <p className="muted">—</p>}</section>
        </div>

        <div className="cols-2">
          <section>
            <h2>العمالة اليومية <small>متوسط {num(men.filter((x) => x.v).reduce((s, x) => s + x.v, 0) / Math.max(1, men.filter((x) => x.v).length))}</small></h2>
            {D.loading ? <Loading /> : <MiniBars data={men.map((x) => ({ v: x.v, label: fmtDate(x.d), short: dayName(x.d).slice(0, 3) }))} unit=" عامل" />}
          </section>
          <section>
            <h2>المهام</h2>
            <p>أُنجزت <b>{tDone.length}</b> مهمة · متأخرة <b className={tLate.length ? 'bad-t' : ''}>{tLate.length}</b></p>
            {tLate.length > 0 && <ul className="plain">{tLate.slice(0, 6).map((t) => <li key={t.id}>{t.title} <small className="muted">— {t.assignees.map(person).join('، ')} (استحقاق {fmtDate(t.due_date, false)})</small></li>)}</ul>}
          </section>
        </div>

        {issues.length > 0 && (
          <section><h2>المعوقات المسجلة في التقارير اليومية</h2>
            <ul className="plain">{issues.map((r) => <li key={r.id}><small className="muted">{dayName(r.report_date)} {fmtDate(r.report_date, false)} — {person(r.author_id)}:</small> {r.issues}</li>)}</ul></section>
        )}

        <section>
          <h2>خطة الأسبوع القادم <small>{fmtDate(nws, false)} — {fmtDate(nwe, false)}</small></h2>
          {!nextWeek.length ? <p className="muted">لا بنود مجدولة.</p> : (
            <table className="tbl"><thead><tr><th>البند</th><th>الفترة المخططة</th><th>الإنجاز الحالي</th><th>المطلوب بنهاية الأسبوع</th></tr></thead>
              <tbody>{nextWeek.map((a) => <tr key={a.id}><td><b>{a.code}</b> {a.name}</td><td>{fmtDate(a.planned_start, false)} ← {fmtDate(a.planned_finish, false)}</td><td className="num">{a.actual_pct.toFixed(0)}%</td><td className="num">{plannedPctAt(a.planned_start, a.planned_finish, nwe).toFixed(0)}%</td></tr>)}</tbody></table>
          )}
        </section>
        <footer className="sheet-f">أُعدّ آلياً من نظام متابعة التنفيذ — {fmtDate(todayStr())}. النسب محسوبة بالوزن النسبي للبنود ومن الإنجاز المعتمد فقط.</footer>
      </article>
    </div>
  )
}
