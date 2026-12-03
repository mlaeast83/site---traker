import { useState } from 'react'
import { useApp, notifHref, toast } from '../lib/store'
import { sb, must, translateError } from '../lib/supabase'
import { ago } from '../lib/util'
import { Icon, Tabs, Empty, Loading, useAsync, Field } from '../components/ui'

const ICON = { late_start: 'clock', overdue: 'alert', behind: 'alert', stale: 'clock', upcoming: 'flag', task_assigned: 'tasks', task_overdue: 'clock', task_done: 'check', task_started: 'play', task_blocked: 'pause',
  report_missing: 'report', report_due: 'report', report_submitted: 'report', report_reviewed: 'report', progress_pending: 'ruler', progress_reviewed: 'check', activity_started: 'play', activity_completed: 'check',
  revision_pending: 'sign', revision_decided: 'sign', schedule_updated: 'rev', verify_late: 'clock', report_late: 'clock' }

const KINDS = [
  ['الجدول والبنود', [['overdue', 'تجاوز بند موعد انتهائه'], ['late_start', 'تأخر بدء بند'], ['behind', 'بند متأخر عن المخطط'], ['stale', 'بند لم يُحدَّث إنجازه'], ['upcoming', 'بند يبدأ خلال 3 أيام'], ['activity_started', 'بدء تنفيذ بند'], ['activity_completed', 'اكتمال بند']]],
  ['الإنجاز والاعتماد', [['progress_pending', 'إنجاز بانتظار الاعتماد'], ['verify_late', 'اعتماد متأخر أكثر من يومين'], ['progress_reviewed', 'اعتماد أو رفض إنجازي']]],
  ['المهام', [['task_assigned', 'مهمة جديدة'], ['task_overdue', 'مهمة متأخرة'], ['task_blocked', 'مهمة متوقفة'], ['task_started', 'بدء العمل على مهمة'], ['task_done', 'إنجاز مهمة']]],
  ['التقارير', [['report_missing', 'تقرير يومي لم يُرفع'], ['report_late', 'تقرير رُفع بعد الموعد'], ['report_submitted', 'تقارير يومية جديدة'], ['report_reviewed', 'مراجعة تقريري'], ['report_due', 'تذكير بموعد التقرير'], ['weekly_report', 'التقرير الأسبوعي (الخميس)']]],
  ['تعديلات الجدول', [['revision_pending', 'طلب تعديل بانتظار الاعتماد'], ['revision_decided', 'قرار على طلب تعديل'], ['schedule_updated', 'تحديث معتمد على الجدول']]],
]
const WA_DEFAULT = new Set(['overdue', 'task_overdue', 'report_missing', 'revision_pending', 'task_blocked'])

function ChannelPrefs({ profile, isSuper, save }) {
  const prefs = profile.notify_prefs || {}
  const val = (ch, k) => ch === 'email' ? prefs.email?.[k] ?? true : prefs.whatsapp?.[k] ?? WA_DEFAULT.has(k)
  const toggle = (ch, k) => save({ notify_prefs: { ...prefs, [ch]: { ...(prefs[ch] || {}), [k]: !val(ch, k) } } })
  const setAll = (ch, on) => save({ notify_prefs: { ...prefs, [ch]: Object.fromEntries(KINDS.flatMap(([, l]) => l.map(([k]) => [k, on]))) } })
  return (
    <section className="card">
      <h2>ماذا يصلني خارج التطبيق</h2>
      <p className="small muted">كل التنبيهات تظهر داخل التطبيق دائماً. هنا تختار أيّها يصلك أيضاً على البريد{isSuper ? ' والواتساب' : ''}، وتلغيه متى شئت.</p>
      <div className="tbl-wrap"><table className="users-tbl prefs">
        <thead><tr><th>نوع التنبيه</th><th>البريد<div className="row-a sm"><button className="link" onClick={() => setAll('email', true)}>الكل</button><button className="link" onClick={() => setAll('email', false)}>لا شيء</button></div></th>
          {isSuper && <th>واتساب<div className="row-a sm"><button className="link" onClick={() => setAll('whatsapp', true)}>الكل</button><button className="link" onClick={() => setAll('whatsapp', false)}>لا شيء</button></div></th>}</tr></thead>
        <tbody>{KINDS.map(([g, list]) => [
          <tr key={g} className="grp"><td colSpan={isSuper ? 3 : 2}><b>{g}</b></td></tr>,
          ...list.map(([k, label]) => (
            <tr key={k}><td>{label}</td>
              <td><label className="switch"><input type="checkbox" checked={val('email', k)} disabled={!profile.notify_email} onChange={() => toggle('email', k)} /><i /></label></td>
              {isSuper && <td>{k === 'weekly_report' ? <span className="muted small">بالبريد فقط</span> : <label className="switch"><input type="checkbox" checked={val('whatsapp', k)} disabled={!profile.notify_whatsapp} onChange={() => toggle('whatsapp', k)} /><i /></label>}</td>}
            </tr>)),
        ])}</tbody>
      </table></div>
    </section>
  )
}

