import { useState } from 'react'
import { useProject, useApp, useRoute, go, toast } from '../lib/store'
import { sb, must, translateError, uploadPhoto, signedUrl } from '../lib/supabase'
import { fmtDate, fmtTime, diffDays, REV_STATUS, SOURCES } from '../lib/util'
import { Icon, Badge, Empty, Modal, Field, useAsync, Loading } from '../components/ui'

export function Revisions() {
  const { pid, can, person } = useProject()
  const { query } = useRoute()
  const R = useAsync(async () => {
    const revs = must(await sb.from('revisions').select('*').eq('project_id', pid).order('rev_no', { ascending: false }))
    const ch = revs.length ? must(await sb.from('revision_changes').select('*').in('revision_id', revs.map((r) => r.id))) : []
    return revs.map((r) => ({ ...r, changes: ch.filter((c) => c.revision_id === r.id) }))
  }, [pid])
  const open = R.data?.find((r) => r.id === query.r)
  const creating = query.new === '1'

  return (
    <div className="page">
      <div className="page-h">
        <div><h1>تعديلات الجدول الزمني</h1><p className="muted">أي تعديل يوصي به المكتب الاستشاري أو الموقع لا يُطبَّق على الجدول إلا بعد اعتماد كتابي (توقيع) ممن يملك صلاحية الاعتماد — ويُحفظ نسخة من الجدول قبل كل تعديل.</p></div>
        {can('schedule.propose') && <a className="btn primary" href={`#/p/${pid}/revisions?new=1`}><Icon n="plus" />طلب تعديل جديد</a>}
      </div>
      {R.loading ? <Loading /> : !R.data?.length ? <Empty icon="rev" title="لا توجد تعديلات على الجدول بعد">الجدول الحالي هو الخط الأساسي المعتمد.</Empty> : (
        <ul className="revlist">
          {R.data.map((r) => (
            <li key={r.id}><button onClick={() => go(`#/p/${pid}/revisions?r=${r.id}`)}>
              <span className="revno">م{r.rev_no}</span>
              <span className="rbody"><b>{r.title}</b><small>{SOURCES[r.source]}{r.letter_ref ? ` · كتاب رقم ${r.letter_ref}` : ''} · {r.changes.length} بند · طلبه {person(r.requested_by)} {fmtTime(r.requested_at)}</small></span>
              <Badge tone={REV_STATUS[r.status].tone}>{REV_STATUS[r.status].label}</Badge>
            </button></li>
          ))}
        </ul>
      )}
      {creating && <NewRevision next={(R.data?.[0]?.rev_no || 0) + 1} onClose={() => go(`#/p/${pid}/revisions`)} onCreated={(id) => { R.reload(); go(`#/p/${pid}/revisions?r=${id}`) }} />}
      {open && <RevisionView r={open} onClose={() => go(`#/p/${pid}/revisions`)} onChanged={R.reload} />}
    </div>
  )
}

