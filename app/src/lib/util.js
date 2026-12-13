// ---------- dates (all work is in Libya time; dates are plain YYYY-MM-DD) ----------
export const todayStr = () => {
  const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'Africa/Tripoli' }))
  return iso(d)
}
export const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d) }
export const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d) }
export const diffDays = (a, b) => Math.round((parse(a) - parse(b)) / 86400000) // a - b
export const weekStart = (s) => { const d = parse(s); d.setDate(d.getDate() - d.getDay()); return iso(d) } // Sunday
export const monthStart = (s) => s.slice(0, 8) + '01'
export const monthEnd = (s) => { const d = parse(monthStart(s)); d.setMonth(d.getMonth() + 1); d.setDate(0); return iso(d) }

const AR_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر']
const AR_DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']
export const fmtDate = (s, withYear = true) => {
  if (!s) return '—'
  const d = parse(s.slice(0, 10))
  return `${d.getDate()} ${AR_MONTHS[d.getMonth()]}${withYear ? ' ' + d.getFullYear() : ''}`
}
export const fmtShort = (s) => { if (!s) return '—'; const d = parse(s.slice(0, 10)); return `${d.getDate()}/${d.getMonth() + 1}` }
export const monthLabel = (s) => { const d = parse(s); return `${AR_MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}` }
export const dayName = (s) => AR_DAYS[parse(s).getDay()]
export const fmtTime = (ts) => {
  if (!ts) return ''
  const d = new Date(ts)
  return d.toLocaleString('ar-LY', { timeZone: 'Africa/Tripoli', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}
export const ago = (ts) => {
  const s = (Date.now() - new Date(ts)) / 1000
  if (s < 60) return 'الآن'
  if (s < 3600) return `قبل ${Math.floor(s / 60)} د`
  if (s < 86400) return `قبل ${Math.floor(s / 3600)} س`
  return `قبل ${Math.floor(s / 86400)} يوم`
}

export const pct = (v, digits = 0) => `${Number(v || 0).toFixed(digits)}%`
export const num = (v, digits = 0) => Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: digits })
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

// ---------- vocab ----------
export const UNITS = {
  '%': 'نسبة مئوية', m2: 'م²', m3: 'م³', m: 'م.ط', ton: 'طن', kg: 'كجم', no: 'عدد', point: 'نقطة', ls: 'مقطوعية', day: 'يوم',
}

// Suggest a measurement unit from the activity name, per Libyan/international
// construction practice. Returns a UNITS code, or '' when nothing matches.
const UNIT_RULES = [
  [/خرسان|صب|صبّ|لبشة|لبشه|قواعد|قاعدة|أعمدة|اعمده|جسور|كمر|ميد|ميدة|سقف|سقوف|بلاطة|ساكب|رقاب/, 'm3'],
  [/حفر|ردم|إحلال|احلال|تسوية|تسويه|ترابية|نقل اتربة|حفريات/, 'm3'],
  [/حديد|تسليح|سيخ|أسياخ|صلب تسليح/, 'ton'],
  [/طابوق|طوب|بلوك|مبان|مباني|جدار|جدران|قواطع|قاطع|حوائط/, 'm2'],
  [/محار|لياسة|لياسه|بياض|تلييس|قصارة|قصاره|بلاستر/, 'm2'],
  [/دهان|طلاء|دهانات|صبغ|بوية|بويه/, 'm2'],
  [/بلاط|أرضيات|ارضيات|سيراميك|رخام|بورسلين|تبليط|جرانيت|باركيه|موكيت/, 'm2'],
  [/عزل|عازل|مائي|حراري|رطوبة/, 'm2'],
  [/جبس|جبسون|أسقف معلقة|اسقف معلقه|معلق/, 'm2'],
  [/واجه|واجهة|كلادنج|كسوة|كسوه|ألمنيوم|المنيوم|زجاج|كيرتن|ستائر معدنية/, 'm2'],
  [/باب|أبواب|ابواب|شباك|شبابيك|نافذة|نوافذ|بوابة|بوابه/, 'no'],
  [/موا?سير|أنابيب|انابيب|صرف|تغذية|تمديد صحي|صحية|صحيه|مجاري/, 'm'],
  [/نقاط|نقطة|إنارة|اناره|مخارج|أفياش|افياش|مفاتيح|اباريز|points?/, 'point'],
  [/لوحة كهرب|لوحات كهرب|لوحة توزيع|مصعد|مصاعد|مضخة|مضخات|خزان|خزانات|مكيف|مكيفات|وحدة|أجهزة/, 'no'],
  [/كابل|كابلات|مجسات|سلك|أسلاك|دكت|مجاري هواء/, 'm'],
]
export function suggestUnit(name) {
  const s = String(name || '')
  for (const [re, u] of UNIT_RULES) if (re.test(s)) return u
  return ''
}
export const STATES = {
  completed: { label: 'مكتمل', color: 'var(--ok)', tone: 'ok' },
  in_progress: { label: 'قيد التنفيذ', color: 'var(--brand)', tone: 'brand' },
  not_started: { label: 'لم يبدأ', color: 'var(--muted)', tone: 'muted' },
  behind: { label: 'متأخر عن المخطط', color: 'var(--warn)', tone: 'warn' },
  late_start: { label: 'تأخر البدء', color: 'var(--warn)', tone: 'warn' },
  overdue: { label: 'تجاوز الموعد', color: 'var(--bad)', tone: 'bad' },
}
export const TASK_STATUS = {
  todo: { label: 'جديدة', tone: 'muted' }, in_progress: { label: 'قيد العمل', tone: 'brand' },
  done: { label: 'منجزة', tone: 'ok' }, blocked: { label: 'متوقفة', tone: 'bad' }, cancelled: { label: 'ملغاة', tone: 'muted' },
}
export const PRIORITY = { low: 'منخفضة', normal: 'عادية', high: 'عالية', critical: 'حرجة' }
export const PERIOD = { once: 'مرة واحدة', daily: 'يومية', weekly: 'أسبوعية', monthly: 'شهرية' }
export const SOURCES = { consultant: 'المكتب الاستشاري', management: 'الإدارة', site: 'الموقع', client: 'المالك' }
export const REV_STATUS = {
  draft: { label: 'مسودة', tone: 'muted' }, pending: { label: 'بانتظار الاعتماد', tone: 'warn' },
  approved: { label: 'معتمد', tone: 'ok' }, rejected: { label: 'مرفوض', tone: 'bad' },
}
export const WEATHER = ['مشمس', 'غائم جزئياً', 'غائم', 'رياح', 'غبار / قبلي', 'أمطار خفيفة', 'أمطار غزيرة']

