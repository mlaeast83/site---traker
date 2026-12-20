import { useEffect, useState } from 'react'
import { AppProvider, ProjectProvider, useApp, useProject, useRoute, go } from './lib/store'
import { sb } from './lib/supabase'
import { Icon, Loading, Avatar } from './components/ui'
import { Login, Onboard } from './pages/Login'
import { Portfolio } from './pages/Portfolio'
import { Dashboard } from './pages/Dashboard'
import { Schedule } from './pages/Schedule'
import { Tasks } from './pages/Tasks'
import { Reports } from './pages/Reports'
import { Weekly } from './pages/Weekly'
import { Revisions } from './pages/Revisions'
import { Team } from './pages/Team'
import { Notifications } from './pages/Notifications'
import { MyWork } from './pages/MyWork'
import { Approvals } from './pages/Approvals'
import { DailyLog } from './pages/DailyLog'
import { Health } from './pages/Health'
import { InstallButton } from './components/Install'
import { wipeLocal } from './lib/util'

function Revoked() {
  useEffect(() => { wipeLocal() }, [])
  return (
    <div className="boot">
      <div className="card" style={{ maxWidth: 440, textAlign: 'center', padding: '28px 24px' }}>
        <Icon n="shield" s={38} />
        <h2 style={{ margin: '12px 0 8px' }}>تم إيقاف وصولك</h2>
        <p style={{ color: 'var(--muted)', lineHeight: 1.7 }}>
          أُوقف حسابك في تطبيق متابعة التنفيذ ومُحيت نسخة التطبيق من هذا الجهاز.
          كل ما أدخلته محفوظ لدى الشركة. للاستفسار تواصل مع الإدارة.
        </p>
        <button className="btn primary" style={{ margintop: 8 }} onClick={async () => {
          try { await sb.auth.signOut() } catch { /* ignore */ }
          try { localStorage.clear() } catch { /* ignore */ }
          location.reload()
        }}>تسجيل الخروج</button>
      </div>
    </div>
  )
}

export default function App() {
  return <AppProvider><Gate /></AppProvider>
}

function Gate() {
  const { session, profile } = useApp()
  if (session === undefined) return <div className="boot"><Loading /></div>
  if (!session) return <Login />
  if (profile === null) return <div className="boot"><Loading /></div>
  if (profile && profile.active === false) return <Revoked />
  if (profile === false || !profile.full_name) return <Onboard />
  return <Shell />
}

const NAV = [
  ['dashboard', 'dash', 'لوحة المتابعة', 'dashboard.view'],
  ['mywork', 'helmet', 'مهامي اليوم', null],
  ['schedule', 'gantt', 'الجدول والبنود', null],
  ['tasks', 'tasks', 'المهام', null],
  ['reports', 'report', 'التقارير اليومية', null],
  ['approvals', 'check', 'بانتظار الاعتماد', 'progress.verify'],
  ['dailylog', 'report', 'سجل الإنجاز اليومي', 'dashboard.view'],
  ['weekly', 'week', 'التقرير الأسبوعي', 'dashboard.view'],
  ['revisions', 'rev', 'تعديلات الجدول', null],
  ['team', 'team', 'الفريق والصلاحيات', null],
]

function Shell() {
  const { parts } = useRoute()
  const { projects } = useApp()
  const [menu, setMenu] = useState(false)
  useEffect(() => setMenu(false), [parts.join('/')])

  // with a single project, the home address opens that project directly (no redirect needed)
  const pid = parts[0] === 'p' && parts[1] ? parts[1] : (!parts.length && projects.length === 1 ? projects[0].id : null)
  if (pid) {
    return (
      <ProjectProvider pid={pid} key={pid}>
        <Frame page={parts[2] || 'home'} menu={menu} setMenu={setMenu} />
      </ProjectProvider>
    )
  }
  return <Frame page={parts[0] || 'portfolio'} menu={menu} setMenu={setMenu} global />
}