export function Notifications() {
  const { projects, setUnread, pollNotifs, profile, setProfile, user, isSuper } = useApp()
  const [tab, setTab] = useState('unread')
  const N = useAsync(async () => {
    let q = sb.from('notifications').select('*').order('id', { ascending: false }).limit(200)
    if (tab === 'unread') q = q.is('read_at', null)
    return must(await q)
  }, [tab])
  const [perm, setPerm] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported')
  const [phone, setPhone] = useState(profile.whatsapp || profile.phone || '')

  const readAll = async () => { try { must(await sb.from('notifications').update({ read_at: new Date().toISOString() }).is('read_at', null)); setUnread(0); N.reload() } catch (e) { toast(translateError(e), 'bad') } }
  const open = async (n) => {
    if (!n.read_at) { await sb.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', n.id); pollNotifs() }
    location.hash = notifHref(n)
  }
  const enablePush = async () => {
    try { const p = await Notification.requestPermission(); setPerm(p); if (p === 'granted') toast('ستظهر الإشعارات على جهازك أثناء فتح التطبيق') } catch { setPerm('unsupported') }
  }
  const saveProfile = async (patch) => {
    try { const row = must(await sb.from('profiles').update(patch).eq('id', user.id).select().single()); setProfile(row); toast('حُفظ') } catch (e) { toast(translateError(e), 'bad') }
  }

  return (
    <div className="page narrow">
      <div className="page-h">
        <div><h1>الإشعارات والتنبيهات</h1><p className="muted">بدء البنود وانتهاؤها، التأخير، المهام الموزعة، التقارير والاعتمادات.</p></div>
        <div className="row-a"><Tabs value={tab} onChange={setTab} items={[['unread', 'غير المقروءة'], ['all', 'الكل']]} /><button className="btn ghost" onClick={readAll}><Icon n="check" />تعليم الكل كمقروء</button></div>
      </div>
      {N.loading ? <Loading /> : !N.data?.length ? <Empty icon="bell" title={tab === 'unread' ? 'لا إشعارات جديدة' : 'لا توجد إشعارات'} /> : (
        <ul className="nlist">
          {N.data.map((n) => (
            <li key={n.id} className={'sev-' + n.severity + (n.read_at ? ' read' : '')}>
              <button onClick={() => open(n)}>
                <span className="nic"><Icon n={ICON[n.kind] || 'bell'} s={18} /></span>
                <span className="nbody"><b>{n.title}</b>{n.body && <small>{n.body}</small>}<small className="muted">{projects.find((p) => p.id === n.project_id)?.code} · {ago(n.created_at)}</small></span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <section className="card">
        <h2>طرق وصول التنبيهات</h2>
        <div className="channels">
          <div className="ch"><Icon n="bell" /><span><b>داخل التطبيق</b><small>مفعّل دائماً — الجرس أعلى الشاشة</small></span><span className="badge ok">مفعّل</span></div>
          <div className="ch"><Icon n="eye" /><span><b>إشعارات الجهاز</b><small>تظهر على الهاتف أو الكمبيوتر أثناء فتح التطبيق أو تثبيته على الشاشة الرئيسية</small></span>
            {perm === 'granted' ? <span className="badge ok">مفعّل</span> : perm === 'unsupported' ? <span className="badge muted">غير مدعوم</span> : <button className="btn sm" onClick={enablePush}>تفعيل</button>}</div>
          {isSuper && <div className="ch"><Icon n="link" /><span><b>واتساب</b><small>{isSuper ? 'التنبيهات التي تختارها أدناه تصل على رقمك' : 'متاح لأصحاب الصلاحيات المطلقة'}</small></span>
            <label className="switch"><input type="checkbox" checked={profile.notify_whatsapp} onChange={(e) => saveProfile({ notify_whatsapp: e.target.checked })} /><i /></label></div>}
          <div className="ch"><Icon n="report" /><span><b>البريد الإلكتروني</b><small>{user.email}</small></span>
            <label className="switch"><input type="checkbox" checked={profile.notify_email} onChange={(e) => saveProfile({ notify_email: e.target.checked })} /><i /></label></div>
        </div>
        {isSuper && <div className="row-a"><Field label="رقم واتساب"><input dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+2189…" /></Field><button className="btn ghost" onClick={() => saveProfile({ whatsapp: phone, phone: profile.phone || phone })}>حفظ الرقم</button></div>}
      </section>
      <ChannelPrefs profile={profile} isSuper={isSuper} save={saveProfile} />
    </div>
  )
}