// ---------- progress maths ----------
/** % complete of one activity as of a date, from its approved entries. */
export function activityPctAt(a, entries, date) {
  const es = entries.filter((e) => e.activity_id === a.id && e.status === 'approved' && e.entry_date <= date)
  if (!es.length) return a.actual_finish && a.actual_finish <= date ? 100 : 0
  if (a.planned_qty > 0) {
    const q = es.reduce((s, e) => s + Number(e.qty || 0), 0)
    return clamp((q * 100) / a.planned_qty, 0, 100)
  }
  const last = es.filter((e) => e.percent != null).sort((x, y) => (x.entry_date + x.entered_at < y.entry_date + y.entered_at ? 1 : -1))[0]
  return last ? Number(last.percent) : 0
}
export function plannedPctAt(s, f, d) {
  if (d < s) return 0
  if (d >= f) return 100
  return ((diffDays(d, s) + 1) * 100) / Math.max(diffDays(f, s) + 1, 1)
}
const wsum = (acts) => acts.reduce((s, a) => s + Number(a.weight || 0), 0) || 1

export function projectMetrics(acts, today = todayStr()) {
  const W = wsum(acts)
  const planned = acts.reduce((s, a) => s + Number(a.weight) * Number(a.planned_pct || 0), 0) / W
  const actual = acts.reduce((s, a) => s + Number(a.weight) * Number(a.actual_pct || 0), 0) / W
  const baseline = acts.reduce((s, a) => s + Number(a.weight) * plannedPctAt(a.baseline_start || a.planned_start, a.baseline_finish || a.planned_finish, today), 0) / W
  const spi = planned > 0 ? actual / planned : 1
  const start = acts.reduce((m, a) => (!m || a.planned_start < m ? a.planned_start : m), null)
  const finish = acts.reduce((m, a) => (!m || a.planned_finish > m ? a.planned_finish : m), null)
  const bFinish = acts.reduce((m, a) => { const f = a.baseline_finish || a.planned_finish; return !m || f > m ? f : m }, null)
  const total = start && finish ? diffDays(finish, start) + 1 : 0
  let forecast = finish
  if (start && today > start && spi > 0.05 && spi < 1) forecast = addDays(start, Math.round(total / spi) - 1)
  else if (start && today > start && planned > 0.5 && spi <= 0.05) forecast = null // too little recorded progress to forecast
  const counts = {}
  for (const a of acts) counts[a.state] = (counts[a.state] || 0) + 1
  const elapsed = start ? clamp(diffDays(today, start) + 1, 0, total) : 0
  return { planned, actual, baseline, spi, start, finish, bFinish, forecast, total, elapsed, counts, delayDays: forecast && finish ? Math.max(0, diffDays(forecast, finish)) : 0, noForecast: forecast === null }
}

