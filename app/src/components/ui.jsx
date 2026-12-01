import { useEffect, useRef, useState } from 'react'
import { signedUrl } from '../lib/supabase'

const P = {
  home: 'M3 11.5 12 4l9 7.5M5.5 9.5V20h13V9.5',
  dash: 'M4 13h6V4H4zM14 20h6v-9h-6zM14 4h6v4h-6zM4 20h6v-3H4z',
  gantt: 'M4 5h9M7 10h11M5 15h8M10 20h10',
  tasks: 'M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2',
  report: 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6',
  week: 'M4 6h16v14H4zM4 10h16M9 3v4M15 3v4M8 14h3v3H8z',
  rev: 'M4 7h11l-3-3M20 17H9l3 3M15 7l5 0M4 17h5',
  team: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.6-3.6 3.3-6 6.5-6s5.9 2.4 6.5 6M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14c2 .8 3.2 3 3.5 6',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0',
  plus: 'M12 5v14M5 12h14',
  x: 'M6 6l12 12M18 6 6 18',
  check: 'M5 12.5 10 17l9-10',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  out: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
  alert: 'M12 4 2.5 20h19zM12 10v4.5M12 17.5v.5',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
  cam: 'M4 8h3l2-3h6l2 3h3v11H4zM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  chev: 'M15 6l-6 6 6 6',
  chevL: 'M9 6l6 6-6 6',
  print: 'M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z',
  dl: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  up: 'M12 20V9M7 14l5-5 5 5M5 4h14',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
  sign: 'M3 18c3-1 4-6 6-6s1 5 3 5 2-4 4-4 2 3 5 3M3 21h18',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c.7-4 4-6.5 8-6.5s7.3 2.5 8 6.5',
  shield: 'M12 3 4 6v6c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V6z',
  wifi: 'M2 9a15 15 0 0 1 20 0M5.5 12.5a10 10 0 0 1 13 0M9 16a5 5 0 0 1 6 0M12 19.5h.01',
  menu: 'M4 7h16M4 12h16M4 17h16',
  filter: 'M4 5h16l-6 8v6l-4-2v-4z',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  play: 'M7 5v14l12-7z',
  pause: 'M8 5v14M16 5v14',
  ruler: 'M3 17 17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2',
  helmet: 'M3 17h18M5 17v-3a7 7 0 0 1 14 0v3M10 7.5V5h4v2.5',
  link: 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1',
}
export function Icon({ n, s = 20, w = 1.8, className = '' }) {
  return (
    <svg className={'ic ' + className} width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[n] || ''} />
    </svg>
  )
}

export const Badge = ({ tone = 'muted', children, dot }) => <span className={`badge ${tone}`}>{dot && <i />}{children}</span>

export function Ring({ value = 0, planned, size = 120, stroke = 11, label, sub, tone }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r
  const v = Math.max(0, Math.min(100, value)), pv = planned == null ? null : Math.max(0, Math.min(100, planned))
  const col = tone || (pv != null && v + 5 < pv ? 'var(--warn)' : 'var(--brand)')
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth={stroke} />
        {pv != null && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--plan)" strokeWidth={stroke}
          strokeDasharray={`${(pv / 100) * c} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} opacity=".55" />}
        <circle cx={size / 2} cy={size / 2} r={pv != null ? r - stroke / 2 - 1 : r} fill="none" stroke={col} strokeWidth={pv != null ? stroke - 4 : stroke} strokeLinecap="round"
          strokeDasharray={`${(v / 100) * c} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ transition: 'stroke-dasharray .8s ease' }} />
      </svg>
      <div className="ring-in">
        <b>{label ?? `${v.toFixed(0)}%`}</b>
        {sub && <small>{sub}</small>}
      </div>
    </div>
  )
}

/** Two-layer bar: planned (ghost) vs actual. */
export function DualBar({ actual = 0, planned = 0, h = 10 }) {
  const behind = actual + 5 < planned
  return (
    <div className="dbar" style={{ height: h }} title={`الفعلي ${actual.toFixed(0)}% — المخطط ${planned.toFixed(0)}%`}>
      <span className="pl" style={{ width: `${Math.min(100, planned)}%` }} />
      <span className={'ac' + (behind ? ' behind' : '')} style={{ width: `${Math.min(100, actual)}%` }} />
    </div>
  )
}

