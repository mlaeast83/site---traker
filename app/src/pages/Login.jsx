import { useState } from 'react'
import { sb, must, translateError } from '../lib/supabase'
import { useApp, toast } from '../lib/store'
import { passwordIssue } from '../lib/util'
import { Icon } from '../components/ui'
import { InstallButton } from '../components/Install'

export function Login() {
  const [mode, setMode] = useState('in')
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setMsg('')
    try {
      if (mode === 'in') {
        const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password: pw })
        if (error) throw error
      } else {
        const issue = passwordIssue(pw)
        if (issue) { setMsg(issue); setBusy(false); return }
        const { data, error } = await sb.auth.signUp({ email: email.trim(), password: pw, options: { emailRedirectTo: location.origin + location.pathname } })
        if (error) throw error
        // Supabase answers a repeated sign-up with a user that has no identities and sends no email
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          setMode('in'); setMsg('هذا البريد مسجّل ومؤكَّد مسبقاً — أدخل كلمة المرور واضغط «دخول».')
        } else if (!data.session) setMsg('تم إنشاء الحساب. افتح بريدك الإلكتروني لتأكيده ثم سجّل الدخول.')
      }
    } catch (err) { setMsg(translateError(err)) } finally { setBusy(false) }
  }

  return (
    <div className="login">
      <div className="login-art" aria-hidden="true">
        <svg viewBox="0 0 420 420">
          <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#134e48" /><stop offset="1" stopColor="#0b2622" /></linearGradient></defs>
          <rect width="420" height="420" fill="url(#sky)" />
          {Array.from({ length: 9 }, (_, i) => <line key={i} x1="0" x2="420" y1={60 + i * 40} y2={60 + i * 40} stroke="#ffffff" strokeOpacity=".05" />)}
          <g fill="none" stroke="#e8efe9" strokeOpacity=".9" strokeWidth="3">
            <path d="M300 360V70M300 70h-170M300 70h60M300 100l-26-30M300 130l-26-30M300 160l-26-30M300 190l-26-30M300 220l-26-30M300 250l-26-30M300 280l-26-30M300 310l-26-30M300 340l-26-30" />
            <path d="M150 70v60" strokeWidth="2" /><rect x="138" y="130" width="24" height="16" fill="#f97316" stroke="none" />
          </g>
          {[0, 1, 2, 3, 4, 5, 6, 7].map((f) => <g key={f}>
            <rect x="70" y={330 - f * 30} width="180" height="26" fill={f < 5 ? '#2dd4bf' : 'none'} fillOpacity={0.18 + f * 0.06} stroke="#5eead4" strokeOpacity={f < 5 ? 0.9 : 0.35} strokeDasharray={f < 5 ? '' : '5 5'} />
          </g>)}
          <rect x="40" y="356" width="340" height="6" fill="#e8efe9" fillOpacity=".8" />
        </svg>
        <div className="login-cap"><b>كل بند. كل يوم. بنظرة واحدة.</b><span>متابعة التنفيذ في الموقع حسب الجدول الزمني المعتمد</span></div>
      </div>
      <form className="login-card" onSubmit={submit}>
        <img src="./icon.svg" width="54" height="54" alt="" />
        <h1>متابعة التنفيذ</h1>
        <p className="muted">شغف للإعمار — نظام متابعة المواقع والمشاريع</p>
        <label className="field"><span>البريد الإلكتروني</span><input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} dir="ltr" /></label>
        <label className="field"><span>كلمة المرور</span><input type="password" required minLength={mode === 'in' ? 6 : 8} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} value={pw} onChange={(e) => setPw(e.target.value)} dir="ltr" /></label>
        {mode === 'up' && <small className="muted" style={{ marginTop: -6 }}>8 أحرف على الأقل، وتجمع بين حروف وأرقام.</small>}
        {msg && <div className="note">{msg}</div>}
        <button className="btn primary lg" disabled={busy}>{busy ? '…' : mode === 'in' ? 'دخول' : 'إنشاء الحساب'}</button>
        <button type="button" className="link" onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setMsg('') }}>
          {mode === 'in' ? 'أول استخدام للنظام؟ إنشاء حساب المدير' : 'لدي حساب — تسجيل الدخول'}
        </button>
        <div className="row-a"><InstallButton /></div>
        <p className="small muted">حسابات المهندسين والمشرفين تُنشأ من إدارة المشروع. نسيت كلمة المرور؟ اطلب من مدير المشروع إعادة تعيينها.</p>
      </form>
    </div>
  )
}

export function Onboard() {
  const { user, profile, setProfile, reloadBase } = useApp()
  const [name, setName] = useState(profile?.full_name || '')
  const [phone, setPhone] = useState(profile?.phone || '')
  const [title, setTitle] = useState(profile?.job_title || '')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)

  const save = async (e) => {
    e.preventDefault(); setBusy(true)
    try {
      if (code.trim()) must(await sb.rpc('claim_super', { code: code.trim(), name: name.trim() }))
      const row = must(await sb.from('profiles').upsert({ id: user.id, full_name: name.trim(), phone, whatsapp: phone, job_title: title }, { onConflict: 'id' }).select().single())
      setProfile(row); await reloadBase()
      toast(code ? 'تم تفعيل الصلاحيات المطلقة لحسابك' : 'تم حفظ بياناتك')
    } catch (err) { toast(translateError(err), 'bad') } finally { setBusy(false) }
  }
  return (
    <div className="boot">
      <form className="card onboard" onSubmit={save}>
        <Icon n="user" s={32} />
        <h2>أكمل بياناتك</h2>
        <p className="muted">تظهر هذه البيانات لفريق المشروع وتُستخدم في التنبيهات.</p>
        <label className="field"><span>الاسم الكامل</span><input required value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="field"><span>رقم الهاتف / واتساب</span><input value={phone} onChange={(e) => setPhone(e.target.value)} dir="ltr" placeholder="+218 9x xxx xxxx" /></label>
        <label className="field"><span>المسمى الوظيفي</span><input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="field"><span>رمز الإعداد (للمدير فقط — اتركه فارغاً إن لم يكن لديك)</span><input value={code} onChange={(e) => setCode(e.target.value)} dir="ltr" /></label>
        <button className="btn primary lg" disabled={busy}>متابعة</button>
        <button type="button" className="link" onClick={() => sb.auth.signOut()}>تسجيل الخروج</button>
      </form>
    </div>
  )
}