/** S-curve series: baseline, current plan, actual (to today). Step = 7 days. */
export function sCurve(acts, entries, today = todayStr()) {
  if (!acts.length) return []
  const m = projectMetrics(acts, today)
  const end = [m.finish, m.bFinish].sort().pop()
  const W = wsum(acts)
  const pts = []
  for (let d = m.start; d <= addDays(end, 6); d = addDays(d, 7)) {
    const dd = d > end ? end : d
    const pl = acts.reduce((s, a) => s + a.weight * plannedPctAt(a.planned_start, a.planned_finish, dd), 0) / W
    const bl = acts.reduce((s, a) => s + a.weight * plannedPctAt(a.baseline_start || a.planned_start, a.baseline_finish || a.planned_finish, dd), 0) / W
    const ac = dd <= today ? acts.reduce((s, a) => s + a.weight * activityPctAt(a, entries, dd), 0) / W : null
    pts.push({ d: dd, planned: pl, baseline: bl, actual: ac })
    if (dd === end) break
  }
  // make sure "today" is a point on the actual line
  if (today >= m.start && today <= end && !pts.find((p) => p.d === today)) {
    const pl = acts.reduce((s, a) => s + a.weight * plannedPctAt(a.planned_start, a.planned_finish, today), 0) / W
    const bl = acts.reduce((s, a) => s + a.weight * plannedPctAt(a.baseline_start || a.planned_start, a.baseline_finish || a.planned_finish, today), 0) / W
    const ac = acts.reduce((s, a) => s + a.weight * Number(a.actual_pct || 0), 0) / W
    pts.push({ d: today, planned: pl, baseline: bl, actual: ac })
    pts.sort((a, b) => (a.d < b.d ? -1 : 1))
  }
  return pts
}

export function groupBy(arr, key) {
  const m = new Map()
  for (const x of arr) { const k = typeof key === 'function' ? key(x) : x[key]; if (!m.has(k)) m.set(k, []); m.get(k).push(x) }
  return m
}

export function rollup(acts) {
  const W = wsum(acts)
  return {
    planned: acts.reduce((s, a) => s + a.weight * a.planned_pct, 0) / W,
    actual: acts.reduce((s, a) => s + a.weight * a.actual_pct, 0) / W,
    late: acts.filter((a) => ['behind', 'late_start', 'overdue'].includes(a.state)).length,
    done: acts.filter((a) => a.state === 'completed').length,
    n: acts.length,
    start: acts.reduce((m, a) => (!m || a.planned_start < m ? a.planned_start : m), null),
    finish: acts.reduce((m, a) => (!m || a.planned_finish > m ? a.planned_finish : m), null),
  }
}

// ---------- offline write queue ----------
const QKEY = 'site-tracker-queue'
export const queue = {
  all() { try { return JSON.parse(localStorage.getItem(QKEY) || '[]') } catch { return [] } },
  push(item) { const q = queue.all(); q.push({ ...item, qid: Date.now() + Math.random() }); try { localStorage.setItem(QKEY, JSON.stringify(q)) } catch { /* ignore */ } },
  set(q) { try { localStorage.setItem(QKEY, JSON.stringify(q)) } catch { /* ignore */ } },
}
export const isOffline = (e) => !navigator.onLine || /Failed to fetch|NetworkError|Load failed|تعذّر الاتصال/i.test(e?.message || '')
// A replayed insert that already committed on a previous attempt (idempotency key clash).
export const isDuplicate = (e) => e?.code === '23505' || /duplicate key|already exists/i.test(e?.message || '')
// Stable idempotency key for offline-queued inserts.
export const newTxId = () => (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`)

// ---------- free password-strength check (local; blocks weak/common passwords) ----------
// A no-cost stand-in for Supabase's Pro-only leaked-password protection: rejects short,
// letters-only/digits-only, repeated-character, and well-known common passwords.
const COMMON_PW = new Set([
  'password', 'password1', 'password123', 'passw0rd', 'qwerty', 'qwerty123', 'azerty',
  '12345678', '123456789', '1234567890', '123123123', '11111111', '00000000', '12341234',
  'abc12345', 'abcd1234', 'aa123456', 'a1234567', 'iloveyou', 'welcome1', 'admin123',
  'administrator', 'letmein1', 'sunshine1', 'football1', 'monkey12', 'dragon12', 'master12',
  'shaghaf1', 'shaghaf123', 'test1234', 'changeme', 'default1', 'company1',
])
export function passwordIssue(pw) {
  const p = String(pw || '')
  if (p.length < 8) return 'كلمة المرور يجب أن تكون 8 أحرف على الأقل'
  if (!(/[a-zA-Z]/.test(p) && /\d/.test(p))) return 'اجعل كلمة المرور تجمع بين حروف وأرقام على الأقل'
  if (/^(.)\1+$/.test(p)) return 'كلمة المرور ضعيفة (تكرار حرف واحد) — اختر غيرها'
  if (COMMON_PW.has(p.toLowerCase())) return 'كلمة مرور شائعة جداً وسهلة التخمين — اختر غيرها'
  return ''
}

// ---------- revoke: wipe the app's data/caches from this device ----------
export async function wipeLocal() {
  try { queue.set([]); localStorage.removeItem(QKEY) } catch { /* ignore */ }
  try { const ks = await caches?.keys?.(); if (ks) await Promise.all(ks.map((k) => caches.delete(k))) } catch { /* ignore */ }
  try { const rs = await navigator.serviceWorker?.getRegistrations?.(); if (rs) await Promise.all(rs.map((r) => r.unregister())) } catch { /* ignore */ }
}

export const csvEscape = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
export function downloadCsv(name, rows) {
  const blob = new Blob(['﻿' + rows.map((r) => r.map(csvEscape).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
