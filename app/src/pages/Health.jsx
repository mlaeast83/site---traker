import { useCallback, useEffect, useState } from 'react'
import { sb, must, SUPABASE_URL } from '../lib/supabase'
import { useApp } from '../lib/store'
import { Icon } from '../components/ui'

const tripoliHour = () => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Tripoli', hour: '2-digit', hour12: false }).format(new Date()))
function ago(iso) {
  if (!iso) return '—'
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000)
  if (s < 90) return 'قبل لحظات'
  if (s < 3600) return `قبل ${Math.round(s / 60)} دقيقة`
  if (s < 86400) return `قبل ${Math.round(s / 3600)} ساعة`
  return `قبل ${Math.round(s / 86400)} يوم`
}
const fmt = (iso) => (iso ? new Date(iso).toLocaleString('ar-LY', { dateStyle: 'short', timeStyle: 'short' }) : '—')
const LEVEL = { info: ['info', '#0f766e', 'معلومة'], warn: ['warn', '#d97706', 'تنبيه'], error: ['err', '#dc2626', 'خطأ'] }

export function Health() {
  const { isSuper } = useApp()
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    setErr('')
    try {
      const settings = must(await sb.from('app_settings').select('key, value').in('key', ['last_push', 'zapier_hook_url', 'push_token', 'breaker:zapier']))
      const map = Object.fromEntries((settings || []).map((r) => [r.key, r.value]))
      let breaker = { state: 'closed', fails: 0, open_until: null }
      try { if (map['breaker:zapier']) breaker = { ...breaker, ...JSON.parse(map['breaker:zapier']) } } catch { /* ignore */ }
      const since = new Date(Date.now() - 3 * 86400000).toISOString()
      const [pe, pw, ev] = await Promise.all([
        sb.from('notifications').select('id', { count: 'exact', head: true }).is('sent_email_at', null).gte('created_at', since),
        sb.from('notifications').select('id', { count: 'exact', head: true }).is('sent_whatsapp_at', null).gte('created_at', since),
        sb.from('sys_events').select('id, at, level, source, message, detail').order('at', { ascending: false }).limit(40),
      ])
      setData({
        lastPush: map['last_push'] || null,
        hook: !!map['zapier_hook_url'],
        token: !!map['push_token'],
        breaker,
        pendingEmail: pe.count ?? 0,
        pendingWa: pw.count ?? 0,
        events: must(ev),
      })
    } catch (e) { setErr(e.message || String(e)) }
  }, [])

  useEffect(() => { if (isSuper) load() }, [isSuper, load])

  if (!isSuper) return <div className="page"><div className="card">هذه الصفحة متاحة لأصحاب الصلاحيات المطلقة فقط.</div></div>
  if (err) return <div className="page"><div className="card err">{err}</div><button className="btn" onClick={load}>إعادة المحاولة</button></div>
  if (!data) return <div className="page"><div className="card">جارٍ التحميل…</div></div>

  const open = data.breaker.state === 'open' && data.breaker.open_until && Date.parse(data.breaker.open_until) > Date.now()
  const working = tripoliHour() >= 7 && tripoliHour() <= 20

  const trySend = async () => {
    setBusy('send'); setMsg('')
    try {
      const r = await fetch(`${SUPABASE_URL}/functions/v1/site-outbox`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'push' }) })
      const o = await r.json().catch(() => ({}))
      setMsg(o.skipped ? `تم التخطّي: ${({ 'rate-limited': 'أُرسل قبل أقل من دقيقتين', 'outside working hours': 'خارج ساعات العمل (7ص–8م)', 'circuit-open': 'قاطع الدائرة مفتوح' }[o.skipped] || o.skipped)}`
        : o.error ? `تعذّر الإرسال: ${o.error}` : `تم: ${o.emails || 0} بريد${o.whatsapp ? ' + واتساب' : ''}`)
    } catch (e) { setMsg('تعذّر الاتصال: ' + (e.message || e)) }
    setBusy(''); load()
  }
  const resetBreaker = async () => {
    setBusy('reset'); setMsg('')
    try {
      must(await sb.from('app_settings').upsert({ key: 'breaker:zapier', value: JSON.stringify({ state: 'closed', fails: 0, open_until: null }) }, { onConflict: 'key' }))
      setMsg('أُعيد ضبط قاطع الدائرة.')
    } catch (e) { setMsg('تعذّر: ' + (e.message || e)) }
    setBusy(''); load()
  }

  const Stat = ({ icon, label, value, tone }) => (
    <div className="card hstat">
      <span className={'hstat-ic ' + (tone || '')}><Icon n={icon} s={20} /></span>
      <div><small>{label}</small><b>{value}</b></div>
    </div>
  )

  return (
    <div className="page">
      <div className="page-h">
        <h1>صحة النظام</h1>
        <button className="btn" onClick={load} disabled={!!busy}><Icon n="rev" s={16} /> تحديث</button>
      </div>

      <div className="hstats">
        <Stat icon="bell" label="بريد بانتظار الإرسال" value={data.pendingEmail} tone={data.pendingEmail ? 'warn' : 'ok'} />
        <Stat icon="wifi" label="واتساب بانتظار الإرسال" value={data.pendingWa} tone={data.pendingWa ? 'warn' : 'ok'} />
        <Stat icon="week" label="آخر إرسال ناجح" value={ago(data.lastPush)} />
        <Stat icon="shield" label="قاطع الدائرة" value={open ? 'موقوف مؤقتاً' : 'طبيعي'} tone={open ? 'bad' : 'ok'} />
      </div>

      <div className="card hsec">
        <h3>حالة التكامل والإرسال</h3>
        <ul className="hlist">
          <li><span>رابط Zapier للإرسال</span><b className={data.hook ? 'ok' : 'bad'}>{data.hook ? 'مُهيّأ ✓' : 'غير مُهيّأ ✗'}</b></li>
          <li><span>مفتاح الدفع الآلي</span><b className={data.token ? 'ok' : 'bad'}>{data.token ? 'مُهيّأ ✓' : 'غير مُهيّأ ✗'}</b></li>
          <li><span>ساعات الإرسال الآن</span><b className={working ? 'ok' : ''}>{working ? 'داخل ساعات العمل' : 'خارج ساعات العمل (7ص–8م)'}</b></li>
          <li><span>قاطع الدائرة (Zapier)</span><b className={open ? 'bad' : 'ok'}>{open ? `موقوف حتى ${fmt(data.breaker.open_until)}` : `طبيعي${data.breaker.fails ? ` (محاولات فاشلة: ${data.breaker.fails})` : ''}`}</b></li>
          <li><span>آخر إرسال ناجح</span><b>{fmt(data.lastPush)}</b></li>
        </ul>
        <div className="hbtns">
          <button className="btn primary" onClick={trySend} disabled={!!busy}>{busy === 'send' ? '…' : 'محاولة الإرسال الآن'}</button>
          {(open || data.breaker.fails > 0) && <button className="btn" onClick={resetBreaker} disabled={!!busy}>{busy === 'reset' ? '…' : 'إعادة ضبط القاطع'}</button>}
          {msg && <span className="hmsg">{msg}</span>}
        </div>
      </div>

      <div className="card hsec">
        <h3>سجلّ الأحداث <small style={{ color: 'var(--muted)', fontWeight: 400 }}>(آخر 40 حدثاً)</small></h3>
        {!data.events.length ? <p style={{ color: 'var(--muted)' }}>لا توجد أحداث مسجّلة بعد.</p> : (
          <table className="htable">
            <tbody>
              {data.events.map((e) => {
                const [cls, color, lbl] = LEVEL[e.level] || LEVEL.info
                return (
                  <tr key={e.id}>
                    <td><span className="hlvl" style={{ background: color }}>{lbl}</span></td>
                    <td className="hmsgc">{e.message}</td>
                    <td className="htime">{fmt(e.at)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
