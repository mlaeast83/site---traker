import { useState, useEffect } from 'react'
import { ago, passwordIssue } from '../lib/util'
import { useProject, useApp, toast } from '../lib/store'
import { sb, must, translateError, callAdmin } from '../lib/supabase'
import { Icon, Badge, Tabs, Modal, Field, Avatar, Empty } from '../components/ui'
import { ShareRow, inviteText } from '../components/Install'

export function Team() {
  const { can } = useProject()
  const { isSuper } = useApp()
  const [tab, setTab] = useState('members')
  const items = [['members', 'الأعضاء'], ...(isSuper ? [['users', 'كل المستخدمين']] : []), ['teams', 'فرق العمل'], ['perms', 'مصفوفة الصلاحيات'], ...(can('project.manage') ? [['settings', 'إعدادات المشروع']] : [])]
  return (
    <div className="page">
      <div className="page-h">
        <div><h1>الفريق والصلاحيات</h1><p className="muted">كل شخص يرى ويُدخل ما يخصه فقط حسب دوره وتخصصه — والصلاحيات المطلقة لأشخاص محددين.</p></div>
        <Tabs value={tab} onChange={setTab} items={items} />
      </div>
      {tab === 'members' && <Members />}
      {tab === 'users' && isSuper && <Users />}
      {tab === 'teams' && <Teams />}
      {tab === 'perms' && <Matrix editable={isSuper} />}
      {tab === 'settings' && <Settings />}
    </div>
  )
}

function Members() {
  const { members, pid, can, reload, trade } = useProject()
  const { ref, user, isSuper } = useApp()
  const [adding, setAdding] = useState(false)
  const [edit, setEdit] = useState(null)
  const [invite, setInvite] = useState(null)
  const manage = can('members.manage')
  const sorted = [...members].sort((a, b) => (ref.roles.find((r) => r.code === b.role)?.rank || 0) - (ref.roles.find((r) => r.code === a.role)?.rank || 0))
  return (
    <>
      <div className="row-a end">
        <button className="btn" onClick={() => setInvite({})}><Icon n="link" />مشاركة رابط التطبيق</button>
        {manage && <button className="btn primary" onClick={() => setAdding(true)}><Icon n="plus" />إضافة عضو</button>}
      </div>
      <div className="members">
        {sorted.map((m) => (
          <article key={m.user_id} className="member">
            <Avatar name={m.profile.full_name} size={44} />
            <div className="mb-body">
              <b>{m.profile.full_name}{m.profile.is_super && <Badge tone="brand">صلاحيات مطلقة</Badge>}{m.profile.active === false && <Badge tone="bad">موقوف</Badge>}</b>
              <small>{ref.roles.find((r) => r.code === m.role)?.name}{m.profile.job_title ? ` · ${m.profile.job_title}` : ''}</small>
              <div className="pills sm">{m.trades?.length ? m.trades.map((t) => <span key={t} style={{ '--c': trade(t)?.color }}>{trade(t)?.name}</span>) : <span>كل التخصصات</span>}{m.daily_report_required && <span className="warn">يلزمه تقرير يومي</span>}</div>
              {m.profile.phone && <small dir="ltr" className="phone"><a href={`tel:${m.profile.phone}`}>{m.profile.phone}</a> · <a href={/android|iphone|ipad|mobile/i.test(navigator.userAgent) ? `https://wa.me/${m.profile.phone.replace(/\D/g, '')}` : `whatsapp://send?phone=${m.profile.phone.replace(/\D/g, '')}`} rel="noreferrer">واتساب</a></small>}
            </div>
            <div className="mb-act">
              <button className="icon-btn" onClick={() => setInvite({ name: m.profile.full_name, phone: m.profile.whatsapp || m.profile.phone, role: ref.roles.find((r) => r.code === m.role)?.name })} aria-label="إرسال الرابط" title="إرسال رابط التطبيق"><Icon n="link" /></button>
              {manage && m.user_id !== user.id && <button className="icon-btn" onClick={() => setEdit(m)} aria-label="تعديل"><Icon n="edit" /></button>}
            </div>
          </article>
        ))}
      </div>
      {adding && <MemberForm onClose={() => setAdding(false)} onDone={(inv) => { setAdding(false); reload(); if (inv) setInvite(inv) }} pid={pid} isSuper={isSuper} />}
      {invite && (
        <Modal title={invite.email ? 'أُنشئ الحساب — أرسل الدعوة الآن' : 'إرسال رابط التطبيق'} onClose={() => setInvite(null)}>
          <p className="small muted">{invite.email ? 'كلمة المرور المؤقتة لا تُعرض مرة أخرى بعد إغلاق هذه النافذة — أرسلها الآن.' : 'يفتح واتساب برسالة جاهزة فيها الرابط وطريقة تثبيت التطبيق على الهاتف.'}</p>
          <pre className="invite-text">{inviteText(invite)}</pre>
          <ShareRow text={inviteText(invite)} phone={invite.phone} />
        </Modal>
      )}
      {edit && <MemberForm m={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload() }} pid={pid} isSuper={isSuper} />}
    </>
  )
}