function Frame({ page, menu, setMenu, global }) {
  const app = useApp()
  const prj = useProject()
  const { unread, profile, online, pending, projects } = app

  let body
  if (global) {
    body = page === 'notifications' ? <Notifications /> : page === 'health' ? <Health /> : <Portfolio />
  } else if (prj.loading) body = <Loading />
  else if (prj.error) body = <div className="page"><div className="card err">{prj.error}</div></div>
  else if (prj.missing) body = <div className="page"><div className="card">المشروع غير موجود أو لا تملك صلاحية الاطلاع عليه.</div></div>
  else {
    const home = prj.can('dashboard.view') ? 'dashboard' : 'mywork'
    const p = page === 'home' ? home : page
    body = {
      dashboard: <Dashboard />, mywork: <MyWork />, schedule: <Schedule />, tasks: <Tasks />, reports: <Reports />,
      weekly: <Weekly />, revisions: <Revisions />, team: <Team />, notifications: <Notifications />, approvals: <Approvals />, dailylog: <DailyLog />,
    }[p] || <Dashboard />
  }
  const cur = global ? page : (page === 'home' ? (prj.can?.('dashboard.view') ? 'dashboard' : 'mywork') : page)
  const nav = global ? [] : NAV.filter(([, , , perm]) => !perm || prj.can?.(perm))

  return (
    <div className="app">
      <aside className={'side' + (menu ? ' open' : '')}>
        <a className="brand" href="#/">
          <img src="./icon.svg" alt="" width="34" height="34" />
          <span><b>متابعة التنفيذ</b><small>شغف للإعمار</small></span>
        </a>
        {!global && prj.project && (
          <div className="side-proj">
            <small>المشروع</small>
            <select value={prj.pid} onChange={(e) => go(`#/p/${e.target.value}`)} aria-label="تبديل المشروع">
              {projects.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
            </select>
          </div>
        )}
        <nav>
          {global ? (
            <>
              <a href="#/" className={cur === 'portfolio' ? 'on' : ''}><Icon n="home" />كل المشاريع</a>
              {profile.is_super && <a href="#/health" className={cur === 'health' ? 'on' : ''}><Icon n="shield" />صحة النظام</a>}
            </>
          ) : (
            <>
              {nav.map(([k, ic, l]) => <a key={k} href={`#/p/${prj.pid}/${k}`} className={cur === k ? 'on' : ''}><Icon n={ic} />{l}</a>)}
              <a href="#/" className="sep"><Icon n="home" />كل المشاريع</a>
            </>
          )}
        </nav>
        <div className="side-foot">
          <div className="me"><Avatar name={profile.full_name} /><span><b>{profile.full_name}</b><small>{profile.is_super ? 'صلاحيات مطلقة' : (prj.myMember ? app.ref.roles.find((r) => r.code === prj.myMember.role)?.name : profile.job_title || '')}</small></span></div>
          <button className="icon-btn" onClick={() => sb.auth.signOut()} title="تسجيل الخروج" aria-label="تسجيل الخروج"><Icon n="out" /></button>
        </div>
      </aside>
      {menu && <div className="scrim" onClick={() => setMenu(false)} />}
      <div className="main">
        <header className="top">
          <button className="icon-btn only-m" onClick={() => setMenu(true)} aria-label="القائمة"><Icon n="menu" /></button>
          <div className="top-t">
            {!global && prj.project ? <><b>{prj.project.name}</b><small>{prj.project.code}</small></> : <b>شغف للإعمار — متابعة التنفيذ</b>}
          </div>
          <div className="top-a">
            <InstallButton />
            {(!online || pending > 0) && <span className={'net ' + (online ? 'sync' : 'off')}><Icon n="wifi" s={16} />{online ? `${pending} بانتظار المزامنة` : 'دون اتصال'}</span>}
            <a className="icon-btn bell" href={global || !prj.pid ? '#/notifications' : `#/p/${prj.pid}/notifications`} aria-label="الإشعارات">
              <Icon n="bell" />{unread > 0 && <em>{unread > 99 ? '99+' : unread}</em>}
            </a>
          </div>
        </header>
        <main>{body}</main>
        {!global && prj.project && (
          <nav className="bottom only-m">
            {[['home', 'dash', 'الرئيسية'], ['schedule', 'gantt', 'البنود'], ['tasks', 'tasks', 'المهام'], ['reports', 'report', 'التقارير']].map(([k, ic, l]) => (
              <a key={k} href={`#/p/${prj.pid}/${k === 'home' ? '' : k}`} className={(k === 'home' ? ['dashboard', 'mywork'].includes(cur) : cur === k) ? 'on' : ''}><Icon n={ic} /><span>{l}</span></a>
            ))}
          </nav>
        )}
      </div>
    </div>
  )
}
