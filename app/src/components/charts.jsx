import { useEffect, useRef, useState } from 'react'
import { monthLabel, fmtDate, todayStr, diffDays, addDays } from '../lib/util'

function useSize() {
  const ref = useRef(null)
  const [w, setW] = useState(0)
  useEffect(() => {
    if (!ref.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)))
    ro.observe(ref.current)
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

/** S-curve: baseline (dashed), current plan, actual. Time runs left→right like every planning tool. */
export function SCurve({ data, height = 280 }) {
  const [ref, W] = useSize()
  const [hover, setHover] = useState(null)
  const today = todayStr()
  if (!data?.length) return <div ref={ref} className="fig" style={{ height }} />
  const pad = { l: 40, r: 14, t: 16, b: 30 }
  const w = Math.max(W, 280), h = height
  const t0 = data[0].d, t1 = data[data.length - 1].d, span = Math.max(1, diffDays(t1, t0))
  const x = (d) => pad.l + (diffDays(d, t0) / span) * (w - pad.l - pad.r)
  const y = (v) => pad.t + (1 - v / 100) * (h - pad.t - pad.b)
  const line = (k) => data.filter((p) => p[k] != null).map((p, i) => `${i ? 'L' : 'M'}${x(p.d).toFixed(1)},${y(p[k]).toFixed(1)}`).join('')
  const area = (() => { const pts = data.filter((p) => p.actual != null); if (!pts.length) return ''; return line('actual') + `L${x(pts[pts.length - 1].d)},${y(0)}L${x(pts[0].d)},${y(0)}Z` })()
  // month ticks
  const ticks = []
  for (let d = t0.slice(0, 8) + '01'; d <= t1; d = addDays(d.slice(0, 8) + '28', 4).slice(0, 8) + '01') if (d >= t0) ticks.push(d)
  const every = Math.ceil(ticks.length / Math.max(2, Math.floor((w - 60) / 64)))
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect()
    const px = e.clientX - r.left
    let best = null, bd = 1e9
    for (const p of data) { const dd = Math.abs(x(p.d) - px); if (dd < bd) { bd = dd; best = p } }
    setHover(best)
  }
  const tx = today >= t0 && today <= t1 ? x(today) : null
  return (
    <div ref={ref} className="fig scurve" style={{ height }} dir="ltr">
      {W > 0 && (
        <svg width={w} height={h} onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img" aria-label="منحنى S للإنجاز المخطط مقابل الفعلي">
          {[0, 25, 50, 75, 100].map((v) => (
            <g key={v}><line x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} className="grid" /><text x={pad.l - 8} y={y(v) + 4} textAnchor="end" className="tick">{v}%</text></g>
          ))}
          {ticks.map((d, i) => i % every === 0 && (
            <text key={d} x={x(d)} y={h - 8} textAnchor="middle" className="tick">{monthLabel(d)}</text>
          ))}
          {tx != null && <g><line x1={tx} x2={tx} y1={pad.t - 6} y2={h - pad.b} className="today" /><text x={tx} y={pad.t - 6} textAnchor="middle" className="tick today-l">اليوم</text></g>}
          <path d={area} className="a-area" />
          <path d={line('baseline')} className="l-base" />
          <path d={line('planned')} className="l-plan" />
          <path d={line('actual')} className="l-act" />
          {hover && (
            <g>
              <line x1={x(hover.d)} x2={x(hover.d)} y1={pad.t} y2={h - pad.b} className="hover" />
              {hover.actual != null && <circle cx={x(hover.d)} cy={y(hover.actual)} r="4.5" className="dot-act" />}
              <circle cx={x(hover.d)} cy={y(hover.planned)} r="4" className="dot-plan" />
            </g>
          )}
        </svg>
      )}
      {hover && (
        <div className="tip" style={{ left: Math.min(Math.max(x(hover.d) - 80, 4), w - 170), top: 8 }} dir="rtl">
          <b>{fmtDate(hover.d)}</b>
          <span><i className="k-plan" />المخطط الحالي {hover.planned.toFixed(1)}%</span>
          <span><i className="k-base" />الأساسي {hover.baseline.toFixed(1)}%</span>
          {hover.actual != null && <span><i className="k-act" />الفعلي {hover.actual.toFixed(1)}%</span>}
        </div>
      )}
    </div>
  )
}

/** Horizontal bars per group: planned ghost + actual. */
export function GroupBars({ rows }) {
  return (
    <div className="gbars">
      {rows.map((r) => {
        const behind = r.actual + 5 < r.planned
        return (
          <button key={r.key} className="gbar" onClick={r.onClick} type="button">
            <div className="gbar-h"><span className="gbar-name">{r.color && <i style={{ background: r.color }} />}{r.label}</span>
              <span className="gbar-v"><b className={behind ? 'warn-t' : ''}>{r.actual.toFixed(0)}%</b><small> / {r.planned.toFixed(0)}%</small></span></div>
            <div className="dbar"><span className="pl" style={{ width: `${r.planned}%` }} /><span className={'ac' + (behind ? ' behind' : '')} style={{ width: `${r.actual}%` }} /></div>
            {r.meta && <small className="muted">{r.meta}</small>}
          </button>
        )
      })}
    </div>
  )
}

/** Stacked status strip */
export function StatusStrip({ counts, states, total }) {
  return (
    <div className="strip" role="img" aria-label="توزيع حالات البنود">
      {Object.entries(states).map(([k, s]) => counts[k] ? <span key={k} style={{ flex: counts[k], background: s.color }} title={`${s.label}: ${counts[k]}`} /> : null)}
      {!total && <span style={{ flex: 1, background: 'var(--line)' }} />}
    </div>
  )
}

/** Small bar chart (vertical) for daily manpower etc. */
export function MiniBars({ data, height = 120, unit = '' }) {
  const [ref, W] = useSize()
  const max = Math.max(1, ...data.map((d) => d.v))
  const bw = data.length ? Math.max(4, (W - 8) / data.length - 4) : 0
  return (
    <div ref={ref} className="fig" style={{ height }} dir="ltr">
      {W > 0 && (
        <svg width={W} height={height}>
          {data.map((d, i) => {
            const bh = (d.v / max) * (height - 30)
            const x = 4 + i * (bw + 4)
            return (
              <g key={i}>
                <rect x={x} y={height - 18 - bh} width={bw} height={Math.max(bh, d.v ? 2 : 0)} rx="3" className={d.hl ? 'mb hl' : 'mb'}><title>{d.label}: {d.v}{unit}</title></rect>
                {data.length <= 14 && <text x={x + bw / 2} y={height - 4} textAnchor="middle" className="tick">{d.short}</text>}
                {d.v > 0 && bw > 16 && <text x={x + bw / 2} y={height - 22 - bh} textAnchor="middle" className="tick">{d.v}</text>}
              </g>
            )
          })}
        </svg>
      )}
    </div>
  )
}