function MemberForm({ m, onClose, onDone, pid, isSuper }) {
  const { ref } = useApp()
  const [f, setF] = useState(m ? { role: m.role, trades: m.trades || [], daily_report_required: m.daily_report_required, full_name: m.profile.full_name || '', phone: m.profile.phone || '', whatsapp: m.profile.whatsapp || '', job_title: m.profile.job_title || '' } : {
    email: '', password: Math.random().toString(36).slice(2, 6) + 'Sh' + Math.floor(1000 + Math.random() * 9000), full_name: '', phone: '', job_title: '', role: 'site_engineer', trades: [], daily_report_required: true,
  })
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }))
  const toggleTrade = (id) => set('trades', f.trades.includes(id) ? f.trades.filter((x) => x !== id) : [...f.trades, id])
  const roles = ref.roles.filter((r) => isSuper || r.code !== 'admin')
  const save = async () => {
    setBusy(true)
    try {
      if (m) {
        must(await sb.from('project_members').update({ role: f.role, trades: f.trades, daily_report_required: f.daily_report_required }).eq('project_id', pid).eq('user_id', m.user_id))
        const p = m.profile
        if (f.full_name !== (p.full_name || '') || f.phone !== (p.phone || '') || f.whatsapp !== (p.whatsapp || '') || f.job_title !== (p.job_title || ''))
          await callAdmin({ action: 'update_user', project_id: pid, user_id: m.user_id, full_name: f.full_name.trim(), phone: f.phone.trim(), whatsapp: f.whatsapp.trim(), job_title: f.job_title.trim() })
        toast('حُفظت بيانات العضو')
      } else {
        const issue = passwordIssue(f.password)
        if (issue) { toast(issue, 'bad'); setBusy(false); return }
        const out = await callAdmin({ action: 'create_user', project_id: pid, ...f })
        toast(out.existed ? 'الحساب موجود مسبقاً وأُضيف للمشروع' : 'أُنشئ الحساب وأُضيف للمشروع')
        onDone({ name: f.full_name, email: f.email.trim().toLowerCase(), password: out.existed ? null : f.password, phone: f.phone, role: roleObj?.name })
        return
      }
      onDone()
    } catch (e) { toast(translateError(e), 'bad') } finally { setBusy(false) }
  }
  const remove = async () => {
    try { must(await sb.from('project_members').delete().eq('project_id', pid).eq('user_id', m.user_id)); toast('أُزيل العضو من المشروع'); onDone() } catch (e) { toast(translateError(e), 'bad') }
  }
  const reset = async () => {
    const issue = passwordIssue(pw)
    if (issue) return toast(issue, 'bad')
    try { await callAdmin({ action: 'reset_password', project_id: pid, user_id: m.user_id, password: pw }); toast('تم تعيين كلمة المرور الجديدة'); setPw('') } catch (e) { toast(translateError(e), 'bad') }
  }
  const suspend = async (active) => { try { await callAdmin({ action: 'set_status', user_id: m.user_id, active }); toast(active ? 'أُعيد تفعيل الحساب' : 'أُوقف الحساب'); onDone() } catch (e) { toast(translateError(e), 'bad') } }
  const roleObj = ref.roles.find((r) => r.code === f.role)
  const perms = ref.rolePerms.filter((x) => x.role === f.role).map((x) => ref.permissions.find((p) => p.code === x.perm)?.name)
  return (
    <Modal title={m ? `تعديل ${m.profile.full_name}` : 'إضافة عضو للمشروع'} onClose={onClose} wide footer={<>
      {m && <button className="btn ghost danger-t" onClick={remove}>إزالة من المشروع</button>}
      <button className="btn ghost" onClick={onClose}>إلغاء</button><button className="btn primary" disabled={busy} onClick={save}>{m ? 'حفظ' : 'إنشاء الحساب'}</button></>}>
      <div className="form-grid">
        {!m && <>
          <Field label="الاسم الكامل"><input value={f.full_name} onChange={(e) => set('full_name', e.target.value)} /></Field>
          <Field label="البريد الإلكتروني (اسم الدخول)"><input type="email" dir="ltr" value={f.email} onChange={(e) => set('email', e.target.value)} /></Field>
          <Field label="كلمة المرور المؤقتة" hint="أرسلها للعضو، ويمكنه تغييرها لاحقاً"><input dir="ltr" value={f.password} onChange={(e) => set('password', e.target.value)} /></Field>
          <Field label="الهاتف / واتساب"><input dir="ltr" value={f.phone} onChange={(e) => set('phone', e.target.value)} placeholder="+2189…" /></Field>
          <Field label="المسمى الوظيفي"><input value={f.job_title} onChange={(e) => set('job_title', e.target.value)} /></Field>
        </>}
        {m && <>
          <Field label="الاسم الكامل"><input value={f.full_name} onChange={(e) => set('full_name', e.target.value)} /></Field>
          <Field label="المسمى الوظيفي"><input value={f.job_title} onChange={(e) => set('job_title', e.target.value)} /></Field>
          <Field label="الهاتف"><input dir="ltr" value={f.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
          <Field label="واتساب"><input dir="ltr" value={f.whatsapp} onChange={(e) => set('whatsapp', e.target.value)} /></Field>
        </>}
        <Field label="الدور في المشروع"><select value={f.role} onChange={(e) => set('role', e.target.value)}>{roles.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}</select></Field>
        <div className="field wide"><span>صلاحيات «{roleObj?.name}»</span><div className="pills sm">{perms.map((p) => <span key={p}>{p}</span>)}</div></div>
        <div className="field wide"><span>التخصصات التي يعمل عليها (بدون اختيار = كل التخصصات)</span>
          <div className="pills pick">{ref.trades.map((t) => <button type="button" key={t.id} className={f.trades.includes(t.id) ? 'on' : ''} style={{ '--c': t.color }} onClick={() => toggleTrade(t.id)}>{t.name}</button>)}</div></div>
        <label className="check wide"><input type="checkbox" checked={f.daily_report_required} onChange={(e) => set('daily_report_required', e.target.checked)} /><span>يلزمه رفع تقرير يومي (ينبَّه هو والإدارة عند التأخر)</span></label>
        {m && <div className="wide sub-sec"><h4>الحساب</h4><div className="row-a"><input dir="ltr" placeholder="كلمة مرور جديدة (8 أحرف+)" value={pw} onChange={(e) => setPw(e.target.value)} /><button className="btn ghost" disabled={pw.length < 8} onClick={reset}>تعيين كلمة المرور</button>
          {isSuper && <button className="btn ghost" onClick={() => suspend(m.profile.active === false)}>{m.profile.active === false ? 'إعادة التفعيل' : 'إيقاف الحساب'}</button>}</div></div>}
      </div>
    </Modal>
  )
}

