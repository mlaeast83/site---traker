import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { sb, must, translateError } from './supabase'
import { queue, isOffline, isDuplicate, newTxId } from './util'

// Tables whose inserts carry a client idempotency key (see migration 011).
const IDEMPOTENT_INSERT = new Set(['progress_entries'])

const Ctx = createContext(null)
export const useApp = () => useContext(Ctx)

// ---------- hash router ----------
export function useRoute() {
  const [hash, setHash] = useState(location.hash || '#/')
  useEffect(() => {
    const on = () => setHash(location.hash || '#/')
    on() // catch any change that happened before this listener was attached
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  const parts = hash.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean)
  const query = Object.fromEntries(new URLSearchParams(hash.split('?')[1] || ''))
  return { parts, query, hash }
}
export const go = (to) => { location.hash = to }

// ---------- toasts ----------
let toastFn = () => {}
export const toast = (msg, tone = 'ok') => toastFn(msg, tone)

export function AppProvider({ children }) {
  const [session, setSession] = useState(undefined)
  const [profile, setProfile] = useState(null)
  const [projects, setProjects] = useState([])
  const [ref, setRef] = useState({ trades: [], roles: [], permissions: [], rolePerms: [] })
  const [toasts, setToasts] = useState([])
  const [unread, setUnread] = useState(0)
  const [online, setOnline] = useState(navigator.onLine)
  const [pending, setPending] = useState(queue.all().length)
  const lastNotif = useRef(null)

  toastFn = (msg, tone) => {
    const id = Math.random()
    setToasts((t) => [...t, { id, msg, tone }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200)
  }

  useEffect(() => {
    sb.auth.getSession().then(({ data }) => {
      setSession(data.session)
      // returning from an email confirmation link: drop the auth tokens from the address bar
      if (/access_token|error_description|type=signup/.test(location.hash)) history.replaceState(null, '', location.pathname + '#/')
    })
    const { data: sub } = sb.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => sub.subscription.unsubscribe()
  }, [])

  const loadBase = useCallback(async () => {
    if (!session) return
    try {
      const uid = session.user.id
      const [p, prj, tr, ro, pe, rp] = await Promise.all([
        sb.from('profiles').select('*').eq('id', uid).maybeSingle(),
        sb.from('projects').select('*').order('created_at'),
        sb.from('trades').select('*').order('id'),
        sb.from('roles').select('*').order('rank', { ascending: false }),
        sb.from('permissions').select('*'),
        sb.from('role_permissions').select('*'),
      ])
      setProfile(must(p) || false)
      setProjects(must(prj) || [])
      setRef({ trades: must(tr), roles: must(ro), permissions: must(pe), rolePerms: must(rp) })
      sb.rpc('run_checks_if_stale').then(() => {})
    } catch (e) {
      toast(translateError(e), 'bad')
      setProfile((x) => (x === null ? false : x))
    }
  }, [session])

  useEffect(() => { loadBase() }, [loadBase])

  // live offboarding: if this account is deactivated while in use, kick it within ~45s
  useEffect(() => {
    if (!session) return
    const t = setInterval(async () => {
      const { data } = await sb.from('profiles').select('active').eq('id', session.user.id).maybeSingle()
      if (data && data.active === false) setProfile((p) => (p && typeof p === 'object' ? { ...p, active: false } : p))
    }, 45000)
    return () => clearInterval(t)
  }, [session])

  // unread notifications + browser notifications for fresh ones
  const pollNotifs = useCallback(async () => {
    if (!session) return
    const { data, count } = await sb.from('notifications').select('id,title,body,link,project_id,created_at', { count: 'exact' })
      .is('read_at', null).order('id', { ascending: false }).limit(5)
    if (count == null) return
    setUnread(count)
    const newest = data?.[0]?.id
    if (lastNotif.current != null && newest && newest > lastNotif.current && 'Notification' in window && Notification.permission === 'granted') {
      for (const n of data.filter((x) => x.id > lastNotif.current).slice(0, 3)) {
        const url = location.pathname + notifHref(n)
        navigator.serviceWorker?.ready.then((reg) => reg.showNotification(n.title, { body: n.body || '', icon: 'icon-192.png', dir: 'rtl', lang: 'ar', data: { url }, tag: 'n' + n.id }))
          .catch(() => { try { new Notification(n.title, { body: n.body || '' }) } catch { /* ignore */ } })
      }
    }
    if (newest) lastNotif.current = Math.max(lastNotif.current || 0, newest)
  }, [session])
  useEffect(() => {
    if (!session) return
    pollNotifs()
    const t = setInterval(pollNotifs, 45000)
    return () => clearInterval(t)
  }, [session, pollNotifs])

  // offline queue flushing
  const flush = useCallback(async () => {
    const q = queue.all()
    if (!q.length || !navigator.onLine) { setPending(q.length); return }
    const left = []
    for (const item of q) {
      try {
        if (item.op === 'insert') must(await sb.from(item.table).insert(item.row))
        else if (item.op === 'upsert') must(await sb.from(item.table).upsert(item.row, { onConflict: item.onConflict }))
      } catch (e) {
        if (isOffline(e)) left.push(item)
        else if (isDuplicate(e)) { /* already saved on an earlier attempt — drop silently */ }
        else toast('تعذّر مزامنة إدخال محفوظ: ' + translateError(e), 'bad')
      }
    }
    queue.set(left); setPending(left.length)
    if (q.length !== left.length) toast(`تمت مزامنة ${q.length - left.length} إدخال محفوظ دون اتصال`)
  }, [])
  useEffect(() => {
    const up = () => { setOnline(true); flush() }
    const down = () => setOnline(false)
    addEventListener('online', up); addEventListener('offline', down)
    if (session) flush()
    return () => { removeEventListener('online', up); removeEventListener('offline', down) }
  }, [session, flush])

  /** Insert/upsert that falls back to the offline queue. */
  const write = useCallback(async (table, row, { op = 'insert', onConflict } = {}) => {
    // Attach a stable idempotency key before the first attempt, so a lost-response
    // replay from the offline queue can't create a duplicate (migration 011).
    const out = (op === 'insert' && IDEMPOTENT_INSERT.has(table) && !row.client_tx_id)
      ? { ...row, client_tx_id: newTxId() } : row
    try {
      const q = op === 'upsert' ? sb.from(table).upsert(out, { onConflict }) : sb.from(table).insert(out)
      return must(await q.select())
    } catch (e) {
      if (isOffline(e)) {
        queue.push({ table, row: out, op, onConflict }); setPending(queue.all().length)
        toast('لا يوجد اتصال — حُفظ الإدخال وسيُرسل تلقائياً عند عودة الشبكة', 'warn')
        return null
      }
      throw e
    }
  }, [])

  const value = useMemo(() => ({
    session, user: session?.user, profile, setProfile, projects, setProjects, ref, reloadBase: loadBase,
    unread, setUnread, pollNotifs, online, pending, write, isSuper: !!profile?.is_super,
  }), [session, profile, projects, ref, loadBase, unread, pollNotifs, online, pending, write])

  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.tone}`}>{t.msg}</div>)}
      </div>
    </Ctx.Provider>
  )
}

export function notifHref(n) {
  if (!n?.link) return n?.project_id ? `#/p/${n.project_id}` : '#/'
  const [kind, id] = n.link.replace('#', '').split('/')
  const p = n.project_id
  if (!p) return '#/'
  if (kind === 'activity') return `#/p/${p}/schedule?a=${id}`
  if (kind === 'task') return `#/p/${p}/tasks?t=${id}`
  if (kind === 'report') return `#/p/${p}/reports?r=${id}`
  if (kind === 'reports') return `#/p/${p}/reports`
  if (kind === 'revision') return `#/p/${p}/revisions?r=${id}`
  return `#/p/${p}`
}

// ---------- per-project data ----------
const PCtx = createContext(null)
export const useProject = () => useContext(PCtx) || {}

export function ProjectProvider({ pid, children }) {
  const { user, ref, isSuper } = useApp()
  const [state, setState] = useState({ loading: true })
  const [ver, setVer] = useState(0)

  useEffect(() => {
    let dead = false
    ;(async () => {
      try {
        const [p, w, a, e, m, perms, teams, tm] = await Promise.all([
          sb.from('projects').select('*').eq('id', pid).maybeSingle(),
          sb.from('wbs').select('*').eq('project_id', pid).order('sort'),
          sb.from('v_activities').select('*').eq('project_id', pid).order('sort'),
          sb.from('progress_entries').select('*').eq('project_id', pid).order('entry_date', { ascending: false }).limit(5000),
          sb.from('project_members').select('*').eq('project_id', pid),
          sb.rpc('my_perms', { p: pid }),
          sb.from('teams').select('*').eq('project_id', pid).order('created_at'),
          sb.from('team_members').select('*'),
        ])
        const members = must(m)
        const ids = members.map((x) => x.user_id)
        const profs = ids.length ? must(await sb.from('profiles').select('*').in('id', ids)) : []
        if (dead) return
        const project = must(p)
        if (!project) { setState({ loading: false, missing: true }); return }
        setState({
          loading: false, project, wbs: must(w), acts: must(a).map(normAct), entries: must(e),
          members: members.map((x) => ({ ...x, profile: profs.find((y) => y.id === x.user_id) || { full_name: '—' } })),
          perms: new Set(must(perms) || []), teams: must(teams), teamMembers: must(tm),
        })
      } catch (err) {
        if (!dead) setState({ loading: false, error: translateError(err) })
      }
    })()
    return () => { dead = true }
  }, [pid, ver])

  const reload = useCallback(() => setVer((v) => v + 1), [])
  // refresh permissions + data whenever the user returns to the app, so role/permission
  // changes and new approvals show up without a full re-login
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === 'visible') setVer((v) => v + 1) }
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('focus', onVis)
    return () => { document.removeEventListener('visibilitychange', onVis); window.removeEventListener('focus', onVis) }
  }, [])
  const can = useCallback((perm) => isSuper || state.perms?.has(perm), [state.perms, isSuper])
  const myMember = state.members?.find((m) => m.user_id === user?.id)
  const tradeOk = useCallback((tradeId) => isSuper || !myMember || !myMember.trades?.length || tradeId == null || myMember.trades.includes(tradeId), [isSuper, myMember])
  const canOnAct = useCallback((a, perm) => can(perm) && (a.responsible_id === user?.id || tradeOk(a.trade_id)), [can, tradeOk, user])
  const person = useCallback((id) => state.members?.find((m) => m.user_id === id)?.profile?.full_name || '—', [state.members])
  const trade = useCallback((id) => ref.trades.find((t) => t.id === id), [ref.trades])

  return <PCtx.Provider value={{ ...state, pid, reload, can, canOnAct, person, trade, myMember }}>{children}</PCtx.Provider>
}

function normAct(a) {
  return { ...a, weight: Number(a.weight || 0), actual_pct: Number(a.actual_pct || 0), planned_pct: Number(a.planned_pct || 0), variance: Number(a.variance || 0), planned_qty: a.planned_qty == null ? null : Number(a.planned_qty), qty_done: Number(a.qty_done || 0) }
}
