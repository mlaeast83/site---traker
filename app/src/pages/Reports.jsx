import { useState, useEffect } from 'react'
import { useProject, useApp, useRoute, go, toast } from '../lib/store'
import { sb, must, translateError, uploadPhoto } from '../lib/supabase'
import { todayStr, addDays, fmtDate, dayName, fmtTime, WEATHER, parse, UNITS, num } from '../lib/util'
import { Icon, Badge, Tabs, Empty, Modal, Field, PhotoPicker, Photo, Lightbox, useAsync, Loading, Avatar } from '../components/ui'
import { TaskForm } from './Tasks'

const RSTATUS = { draft: ['مسودة', 'muted'], submitted: ['مرفوع', 'brand'], reviewed: ['تمت المراجعة', 'ok'], returned: ['معاد للتعديل', 'warn'] }

export function Reports() {
  const P = useProject()
  const { pid, can, members, person, myMember } = P
  const { user } = useApp()
  const { query } = useRoute()
  const reviewer = can('reports.review') || can('dashboard.view')
  const [tab, setTab] = useState(query.new ? 'mine' : reviewer ? 'list' : can('reports.submit') ? 'mine' : 'list')
  const [from, setFrom] = useState(addDays(todayStr(), -13))
  const R = useAsync(async () => must(await sb.from('daily_reports').select('*').eq('project_id', pid).gte('report_date', from).order('report_date', { ascending: false })), [pid, from])
  const openR = R.data?.find((r) => r.id === query.r)

  const items = [['list', 'التقارير'], ...(can('reports.submit') ? [['mine', 'تقريري اليومي']] : []), ...(reviewer ? [['comp', 'الالتزام بالرفع']] : [])]
  return (
    <div className="page">
      <div className="page-h">
        <div><h1>التقارير اليومية</h1><p className="muted">العمالة والمعدات والأعمال المنفذة والمعوقات من الموقع يومياً — مع تنبيه تلقائي عند التأخر في الرفع.</p></div>
        <Tabs value={tab} onChange={setTab} items={items} />
      </div>
      {tab === 'mine' && <ReportForm key={R.data?.find((r) => r.author_id === user.id && r.report_date === todayStr())?.id || (R.loading ? 'l' : 'new')} existing={R.data?.find((r) => r.author_id === user.id && r.report_date === todayStr())} onDone={() => { R.reload(); setTab('list') }} />}
      {tab === 'list' && (
        <>
          <div className="toolbar"><Field label="منذ"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field></div>
          {R.loading ? <Loading /> : !R.data?.length ? <Empty icon="report" title="لا توجد تقارير في هذه الفترة" /> : (
            <ul className="rlist">
              {R.data.map((r) => {
                const men = (r.manpower || []).reduce((s, x) => s + Number(x.count || 0), 0)
                return (
                  <li key={r.id}><button onClick={() => go(`#/p/${pid}/reports?r=${r.id}`)}>
                    <span className="rdate"><b>{parse(r.report_date).getDate()}</b><small>{dayName(r.report_date)}</small></span>
                    <span className="rbody"><b>{person(r.author_id)}</b><small>{(r.work_done || '').slice(0, 120) || '—'}</small></span>
                    <span className="rmeta"><Badge tone={RSTATUS[r.status][1]}>{RSTATUS[r.status][0]}</Badge><small>{men} عامل · {r.weather || ''}</small></span>
                  </button></li>
                )
              })}
            </ul>
          )}
        </>
      )}
      {tab === 'comp' && <Compliance reports={R.data || []} members={members} from={from} />}
      {openR && <ReportView r={openR} onClose={() => go(`#/p/${pid}/reports`)} onChanged={R.reload} canReview={can('reports.review')} mine={openR.author_id === user.id} />}
      {!myMember && !can('reports.submit') && null}
    </div>
  )
}