export function Modal({ title, onClose, children, wide, footer }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose()
    addEventListener('keydown', k)
    document.body.classList.add('noscroll')
    return () => { removeEventListener('keydown', k); document.body.classList.remove('noscroll') }
  }, [onClose])
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={'modal' + (wide ? ' wide' : '')} role="dialog" aria-modal="true" aria-label={title}>
        <header><h3>{title}</h3><button className="icon-btn" onClick={onClose} aria-label="إغلاق"><Icon n="x" /></button></header>
        <div className="modal-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  )
}

export function Drawer({ title, onClose, children, sub }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose()
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="overlay drawer-wrap" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={title}>
        <header><div><h3>{title}</h3>{sub && <p className="muted small">{sub}</p>}</div><button className="icon-btn" onClick={onClose} aria-label="إغلاق"><Icon n="x" /></button></header>
        <div className="drawer-body">{children}</div>
      </aside>
    </div>
  )
}

export function Field({ label, hint, children, wide }) {
  return <label className={'field' + (wide ? ' wide' : '')}><span>{label}</span>{children}{hint && <small className="muted">{hint}</small>}</label>
}

export function Empty({ icon = 'check', title, children }) {
  return <div className="empty"><Icon n={icon} s={30} /><b>{title}</b>{children && <p>{children}</p>}</div>
}

export function Loading({ text = 'جارٍ التحميل…' }) {
  return <div className="loading"><span className="spin" />{text}</div>
}

export function Tabs({ value, onChange, items }) {
  return (
    <div className="tabs" role="tablist">
      {items.map(([k, l, n]) => (
        <button key={k} role="tab" aria-selected={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>
          {l}{n != null && <em>{n}</em>}
        </button>
      ))}
    </div>
  )
}

export function Photo({ path, onClick }) {
  const [u, setU] = useState(null)
  useEffect(() => { let d = false; signedUrl(path).then((x) => !d && setU(x)); return () => { d = true } }, [path])
  return <button type="button" className="thumb" onClick={() => onClick?.(u)} style={u ? { backgroundImage: `url("${u}")` } : null} aria-label="صورة" />
}

export function PhotoPicker({ files, setFiles }) {
  const inp = useRef()
  return (
    <div className="photo-pick">
      {files.map((f, i) => (
        <span key={i} className="thumb" style={{ backgroundImage: `url("${URL.createObjectURL(f)}")` }}>
          <button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label="حذف"><Icon n="x" s={14} /></button>
        </span>
      ))}
      <button type="button" className="thumb add" onClick={() => inp.current.click()}><Icon n="cam" /><small>صورة</small></button>
      <input ref={inp} type="file" accept="image/*" capture="environment" multiple hidden onChange={(e) => { setFiles([...files, ...e.target.files]); e.target.value = '' }} />
    </div>
  )
}

export function Lightbox({ url, onClose }) {
  if (!url) return null
  return <div className="overlay lb" onClick={onClose}><img src={url} alt="" /></div>
}

export function Kpi({ label, value, sub, tone, icon }) {
  return (
    <div className={'kpi ' + (tone || '')}>
      <div className="kpi-top">{icon && <Icon n={icon} s={18} />}<span>{label}</span></div>
      <b>{value}</b>
      {sub && <small>{sub}</small>}
    </div>
  )
}

export function Avatar({ name = '', size = 30 }) {
  const ini = name.trim().split(/\s+/).slice(0, 2).map((x) => x[0]).join('')
  let h = 0; for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360
  return <span className="avatar" style={{ width: size, height: size, background: `hsl(${h} 45% 88%)`, color: `hsl(${h} 50% 28%)`, fontSize: size * 0.4 }}>{ini || '؟'}</span>
}

export function useAsync(fn, deps) {
  const [s, setS] = useState({ loading: true })
  const [v, setV] = useState(0)
  useEffect(() => {
    let d = false
    setS((x) => ({ ...x, loading: true }))
    fn().then((data) => !d && setS({ loading: false, data })).catch((e) => !d && setS({ loading: false, error: e.message }))
    return () => { d = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, v])
  return { ...s, reload: () => setV((x) => x + 1) }
}

export function Confirm({ text, onYes, onClose, yes = 'تأكيد', danger }) {
  return (
    <Modal title="تأكيد" onClose={onClose} footer={<>
      <button className="btn ghost" onClick={onClose}>إلغاء</button>
      <button className={'btn ' + (danger ? 'danger' : 'primary')} onClick={() => { onYes(); onClose() }}>{yes}</button>
    </>}><p>{text}</p></Modal>
  )
}
