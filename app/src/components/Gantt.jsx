import { Fragment } from 'react'
import { diffDays, addDays, monthLabel, todayStr, fmtShort, STATES } from '../lib/util'

/**
 * Gantt rows within a visible window [from, to].
 * Each row: thin baseline bar, current-plan bar coloured by trade, actual progress fill, state marker.
 */
export function Gantt({ groups, from, to, onOpen, trade }) {
  const span = Math.max(1, diffDays(to, from) + 1)
  const pos = (d) => (diffDays(d, from) / span) * 100
  const clip = (s, f) => {
    const a = Math.max(0, pos(s)), b = Math.min(100, pos(addDays(f, 1)))
    return b <= 0 || a >= 100 ? null : { left: `${a}%`, width: `${Math.max(0.6, b - a)}%` }
  }
  const today = todayStr()
  const months = []
  for (let d = from.slice(0, 8) + '01'; d <= to; d = addDays(d.slice(0, 8) + '28', 4).slice(0, 8) + '01') months.push(d)
  const showDays = span <= 45
  return (
    <div className="gantt">
      <div className="g-row g-head">
        <div className="g-name">البند</div>
        <div className="g-time" dir="ltr">
          {months.map((m) => { const st = clip(m < from ? from : m, addDays(addDays(m.slice(0, 8) + '28', 4).slice(0, 8) + '01', -1)); return st && <span key={m} className="g-month" style={st}>{monthLabel(m)}</span> })}
          {showDays && Array.from({ length: span }, (_, i) => addDays(from, i)).filter((d, i) => i % Math.ceil(span / 15) === 0).map((d) => <span key={d} className="g-day" style={{ left: `${pos(d)}%` }}>{fmtShort(d)}</span>)}
        </div>
      </div>
      <div className="g-body">
        {today >= from && today <= to && <div className="g-today" style={{ '--x': `${pos(today)}%` }}><span>اليوم</span></div>}
        {groups.map((g) => (
          <Fragment key={g.key}>
            {g.label && (
              <div className="g-row g-group">
                <div className="g-name"><b>{g.label}</b><small>{g.meta}</small></div>
                <div className="g-time" dir="ltr">{g.start && clip(g.start, g.finish) && <span className="g-sum" style={clip(g.start, g.finish)}><i style={{ width: `${g.actual}%` }} /></span>}</div>
              </div>
            )}
            {g.rows.map((a) => {
              const t = trade(a.trade_id)
              const plan = clip(a.planned_start, a.planned_finish)
              const base = a.baseline_start && (a.baseline_start !== a.planned_start || a.baseline_finish !== a.planned_finish) ? clip(a.baseline_start, a.baseline_finish) : null
              const act = a.actual_start ? clip(a.actual_start, a.actual_finish || (today < a.planned_finish ? today : today)) : null
              const st = STATES[a.state]
              return (
                <button type="button" key={a.id} className={'g-row g-act s-' + a.state} onClick={() => onOpen(a)}>
                  <div className="g-name">
                    <span className="g-code">{a.code}</span>
                    <span className="g-title">{a.name}</span>
                    <span className="g-meta"><i className="sdot" style={{ background: st.color }} />{st.label} · <b>{a.actual_pct.toFixed(0)}%</b><span className="muted"> / {a.planned_pct.toFixed(0)}%</span>
                      {a.pending_entries > 0 && <em className="pend">{a.pending_entries} بانتظار الاعتماد</em>}</span>
                  </div>
                  <div className="g-time" dir="ltr">
                    {base && <span className="g-base" style={base} title="الخط الأساسي" />}
                    {plan && (
                      <span className="g-bar" style={{ ...plan, '--c': t?.color || 'var(--brand)' }} title={`${a.planned_start} → ${a.planned_finish}`}>
                        <i style={{ width: `${a.actual_pct}%` }} />
                      </span>
                    )}
                    {act && <span className="g-actual" style={act} title="الفترة الفعلية" />}
                  </div>
                </button>
              )
            })}
          </Fragment>
        ))}
      </div>
    </div>
  )
}