function Compliance({ reports, members }) {
  const req = members.filter((m) => m.daily_report_required)
  const days = Array.from({ length: 14 }, (_, i) => addDays(todayStr(), -i)).filter((d) => parse(d).getDay() !== 5)
  if (!req.length) return <Empty icon="team" title="لم يُحدَّد بعد من يلزمه رفع تقرير يومي">فعّل «يلزمه تقرير يومي» للمهندسين والمشرفين من صفحة الفريق.</Empty>
  return (
    <div className="card scroll">
      <table className="comp">
        <thead><tr><th>العضو</th>{days.map((d) => <th key={d}><small>{dayName(d).slice(0, 3)}</small><br />{parse(d).getDate()}</th>)}<th>الالتزام</th></tr></thead>
        <tbody>
          {req.map((m) => {
            const ok = days.filter((d) => reports.some((r) => r.author_id === m.user_id && r.report_date === d && r.status !== 'draft'))
            const rate = Math.round((ok.length / days.length) * 100)
            return (
              <tr key={m.user_id}>
                <th><Avatar name={m.profile.full_name} size={24} /> {m.profile.full_name}</th>
                {days.map((d) => { const r = reports.find((x) => x.author_id === m.user_id && x.report_date === d && x.status !== 'draft'); const late = r && r.submitted_at && r.submitted_at.slice(0, 10) > d; return <td key={d} className={r ? (late ? 'c-late' : 'c-ok') : d === todayStr() ? 'c-wait' : 'c-miss'} title={r ? (late ? 'رُفع متأخراً' : 'رُفع') : 'لم يُرفع'}>{r ? (late ? '!' : '✓') : d === todayStr() ? '…' : '✗'}</td> })}
                <td className={rate < 80 ? 'bad-t' : 'ok-t'}><b>{rate}%</b></td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="small muted">✓ رُفع في يومه · ! رُفع متأخراً · ✗ لم يُرفع · أيام الجمعة مستثناة</p>
    </div>
  )
}

function ReportForm({ existing, onDone }) {
  const { pid, acts } = useProject()
  const { user, ref, write } = useApp()
  const today = todayStr()
  const [f, setF] = useState(() => existing || {
    report_date: todayStr(), weather: 'مشمس', temperature: '', manpower: [{ trade: ref.trades[2]?.name || '', count: '' }], equipment: [{ name: '', count: '', hours: '' }],
    work_done: '', materials: '', issues: '', safety: '', next_day_plan: '', photos: [],
  })
  const [files, setFiles] = useState([])
  const [busy, setBusy] = useState(false)
  const [addWork, setAddWork] = useState(false)
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }))
  const rowSet = (k, i, kk, v) => set(k, f[k].map((r, j) => (j === i ? { ...r, [kk]: v } : r)))
  const running = acts.filter((a) => a.actual_pct > 0 && a.actual_pct < 100).slice(0, 12)

  // the engineer's active, assigned schedule items — the backbone of the report
  const myActs = acts.filter((a) => a.responsible_id === user.id && a.actual_pct < 100 && a.planned_start <= today)
  const E = useAsync(async () => existing?.id ? must(await sb.from('progress_entries').select('activity_id,qty,percent,status').eq('report_id', existing.id)) : [], [existing?.id])
  const [prog, setProg] = useState({})
  useEffect(() => { const m = {}; for (const e of (E.data || [])) m[e.activity_id] = { v: e.qty != null ? String(e.qty) : e.percent != null ? String(e.percent) : '', status: e.status }; setProg(m) }, [E.data])
  const setP = (aid, v) => setProg((x) => ({ ...x, [aid]: { ...x[aid], v } }))

  const save = async (status) => {
    setBusy(true)
    try {
      const photos = [...(f.photos || [])]
      if (files.length && navigator.onLine) for (const x of files) photos.push(await uploadPhoto(pid, x, 'reports'))
      const row = {
        project_id: pid, author_id: user.id, report_date: f.report_date, weather: f.weather, temperature: f.temperature === '' ? null : Number(f.temperature),
        manpower: f.manpower.filter((r) => r.trade && Number(r.count) > 0).map((r) => ({ trade: r.trade, count: Number(r.count) })),
        equipment: f.equipment.filter((r) => r.name).map((r) => ({ name: r.name, count: Number(r.count) || 1, hours: Number(r.hours) || null })),
        work_done: f.work_done, materials: f.materials, issues: f.issues, safety: f.safety, next_day_plan: f.next_day_plan, photos, status,
        submitted_at: status === 'submitted' ? new Date().toISOString() : null,
      }
      const out = await write('daily_reports', row, { op: 'upsert', onConflict: 'project_id,report_date,author_id' })
      const reportId = out?.[0]?.id || existing?.id
      // record progress of today's schedule items as progress entries on each بند
      if (reportId) {
        const seen = new Set(), items = []
        for (const a of myActs) {
          seen.add(a.id)
          const raw = prog[a.id]?.v
          const val = raw === '' || raw == null ? null : Number(raw)
          items.push(a.planned_qty > 0 ? { activity_id: a.id, qty: val } : { activity_id: a.id, percent: val })
        }
        for (const e of (E.data || [])) if (!seen.has(e.activity_id)) items.push({ activity_id: e.activity_id, qty: null, percent: null })
        try { await sb.rpc('report_sync_progress', { p_report: reportId, items }) }
        catch (err) { toast('حُفظ التقرير، لكن تعذّر تسجيل بعض البنود: ' + translateError(err), 'warn') }
      }
      if (status === 'submitted' && reportId) {
        // let the AI read the report's free text and propose progress for review
        sb.functions.invoke('site-report-ai', { body: { report_id: reportId } }).catch(() => {})
      }
      if (out) toast(status === 'submitted' ? 'رُفع التقرير — ويُحلّل نصّه لاقتراح نسب إنجاز للاعتماد' : 'حُفظت المسودة')
      onDone()
    } catch (e) { toast(translateError(e), 'bad') } finally { setBusy(false) }
  }
  const men = f.manpower.reduce((s, r) => s + (Number(r.count) || 0), 0)
  return (
    <>
    <form className="card form-grid report-form" onSubmit={(e) => { e.preventDefault(); save('submitted') }}>
      <Field label="تاريخ التقرير"><input type="date" value={f.report_date} max={todayStr()} onChange={(e) => set('report_date', e.target.value)} /></Field>
      <Field label="الطقس"><select value={f.weather || ''} onChange={(e) => set('weather', e.target.value)}>{WEATHER.map((w) => <option key={w}>{w}</option>)}</select></Field>
      <Field label="الحرارة °م"><input type="number" value={f.temperature ?? ''} onChange={(e) => set('temperature', e.target.value)} /></Field>

      {myActs.length > 0 && (
        <div className="wide sub-sec sched-sec">
          <h4>بنود اليوم <small>سجّل ما أُنجز من بنودك المسندة في الجدول — يُحدّث نسب الإنجاز تلقائياً</small></h4>
          {myActs.map((a) => {
            const byQty = a.planned_qty > 0
            const locked = prog[a.id]?.status === 'approved'
            const remaining = byQty ? Math.max(0, Number(a.planned_qty) - Number(a.qty_done)) : null
            return (
              <div className="arow" key={a.id}>
                <div className="arow-h"><b>{a.code}</b> {a.name} <small className="muted">{byQty ? `${num(a.qty_done, 1)} / ${num(a.planned_qty)} ${UNITS[a.unit]}` : `${num(a.actual_pct, 0)}% حتى الآن`}</small></div>
                <div className="arow-in">
                  <input type="number" inputMode="decimal" step="any" min="0" disabled={locked} placeholder={byQty ? `كمية اليوم (${UNITS[a.unit]})` : 'النسبة التراكمية %'} value={prog[a.id]?.v || ''} onChange={(e) => setP(a.id, e.target.value)} />
                  {!locked && <button type="button" className="btn sm ghost" onClick={() => setP(a.id, String(byQty ? remaining : 100))}><Icon n="check" s={14} />تمّ كاملاً</button>}
                  {locked && <Badge tone="ok">معتمد</Badge>}
                </div>
              </div>
            )
          })}
          <p className="small muted">البند ذو الوحدة يُدخَل بالكمية المنفذة اليوم؛ غيره بالنسبة التراكمية أو «تمّ كاملاً».</p>
        </div>
      )}
      <div className="wide"><button type="button" className="btn ghost sm" onClick={() => setAddWork(true)}><Icon n="plus" s={16} />إضافة عمل مرتبط ببند (لم يُذكر في الجدول)</button></div>

      <div className="wide sub-sec">
        <h4>العمالة في الموقع <small>{men} عامل</small></h4>
        {f.manpower.map((r, i) => (
          <div className="mrow" key={i}>
            <input list="trades-dl" placeholder="المهنة / التخصص" value={r.trade} onChange={(e) => rowSet('manpower', i, 'trade', e.target.value)} />
            <input type="number" inputMode="numeric" placeholder="العدد" value={r.count} onChange={(e) => rowSet('manpower', i, 'count', e.target.value)} />
            <button type="button" className="icon-btn" onClick={() => set('manpower', f.manpower.filter((_, j) => j !== i))} aria-label="حذف"><Icon n="x" s={16} /></button>
          </div>
        ))}
        <datalist id="trades-dl">{['نجار مسلح', 'حداد مسلح', 'بنّاء', 'عامل', 'كهربائي', 'سباك', 'مبلّط', 'دهّان', 'لحّام', 'مشغل معدات', 'سائق', ...ref.trades.map((t) => t.name)].map((x) => <option key={x} value={x} />)}</datalist>
        <button type="button" className="btn ghost sm" onClick={() => set('manpower', [...f.manpower, { trade: '', count: '' }])}><Icon n="plus" s={16} />مهنة</button>
      </div>

      <div className="wide sub-sec">
        <h4>المعدات</h4>
        {f.equipment.map((r, i) => (
          <div className="mrow e" key={i}>
            <input placeholder="المعدة (رافعة برجية، حفار، مضخة خرسانة…)" value={r.name} onChange={(e) => rowSet('equipment', i, 'name', e.target.value)} />
            <input type="number" placeholder="العدد" value={r.count} onChange={(e) => rowSet('equipment', i, 'count', e.target.value)} />
            <input type="number" placeholder="ساعات" value={r.hours ?? ''} onChange={(e) => rowSet('equipment', i, 'hours', e.target.value)} />
            <button type="button" className="icon-btn" onClick={() => set('equipment', f.equipment.filter((_, j) => j !== i))} aria-label="حذف"><Icon n="x" s={16} /></button>
          </div>
        ))}
        <button type="button" className="btn ghost sm" onClick={() => set('equipment', [...f.equipment, { name: '', count: '', hours: '' }])}><Icon n="plus" s={16} />معدة</button>
      </div>

      <Field label="تفاصيل إضافية / ملخّص الأعمال" wide hint={running.length ? 'البنود الجارية: ' + running.map((a) => a.code).join('، ') : 'اكتب أي تفاصيل لا تغطّيها بنود اليوم'}><textarea rows={3} value={f.work_done || ''} onChange={(e) => set('work_done', e.target.value)} /></Field>
      <Field label="المواد الواردة إلى الموقع" wide><textarea rows={2} value={f.materials || ''} onChange={(e) => set('materials', e.target.value)} /></Field>
      <Field label="المعوقات والمشاكل" wide><textarea rows={2} value={f.issues || ''} onChange={(e) => set('issues', e.target.value)} /></Field>
      <Field label="السلامة (حوادث / ملاحظات)" wide><textarea rows={2} value={f.safety || ''} onChange={(e) => set('safety', e.target.value)} /></Field>
      <Field label="خطة الغد" wide><textarea rows={2} value={f.next_day_plan || ''} onChange={(e) => set('next_day_plan', e.target.value)} /></Field>
      <div className="wide">{f.photos?.length > 0 && <div className="photos">{f.photos.map((p) => <Photo key={p} path={p} />)}</div>}<PhotoPicker files={files} setFiles={setFiles} /></div>
      <div className="wide row-a"><button className="btn primary lg" disabled={busy}>{busy ? '…' : 'رفع التقرير'}</button><button type="button" className="btn ghost" disabled={busy} onClick={() => save('draft')}>حفظ كمسودة</button></div>
    </form>
    {addWork && <Modal title="إضافة عمل مرتبط ببند" onClose={() => setAddWork(false)} wide><TaskForm preset={{ activity_id: '', assignees: [user.id] }} onDone={() => setAddWork(false)} onCancel={() => setAddWork(false)} /></Modal>}
    </>
  )
}

function ReportView({ r, onClose, onChanged, canReview, mine }) {
  const { person } = useProject()
  const { user } = useApp()
  const [note, setNote] = useState(r.review_note || '')
  const [lb, setLb] = useState(null)
  const men = (r.manpower || []).reduce((s, x) => s + Number(x.count || 0), 0)
  const decide = async (status) => {
    try { must(await sb.from('daily_reports').update({ status, review_note: note || null, reviewed_by: user.id, reviewed_at: new Date().toISOString() }).eq('id', r.id)); toast(status === 'reviewed' ? 'اعتُمدت مراجعة التقرير' : 'أُعيد التقرير لصاحبه'); onChanged(); onClose() }
    catch (e) { toast(translateError(e), 'bad') }
  }
  const S = ({ t, v }) => v ? <section><h4>{t}</h4><p className="pre">{v}</p></section> : null
  return (
    <Modal title={`تقرير ${fmtDate(r.report_date)} — ${person(r.author_id)}`} onClose={onClose} wide footer={canReview && r.status !== 'reviewed' ? <>
      <input className="grow" placeholder="ملاحظة المراجعة" value={note} onChange={(e) => setNote(e.target.value)} />
      <button className="btn ghost" onClick={() => decide('returned')}>إعادة للتعديل</button>
      <button className="btn primary" onClick={() => decide('reviewed')}><Icon n="check" />تمت المراجعة</button>
    </> : null}>
      <div className="rv">
        <div className="row-a"><Badge tone={RSTATUS[r.status][1]}>{RSTATUS[r.status][0]}</Badge><Badge>{r.weather}{r.temperature != null ? ` · ${r.temperature}°` : ''}</Badge><Badge tone="brand">{men} عامل</Badge><small className="muted">رُفع {fmtTime(r.submitted_at)}</small></div>
        {r.manpower?.length > 0 && <div className="pills">{r.manpower.map((m, i) => <span key={i}>{m.trade} <b>{m.count}</b></span>)}</div>}
        {r.equipment?.length > 0 && <div className="pills">{r.equipment.map((m, i) => <span key={i}>{m.name} <b>{m.count}</b>{m.hours ? ` · ${m.hours} س` : ''}</span>)}</div>}
        <S t="الأعمال المنفذة" v={r.work_done} /><S t="المواد الواردة" v={r.materials} /><S t="المعوقات" v={r.issues} /><S t="السلامة" v={r.safety} /><S t="خطة الغد" v={r.next_day_plan} />
        {r.photos?.length > 0 && <div className="photos">{r.photos.map((p) => <Photo key={p} path={p} onClick={setLb} />)}</div>}
        {r.review_note && <p className="note">ملاحظة المراجع: {r.review_note}</p>}
        {mine && ['submitted', 'returned'].includes(r.status) && <p className="small muted">لتعديل التقرير افتح «تقريري اليومي» بنفس التاريخ.</p>}
      </div>
      <Lightbox url={lb} onClose={() => setLb(null)} />
    </Modal>
  )
}