function Teams() {
  const { teams, teamMembers, members, pid, can, reload, person, trade } = useProject()
  const { ref } = useApp()
  const [edit, setEdit] = useState(null)
  const manage = can('members.manage') || can('tasks.assign')
  return (
    <>
      {manage && <div className="row-a end"><button className="btn primary" onClick={() => setEdit({})}><Icon n="plus" />فريق جديد</button></div>}
      {!teams.length ? <Empty icon="team" title="لا توجد فرق بعد">أنشئ فرقاً (مثل: فريق النجارة، فريق الكهرباء، فريق المتابعة) لتوزيع المهام دفعة واحدة ومتابعتها من قائد الفريق.</Empty> : (
        <div className="members">
          {teams.map((t) => {
            const mem = teamMembers.filter((x) => x.team_id === t.id)
            return (
              <article key={t.id} className="member team" style={{ '--c': trade(t.trade_id)?.color }}>
                <div className="mb-body"><b>{t.name}</b><small>{trade(t.trade_id)?.name || 'متعدد التخصصات'} · القائد: {t.lead_id ? person(t.lead_id) : '—'}</small>
                  <div className="avs">{mem.map((x) => <Avatar key={x.user_id} name={person(x.user_id)} size={26} />)}<small>{mem.length} أعضاء</small></div></div>
                {manage && <button className="icon-btn" onClick={() => setEdit(t)} aria-label="تعديل"><Icon n="edit" /></button>}
              </article>
            )
          })}
        </div>
      )}
      {edit && <TeamForm t={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload() }} members={members} ref_={ref} pid={pid} current={teamMembers.filter((x) => x.team_id === edit.id).map((x) => x.user_id)} />}
    </>
  )
}