function NewRevision({ next, onClose, onCreated }) {
  const { pid } = useProject()
  const { query } = useRoute()
  const [f, setF] = useState({ title: '', source: 'consultant', letter_ref: '', recommendation: '', rebaseline: false })
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const save = async () => {
    if (!f.title.trim()) return toast('عنوان الطلب مطلوب', 'bad')
    setBusy(true)
    try {
      const attachment = file ? await uploadPhoto(pid, file, 'letters') : null
      const r = must(await sb.from('revisions').insert({ project_id: pid, rev_no: next, ...f, attachment }).select().single())
      if (query.a) {
        const a = must(await sb.from('activities').select('planned_start,planned_finish').eq('id', query.a).single())
        must(await sb.from('revision_changes').insert({ revision_id: r.id, activity_id: query.a, old_start: a.planned_start, old_finish: a.planned_finish, new_start: a.planned_start, new_finish: a.planned_finish }))
      }
      onCreated(r.id)
    } catch (e) { toast(translateError(e), 'bad') } finally { setBusy(false) }
  }
  return (
    <Modal title={`طلب تعديل الجدول — مراجعة ${next}`} onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>إلغاء</button><button className="btn primary" disabled={busy} onClick={save}>إنشاء ومتابعة إضافة البنود</button></>}>
      <div className="form-grid">
        <Field label="عنوان الطلب" wide><input value={f.title} onChange={set('title')} placeholder="مثال: إعادة تسلسل صب حوائط البدروم حسب توصية الاستشاري" /></Field>
        <Field label="مصدر التوصية"><select value={f.source} onChange={set('source')}>{Object.entries(SOURCES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="رقم الكتاب / المراسلة"><input value={f.letter_ref} onChange={set('letter_ref')} /></Field>
        <Field label="نص التوصية والمبررات" wide><textarea rows={3} value={f.recommendation} onChange={set('recommendation')} /></Field>
        <Field label="مرفق الكتاب (PDF أو صورة)" wide><input type="file" accept="application/pdf,image/*" onChange={(e) => setFile(e.target.files[0])} /></Field>
        <label className="check wide"><input type="checkbox" checked={f.rebaseline} onChange={set('rebaseline')} /><span>اعتماد التعديل كخط أساسي جديد (Re-baseline) — يُستخدم عند تمديد مدة معتمد تعاقدياً</span></label>
      </div>
    </Modal>
  )
}

function RevisionView({ r, onClose, onChanged }) {
  const { acts, can, person, reload, pid } = useProject()
  const { user, profile } = useApp()
  const [sig, setSig] = useState('')
  const [note, setNote] = useState('')
  const [pick, setPick] = useState('')
  const [busy, setBusy] = useState(false)
  const editable = r.status === 'draft' && r.requested_by === user.id
  const canDecide = r.status === 'pending' && can('schedule.approve')
  const att = useAsync(async () => (r.attachment ? signedUrl(r.attachment) : null), [r.attachment])

  const projFinish = (over) => acts.reduce((m, a) => { const c = over?.find((x) => x.activity_id === a.id); const f = c?.new_finish || a.planned_finish; return !m || f > m ? f : m }, null)
  const before = projFinish(), after = projFinish(r.changes)

  const addAct = async () => {
    const a = acts.find((x) => x.id === pick); if (!a) return
    try { must(await sb.from('revision_changes').insert({ revision_id: r.id, activity_id: a.id, old_start: a.planned_start, old_finish: a.planned_finish, new_start: a.planned_start, new_finish: a.planned_finish })); setPick(''); onChanged() }
    catch (e) { toast(translateError(e), 'bad') }
  }
  const updChange = async (c, patch) => { try { must(await sb.from('revision_changes').update(patch).eq('id', c.id)); onChanged() } catch (e) { toast(translateError(e), 'bad') } }
  const delChange = async (c) => { try { must(await sb.from('revision_changes').delete().eq('id', c.id)); onChanged() } catch (e) { toast(translateError(e), 'bad') } }
  const submit = async () => { setBusy(true); try { must(await sb.rpc('submit_revision', { rid: r.id })); toast('أُرسل الطلب للاعتماد وأُبلغ المخوّلون'); onChanged() } catch (e) { toast(translateError(e), 'bad') } finally { setBusy(false) } }
  const decide = async (approve) => {
    if (approve && sig.trim() !== profile.full_name.trim()) return toast(`للاعتماد الكتابي اكتب اسمك الكامل كما هو مسجّل: ${profile.full_name}`, 'bad')
    if (!approve && !note.trim()) return toast('اكتب سبب الرفض', 'bad')
    setBusy(true)
    try { must(await sb.rpc('decide_revision', { rid: r.id, approve, sig: sig.trim() || profile.full_name, note: note || null })); toast(approve ? 'اعتُمد التعديل وطُبّق على الجدول' : 'رُفض الطلب'); onChanged(); reload() }
    catch (e) { toast(translateError(e), 'bad') } finally { setBusy(false) }
  }
  const delRev = async () => { try { must(await sb.from('revisions').delete().eq('id', r.id)); onChanged(); onClose() } catch (e) { toast(translateError(e), 'bad') } }

  return (
    <Modal title={`مراجعة ${r.rev_no} — ${r.title}`} onClose={onClose} wide footer={<>
      {editable && <><button className="btn ghost danger-t" onClick={delRev}><Icon n="trash" s={16} />حذف المسودة</button><button className="btn primary" disabled={busy || !r.changes.length} onClick={submit}><Icon n="sign" />إرسال للاعتماد</button></>}
      {canDecide && <>
        <input className="grow" placeholder="ملاحظة القرار" value={note} onChange={(e) => setNote(e.target.value)} />
        <input className="grow" placeholder={`التوقيع: اكتب «${profile.full_name}»`} value={sig} onChange={(e) => setSig(e.target.value)} />
        <button className="btn ghost" disabled={busy} onClick={() => decide(false)}>رفض</button>
        <button className="btn primary" disabled={busy} onClick={() => decide(true)}><Icon n="sign" />اعتماد وتطبيق</button>
      </>}
    </>}>
      <div className="rv">
        <div className="row-a"><Badge tone={REV_STATUS[r.status].tone}>{REV_STATUS[r.status].label}</Badge><Badge>{SOURCES[r.source]}</Badge>{r.letter_ref && <Badge>كتاب {r.letter_ref}</Badge>}{r.rebaseline && <Badge tone="warn">خط أساسي جديد</Badge>}
          {att.data && <a className="btn ghost sm" href={att.data} target="_blank" rel="noreferrer"><Icon n="link" s={16} />المرفق</a>}</div>
        {r.recommendation && <p className="note pre">{r.recommendation}</p>}
        <div className="impact">
          <span>نهاية المشروع الحالية <b>{fmtDate(before)}</b></span>
          <span>بعد التعديل <b className={after > before ? 'bad-t' : after < before ? 'ok-t' : ''}>{fmtDate(after)}</b></span>
          <span>{after === before ? 'لا يؤثر على موعد التسليم' : `${after > before ? 'تأخير' : 'تقديم'} ${Math.abs(diffDays(after, before))} يوماً`}</span>
        </div>
        <div className="scroll">
          <table className="tbl rchanges">
            <thead><tr><th>البند</th><th>البداية الحالية</th><th>البداية الجديدة</th><th>النهاية الحالية</th><th>النهاية الجديدة</th><th>الإزاحة</th>{editable && <th></th>}</tr></thead>
            <tbody>
              {r.changes.map((c) => {
                const a = acts.find((x) => x.id === c.activity_id)
                const shift = c.new_finish && c.old_finish ? diffDays(c.new_finish, c.old_finish) : 0
                return (
                  <tr key={c.id}>
                    <td><b>{a?.code}</b> {a?.name}{c.note && <small className="muted"><br />{c.note}</small>}</td>
                    <td>{fmtDate(c.old_start, false)}</td>
                    <td>{editable ? <input type="date" defaultValue={c.new_start} onBlur={(e) => e.target.value !== c.new_start && updChange(c, { new_start: e.target.value })} /> : <b className={c.new_start !== c.old_start ? 'warn-t' : ''}>{fmtDate(c.new_start, false)}</b>}</td>
                    <td>{fmtDate(c.old_finish, false)}</td>
                    <td>{editable ? <input type="date" defaultValue={c.new_finish} onBlur={(e) => e.target.value !== c.new_finish && updChange(c, { new_finish: e.target.value })} /> : <b className={c.new_finish !== c.old_finish ? 'warn-t' : ''}>{fmtDate(c.new_finish, false)}</b>}</td>
                    <td className={shift > 0 ? 'bad-t num' : shift < 0 ? 'ok-t num' : 'num'}>{shift > 0 ? '+' : ''}{shift} يوم</td>
                    {editable && <td><button className="icon-btn" onClick={() => delChange(c)} aria-label="حذف"><Icon n="x" s={16} /></button></td>}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {editable && (
          <div className="row-a">
            <select value={pick} onChange={(e) => setPick(e.target.value)} className="grow"><option value="">أضف بنداً للتعديل…</option>{acts.filter((a) => !r.changes.some((c) => c.activity_id === a.id)).map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}</select>
            <button className="btn" disabled={!pick} onClick={addAct}><Icon n="plus" />إضافة</button>
          </div>
        )}
        {r.decided_at && <p className="note">{r.status === 'approved' ? 'اعتمده' : 'رفضه'} {person(r.decided_by)} بتوقيع «{r.signature}» في {fmtTime(r.decided_at)}{r.decision_note ? ` — ${r.decision_note}` : ''}</p>}
        {r.status === 'pending' && !can('schedule.approve') && <p className="small muted">بانتظار اعتماد صاحب الصلاحية. سيصلك إشعار بالقرار.</p>}
        <p className="small muted"><a href={`#/p/${pid}/schedule`}>عرض الجدول الزمني</a></p>
      </div>
    </Modal>
  )
}