function TeamForm({ t, onClose, onDone, members, ref_, pid, current }) {
  const [f, setF] = useState({ name: t.name || '', trade_id: t.trade_id ?? '', lead_id: t.lead_id || '' })
  const [sel, setSel] = useState(current)
  const save = async () => {
    try {
      const row = { project_id: pid, name: f.name, trade_id: f.trade_id === '' ? null : Number(f.trade_id), lead_id: f.lead_id || null }
      const team = t.id ? must(await sb.from('teams').update(row).eq('id', t.id).select().single()) : must(await sb.from('teams').insert(row).select().single())
      must(await sb.from('team_members').delete().eq('team_id', team.id))
      if (sel.length) must(await sb.from('team_members').insert(sel.map((u) => ({ team_id: team.id, user_id: u }))))
      toast('حُفظ الفريق'); onDone()
    } catch (e) { toast(translateError(e), 'bad') }
  }
  const del = async () => { try { must(await sb.from('teams').delete().eq('id', t.id)); onDone() } catch (e) { toast(translateError(e), 'bad') } }
  return (
    <Modal title={t.id ? 'تعديل الفريق' : 'فريق جديد'} onClose={onClose} footer={<>{t.id && <button className="btn ghost danger-t" onClick={del}>حذف</button>}<button className="btn primary" onClick={save}>حفظ</button></>}>
      <div className="form-grid">
        <Field label="اسم الفريق" wide><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="التخصص"><select value={f.trade_id} onChange={(e) => setF({ ...f, trade_id: e.target.value })}><option value="">متعدد</option>{ref_.trades.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <Field label="قائد الفريق (يتابع مهام الفريق)"><select value={f.lead_id} onChange={(e) => setF({ ...f, lead_id: e.target.value })}><option value="">—</option>{members.map((m) => <option key={m.user_id} value={m.user_id}>{m.profile.full_name}</option>)}</select></Field>
        <div className="field wide"><span>الأعضاء</span><div className="people">{members.map((m) => (
          <label key={m.user_id} className={'person' + (sel.includes(m.user_id) ? ' on' : '')}><input type="checkbox" checked={sel.includes(m.user_id)} onChange={() => setSel(sel.includes(m.user_id) ? sel.filter((x) => x !== m.user_id) : [...sel, m.user_id])} /><Avatar name={m.profile.full_name} size={26} /><span><b>{m.profile.full_name}</b></span></label>
        ))}</div></div>
      </div>
    </Modal>
  )
}

function Matrix({ editable }) {
  const { ref, reloadBase } = useApp()
  const groups = [...new Set(ref.permissions.map((p) => p.grp))]
  const has = (r, p) => r === 'admin' || ref.rolePerms.some((x) => x.role === r && x.perm === p)
  const toggle = async (r, p) => {
    if (!editable || r === 'admin') return
    try {
      if (has(r, p)) must(await sb.from('role_permissions').delete().eq('role', r).eq('perm', p))
      else must(await sb.from('role_permissions').insert({ role: r, perm: p }))
      await reloadBase()
    } catch (e) { toast(translateError(e), 'bad') }
  }
  return (
    <div className="card scroll">
      <table className="matrix">
        <thead><tr><th>الصلاحية</th>{ref.roles.map((r) => <th key={r.code}><span>{r.name}</span></th>)}</tr></thead>
        <tbody>
          {groups.map((g) => [
            <tr key={g} className="mg"><th colSpan={ref.roles.length + 1}>{g}</th></tr>,
            ...ref.permissions.filter((p) => p.grp === g).map((p) => (
              <tr key={p.code}><th>{p.name}</th>{ref.roles.map((r) => (
                <td key={r.code}><button className={'cell' + (has(r.code, p.code) ? ' on' : '')} disabled={!editable || r.code === 'admin'} onClick={() => toggle(r.code, p.code)} aria-label={`${p.name} — ${r.name}`}>{has(r.code, p.code) ? <Icon n="check" s={16} w={2.4} /> : ''}</button></td>
              ))}</tr>
            )),
          ])}
        </tbody>
      </table>
      <p className="small muted">{editable ? 'اضغط أي خانة لمنح أو سحب الصلاحية من الدور في كل المشاريع.' : 'تعديل المصفوفة متاح لأصحاب الصلاحيات المطلقة فقط.'} صلاحيات الإدخال والاعتماد مقيدة أيضاً بتخصصات كل عضو.</p>
    </div>
  )
}

function Settings() {
  const { project, reload } = useProject()
  const { reloadBase } = useApp()
  const [f, setF] = useState({ ...project })
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const save = async () => {
    try {
      must(await sb.from('projects').update({ name: f.name, code: f.code, client: f.client, consultant: f.consultant, location: f.location, status: f.status, require_verification: f.require_verification, report_due_hour: Number(f.report_due_hour), behind_threshold: Number(f.behind_threshold), color: f.color }).eq('id', project.id))
      toast('حُفظت الإعدادات'); reload(); reloadBase()
    } catch (e) { toast(translateError(e), 'bad') }
  }
  return (
    <div className="card form-grid">
      <Field label="اسم المشروع" wide><input value={f.name} onChange={set('name')} /></Field>
      <Field label="الرمز"><input value={f.code} onChange={set('code')} /></Field>
      <Field label="الحالة"><select value={f.status} onChange={set('status')}><option value="planning">تخطيط</option><option value="active">قيد التنفيذ</option><option value="on_hold">متوقف</option><option value="completed">منتهٍ</option></select></Field>
      <Field label="المالك"><input value={f.client || ''} onChange={set('client')} /></Field>
      <Field label="المكتب الاستشاري"><input value={f.consultant || ''} onChange={set('consultant')} /></Field>
      <Field label="الموقع"><input value={f.location || ''} onChange={set('location')} /></Field>
      <Field label="لون المشروع"><input type="color" value={f.color} onChange={set('color')} /></Field>
      <Field label="موعد رفع التقرير اليومي (الساعة)"><input type="number" min="8" max="23" value={f.report_due_hour} onChange={set('report_due_hour')} /></Field>
      <Field label="حدّ التنبيه بالتأخر (نقاط مئوية)" hint="ينبّه عندما يتأخر البند عن مخططه بأكثر من هذا الفرق"><input type="number" min="1" max="50" value={f.behind_threshold} onChange={set('behind_threshold')} /></Field>
      <label className="check wide"><input type="checkbox" checked={f.require_verification} onChange={set('require_verification')} /><span>إدخالات المشرفين ورؤساء العمال تحتاج اعتماد مهندس الموقع أو الجودة قبل احتسابها</span></label>
      <div className="wide"><button className="btn primary" onClick={save}>حفظ الإعدادات</button></div>
    </div>
  )
}

function Users() {
  const { projects, ref, user } = useApp()
  const [list, setList] = useState(null)
  const [q, setQ] = useState('')
  const [edit, setEdit] = useState(null)
  const load = async () => { try { const out = await callAdmin({ action: 'list_users' }); setList(out.users || []) } catch (e) { toast(translateError(e), 'bad'); setList([]) } }
  useEffect(() => { load() }, [])
  if (!list) return <p className="muted">جارٍ تحميل المستخدمين…</p>
  const pname = (id) => projects.find((p) => p.id === id)?.code || projects.find((p) => p.id === id)?.name || '—'
  const rname = (c) => ref.roles.find((r) => r.code === c)?.name || c
  const shown = list.filter((u) => !q || [u.full_name, u.email, u.phone, u.job_title].some((x) => (x || '').toLowerCase().includes(q.toLowerCase())))
  return (
    <>
      <div className="row-a"><input placeholder="بحث بالاسم أو البريد أو الهاتف" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 340 }} /><span className="muted small">{list.length} مستخدم</span></div>
      <div className="tbl-wrap"><table className="users-tbl">
        <thead><tr><th>الاسم</th><th>البريد</th><th>الهاتف</th><th>المشاريع والأدوار</th><th>آخر دخول</th><th></th></tr></thead>
        <tbody>{shown.map((u) => (
          <tr key={u.id} className={u.active === false ? 'off' : ''}>
            <td><b>{u.full_name}</b>{u.is_super && <Badge tone="brand">مطلقة</Badge>}{u.active === false && <Badge tone="bad">موقوف</Badge>}{u.job_title && <div className="small muted">{u.job_title}</div>}</td>
            <td dir="ltr">{u.email}</td>
            <td dir="ltr">{u.phone || '—'}</td>
            <td className="small">{u.memberships.length ? u.memberships.map((m) => `${pname(m.project_id)}: ${rname(m.role)}`).join(' · ') : '—'}</td>
            <td className="small">{u.last_sign_in_at ? ago(u.last_sign_in_at) : 'لم يدخل بعد'}</td>
            <td><button className="icon-btn" onClick={() => setEdit(u)} aria-label="تعديل"><Icon n="edit" /></button></td>
          </tr>))}</tbody>
      </table></div>
      {edit && <UserForm u={edit} self={edit.id === user.id} onClose={() => setEdit(null)} onDone={() => { setEdit(null); load() }} />}
    </>
  )
}

function UserForm({ u, self, onClose, onDone }) {
  const [f, setF] = useState({ full_name: u.full_name || '', email: u.email || '', phone: u.phone || '', whatsapp: u.whatsapp || '', job_title: u.job_title || '', password: '' })
  const [busy, setBusy] = useState(false)
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }))
  const save = async () => {
    if (f.password) { const issue = passwordIssue(f.password); if (issue) return toast(issue, 'bad') }
    setBusy(true)
    try {
      const body = { action: 'update_user', user_id: u.id, full_name: f.full_name.trim(), phone: f.phone.trim(), whatsapp: f.whatsapp.trim(), job_title: f.job_title.trim() }
      if (f.email.trim().toLowerCase() !== (u.email || '')) body.email = f.email.trim()
      if (f.password) body.password = f.password
      await callAdmin(body)
      toast(f.password ? 'حُفظت البيانات وغُيّرت كلمة المرور' : 'حُفظت البيانات')
      onDone()
    } catch (e) { toast(translateError(e), 'bad') } finally { setBusy(false) }
  }
  const status = async (patch, msg) => { try { await callAdmin({ action: 'set_status', user_id: u.id, ...patch }); toast(msg); onDone() } catch (e) { toast(translateError(e), 'bad') } }
  const offboard = async (ban) => {
    if (!confirm(ban
      ? `فصل ${u.full_name} وحظره من كل الأنظمة نهائياً؟\n\nسيفقد الدخول فوراً، وتُمحى نسخة التطبيق من جهازه. كل ما أدخله من بيانات يبقى محفوظاً في النظام.`
      : `فصل ${u.full_name} من التطبيق؟\n\nسيفقد الدخول فوراً، وتُمحى نسخة التطبيق من جهازه وتُزال عضويّته من المشاريع. كل ما أدخله من بيانات يبقى محفوظاً في النظام.`)) return
    try { await callAdmin({ action: 'offboard_user', user_id: u.id, ban }); toast('فُصل الموظف — بياناته محفوظة'); onDone() } catch (e) { toast(translateError(e), 'bad') }
  }
  return (
    <Modal title={`تعديل حساب ${u.full_name}`} onClose={onClose} wide footer={<>
      <button className="btn ghost" onClick={onClose}>إلغاء</button><button className="btn primary" disabled={busy} onClick={save}>حفظ</button></>}>
      <div className="form-grid">
        <Field label="الاسم الكامل"><input value={f.full_name} onChange={(e) => set('full_name', e.target.value)} /></Field>
        <Field label="البريد الإلكتروني (اسم الدخول)"><input type="email" dir="ltr" value={f.email} onChange={(e) => set('email', e.target.value)} /></Field>
        <Field label="الهاتف"><input dir="ltr" value={f.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
        <Field label="واتساب"><input dir="ltr" value={f.whatsapp} onChange={(e) => set('whatsapp', e.target.value)} /></Field>
        <Field label="المسمى الوظيفي"><input value={f.job_title} onChange={(e) => set('job_title', e.target.value)} /></Field>
        <Field label="كلمة مرور جديدة" hint="اتركها فارغة إن لم ترد تغييرها — 8 أحرف على الأقل"><input dir="ltr" value={f.password} onChange={(e) => set('password', e.target.value)} autoComplete="new-password" /></Field>
        {!self && <div className="wide sub-sec"><h4>حالة الحساب</h4><div className="row-a">
          <button className="btn ghost" onClick={() => status({ active: u.active === false }, u.active === false ? 'أُعيد تفعيل الحساب' : 'أُوقف الحساب')}>{u.active === false ? 'إعادة التفعيل' : 'إيقاف الحساب'}</button>
          <button className="btn ghost" onClick={() => status({ is_super: !u.is_super }, u.is_super ? 'سُحبت الصلاحيات المطلقة' : 'مُنحت الصلاحيات المطلقة')}>{u.is_super ? 'سحب الصلاحيات المطلقة' : 'منح صلاحيات مطلقة'}</button>
        </div>
        {!u.is_super && <div className="offboard-box">
          <h4>فصل الموظف</h4>
          <p className="small muted">يفقد الدخول فوراً، وتُمحى نسخة التطبيق من جهازه، وتبقى كل بياناته محفوظة في النظام. لحذف بيانات بعينها استخدم شاشة البند نفسه.</p>
          <div className="row-a">
            <button className="btn ghost danger-t" onClick={() => offboard(false)}>فصل من التطبيق</button>
            <button className="btn ghost danger-t" onClick={() => offboard(true)}>فصل وحظر تام</button>
          </div>
        </div>}</div>}
      </div>
    </Modal>
  )
}
