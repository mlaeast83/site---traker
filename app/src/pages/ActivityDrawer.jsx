import { useState } from 'react'
import { useProject, useApp, toast, go } from '../lib/store'
import { sb, must, translateError, uploadPhoto } from '../lib/supabase'
import { STATES, UNITS, TASK_STATUS, fmtDate, todayStr, diffDays, num, fmtTime, clamp, suggestUnit } from '../lib/util'
import { Drawer, Ring, Badge, Icon, Field, PhotoPicker, Photo, Lightbox, Avatar, Modal } from '../components/ui'
import { TaskForm, useTasks } from './Tasks'

export function ActivityDrawer({ a, onClose }) {
  const P = useProject()
  const { entries, pid, trade, person, canOnAct, can, members, reload, wbs } = P
  const { isSuper, write, ref, user } = useApp()
  const today = todayStr()
  const mine = entries.filter((e) => e.activity_id === a.id)
  const byQty = a.planned_qty > 0
  const [mode, setMode] = useState(null) // 'progress' | 'edit' | 'task'
  const [lb, setLb] = useState(null)
  const [editE, setEditE] = useState(null)
  const st = STATES[a.state]
  const canEnter = canOnAct(a, 'progress.enter')
  const canVerify = canOnAct(a, 'progress.verify')
  const myRole = members?.find((m) => m.user_id === user.id)?.role
  const canAddTask = can('tasks.assign') || ['site_engineer', 'supervisor'].includes(myRole)
  const T = useTasks(pid)
  const linkedTasks = (T.data || []).filter((t) => t.activity_id === a.id && !t.is_template)
  const doTaskProg = async (t, p) => {
    try {
      must(await sb.rpc('set_task_progress', { task_id: t.id, p }))
      toast(p >= 100 ? 'أُنجزت المهمة — أُرسل الإنجاز للاعتماد' : 'أُعيد فتح المهمة')
      T.reload(); reload()
    } catch (err) { toast(translateError(err), 'bad') }
  }

  const review = async (e, status) => {
    let note = null
    if (status === 'rejected') { note = window.prompt ? prompt('سبب الرفض') : '' ; if (note === null) return }
    try { must(await sb.from('progress_entries').update({ status, review_note: note }).eq('id', e.id)); toast(status === 'approved' ? 'تم الاعتماد' : 'تم الرفض'); reload() }
    catch (err) { toast(translateError(err), 'bad') }
  }
  const del = async (e) => {
    try { must(await sb.from('progress_entries').delete().eq('id', e.id)); toast('تم حذف الإدخال'); reload() } catch (err) { toast(translateError(err), 'bad') }
  }

  const remainingDays = a.state === 'completed' ? 0 : diffDays(a.planned_finish, today)
  const neededRate = byQty && remainingDays > 0 ? (a.planned_qty - a.qty_done) / remainingDays : null

  return (
    <Drawer title={`${a.code} — ${a.name}`} sub={`${wbs.find((w) => w.id === a.wbs_id)?.name || ''} · ${trade(a.trade_id)?.name || 'بدون تخصص'}`} onClose={onClose}>
      <div className="ad-head">
        <Ring value={a.actual_pct} planned={a.planned_pct} size={124} stroke={11} sub={`المخطط ${a.planned_pct.toFixed(0)}%`} />
        <div className="ad-facts">
          <div className="ad-badges"><Badge tone={st.tone} dot>{st.label}</Badge>{a.is_critical ? <Badge tone="bad">مسار حرِج</Badge> : (a.total_float > 0 && <Badge tone="brand">سماح {a.total_float} يوم</Badge>)}</div>
          {byQty && <p><b>{num(a.qty_done, 2)}</b> من {num(a.planned_qty, 2)} {UNITS[a.unit]}</p>}
          {a.state !== 'completed' && remainingDays >= 0 && <p className="small">متبقٍ <b>{remainingDays}</b> يوماً على النهاية المخططة{neededRate ? ` — المطلوب ${num(neededRate, 1)} ${UNITS[a.unit]}/يوم` : ''}</p>}
          {a.state !== 'completed' && remainingDays < 0 && <p className="small bad-t">تجاوز موعد الانتهاء بـ {-remainingDays} يوماً</p>}
          <p className="small muted">المسؤول: {a.responsible_id ? person(a.responsible_id) : 'غير محدد'} · الوزن {num(a.weight, 1)}</p>
        </div>
      </div>

      <table className="dates">
        <thead><tr><th></th><th>البداية</th><th>النهاية</th><th>المدة</th></tr></thead>
        <tbody>
          <tr><th>الأساسي</th><td>{fmtDate(a.baseline_start)}</td><td>{fmtDate(a.baseline_finish)}</td><td>{a.baseline_start ? diffDays(a.baseline_finish, a.baseline_start) + 1 : '—'}</td></tr>
          <tr><th>المخطط الحالي</th><td>{fmtDate(a.planned_start)}</td><td>{fmtDate(a.planned_finish)}</td><td>{diffDays(a.planned_finish, a.planned_start) + 1}</td></tr>
          <tr><th>الفعلي</th><td className={a.actual_start > a.planned_start ? 'warn-t' : ''}>{fmtDate(a.actual_start)}</td><td className={a.actual_finish > a.planned_finish ? 'bad-t' : ''}>{fmtDate(a.actual_finish)}</td><td>{a.actual_start ? diffDays(a.actual_finish || today, a.actual_start) + 1 : '—'}</td></tr>
        </tbody>
      </table>
      {a.notes && <p className="note">{a.notes}</p>}

      <div className="ad-actions">
        {canEnter && a.state !== 'completed' && <button className="btn primary" onClick={() => setMode('progress')}><Icon n="ruler" />تسجيل إنجاز / قياس</button>}
        {canAddTask && <button className="btn" onClick={() => setMode('task')}><Icon n="tasks" />إضافة مهمة</button>}
        {can('schedule.manage') && <button className="btn ghost" onClick={() => setMode('edit')}><Icon n="edit" />إعدادات البند</button>}
        {can('schedule.propose') && <button className="btn ghost" onClick={() => go(`#/p/${pid}/revisions?new=1&a=${a.id}`)}><Icon n="rev" />اقتراح تعديل موعد</button>}
      </div>
      {!canEnter && <p className="small muted">إدخال الإنجاز على هذا البند متاح لأصحاب تخصص «{trade(a.trade_id)?.name}» أو المسؤول عنه.</p>}

      {mode === 'progress' && <ProgressForm a={a} onDone={() => { setMode(null); reload() }} onCancel={() => setMode(null)} write={write} />}
      {mode === 'edit' && <EditAct a={a} members={members} trades={ref.trades} isSuper={isSuper} onDone={() => { setMode(null); reload() }} onCancel={() => setMode(null)} />}
      {mode === 'task' && <div className="card inset"><h4>مهمة مرتبطة بالبند</h4><TaskForm preset={{ activity_id: a.id, title: a.name, trade_id: a.trade_id }} onDone={() => { setMode(null); T.reload() }} onCancel={() => setMode(null)} /></div>}

      <h4 className="sec-h">مهام البند <small>{linkedTasks.length}</small></h4>
      {!linkedTasks.length ? <p className="muted small">لا توجد مهام مرتبطة بهذا البند. أضف مهمة ليدخل إنجازها ضمن إنجاز البند.</p> : (
        <ul className="bnd-tasks">
          {linkedTasks.map((t) => {
            const done = t.status === 'done'
            const late = !done && t.status !== 'cancelled' && t.due_date < today
            const canDo = can('tasks.assign') || t.created_by === user.id || t.assignees?.includes(user.id)
            return (
              <li key={t.id} className={'bt s-' + t.status}>
                <button className="bt-main" onClick={() => go(`#/p/${pid}/tasks?t=${t.id}`)}>
                  <Icon n={done ? 'check' : 'tasks'} s={16} />
                  <span className="bt-title">{t.title}</span>
                </button>
                <div className="bt-side">
                  {!t.is_template && <div className="mbar sm"><span style={{ width: `${t.progress || 0}%` }} /></div>}
                  <Badge tone={late ? 'bad' : TASK_STATUS[t.status].tone}>{late ? 'متأخرة' : TASK_STATUS[t.status].label}</Badge>
                  {canDo && !done && <button className="btn sm primary" onClick={() => doTaskProg(t, 100)}><Icon n="check" s={14} />تم الإنجاز</button>}
                  {canDo && done && <button className="btn sm ghost" onClick={() => doTaskProg(t, 0)}>إعادة فتح</button>}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <h4 className="sec-h">سجل الإنجاز والقياسات <small>{mine.length}</small></h4>
      {!mine.length ? <p className="muted small">لم يُسجَّل أي إنجاز على هذا البند بعد.</p> : (
        <ul className="entries">
          {mine.map((e) => (
            <li key={e.id} className={'en-' + e.status}>
              <Avatar name={person(e.entered_by)} size={28} />
              <div className="en-body">
                <div className="en-top"><b>{e.qty != null ? `+${num(e.qty, 2)} ${UNITS[a.unit]}` : `${e.percent}% تراكمي`}</b>
                  <Badge tone={{ approved: 'ok', pending: 'warn', rejected: 'bad' }[e.status]}>{{ approved: 'معتمد', pending: 'بانتظار الاعتماد', rejected: 'مرفوض' }[e.status]}</Badge></div>
                <small>{fmtDate(e.entry_date)}{e.location ? ` · ${e.location}` : ''} · {person(e.entered_by)} · {fmtTime(e.entered_at)}</small>
                {e.notes && <p>{e.notes}</p>}
                {e.review_note && <p className="small muted">ملاحظة المراجع ({person(e.reviewed_by)}): {e.review_note}</p>}
                {e.photos?.length > 0 && <div className="photos">{e.photos.map((p) => <Photo key={p} path={p} onClick={setLb} />)}</div>}
                <div className="en-act">
                  {e.status === 'pending' && canVerify && <><button className="btn sm primary" onClick={() => review(e, 'approved')}><Icon n="check" s={16} />اعتماد</button><button className="btn sm ghost" onClick={() => review(e, 'rejected')}>رفض</button></>}
                  {isSuper ? <><button className="btn sm ghost" onClick={() => setEditE(e)}><Icon n="edit" s={16} />تعديل</button><button className="btn sm ghost danger-t" onClick={() => { if (confirm('حذف هذا الإدخال نهائياً؟')) del(e) }}><Icon n="trash" s={16} />حذف</button></>
                    : e.status === 'pending' && e.entered_by === user.id && <button className="btn sm ghost" onClick={() => del(e)}><Icon n="trash" s={16} />حذف</button>}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Lightbox url={lb} onClose={() => setLb(null)} />
      {editE && <EntryEdit e={editE} byQty={byQty} unit={UNITS[a.unit]} onClose={() => setEditE(null)} onDone={() => { setEditE(null); reload() }} />}
    </Drawer>
  )
}

function ProgressForm({ a, onDone, onCancel, write }) {
  const { pid } = useProject()
  const byQty = a.planned_qty > 0
  const [date, setDate] = useState(todayStr())
  const [qty, setQty] = useState('')
  const [p, setP] = useState(Math.min(100, Math.round(a.actual_pct + 10)))
  const [loc, setLoc] = useState('')
  const [notes, setNotes] = useState('')
  const [files, setFiles] = useState([])
  const [busy, setBusy] = useState(false)
  const remaining = byQty ? a.planned_qty - a.qty_done : null

  const save = async (e) => {
    e.preventDefault()
    if (byQty && !(Number(qty) > 0)) return toast('أدخل الكمية المنفذة', 'bad')
    if (!byQty && Number(p) < a.actual_pct - 0.01 && !confirm?.('النسبة أقل من الإنجاز الحالي، هل تريد تصحيحها؟')) return
    setBusy(true)
    try {
      const photos = []
      if (files.length) {
        if (!navigator.onLine) toast('الصور لا تُحفظ دون اتصال — سيُرسل الإدخال بدونها', 'warn')
        else for (const f of files) photos.push(await uploadPhoto(pid, f, 'progress'))
      }
      const row = { activity_id: a.id, project_id: pid, entry_date: date, location: loc || null, notes: notes || null, photos, ...(byQty ? { qty: Number(qty) } : { percent: clamp(Number(p), 0, 100) }) }
      const out = await write('progress_entries', row)
      if (out) toast(out[0]?.status === 'approved' ? 'سُجّل الإنجاز واعتُمد' : 'سُجّل الإنجاز وأُرسل للاعتماد')
      onDone()
    } catch (err) { toast(translateError(err), 'bad') } finally { setBusy(false) }
  }
  return (
    <form className="card inset form-grid" onSubmit={save}>
      <h4 className="wide">تسجيل إنجاز — {a.code}</h4>
      <Field label="تاريخ التنفيذ"><input type="date" value={date} max={todayStr()} onChange={(e) => setDate(e.target.value)} /></Field>
      {byQty ? (
        <Field label={`الكمية المنفذة (${UNITS[a.unit]})`} hint={`المتبقي ${num(remaining, 2)} ${UNITS[a.unit]}`}><input type="number" inputMode="decimal" step="any" min="0" value={qty} onChange={(e) => setQty(e.target.value)} autoFocus /></Field>
      ) : (
        <Field label="نسبة الإنجاز التراكمية" hint={`الحالية ${a.actual_pct.toFixed(0)}%`}>
          <div className="slider"><input type="range" min="0" max="100" step="5" value={p} onChange={(e) => setP(e.target.value)} /><input type="number" min="0" max="100" value={p} onChange={(e) => setP(e.target.value)} /><span>%</span></div>
        </Field>
      )}
      <Field label="الموقع / الدور / المنطقة"><input value={loc} onChange={(e) => setLoc(e.target.value)} placeholder="مثال: الدور الثاني — المحور A-C" /></Field>
      <Field label="ملاحظات" wide><textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      <div className="wide"><PhotoPicker files={files} setFiles={setFiles} /></div>
      <div className="wide row-a"><button className="btn primary" disabled={busy}>{busy ? 'جارٍ الحفظ…' : 'حفظ الإنجاز'}</button><button type="button" className="btn ghost" onClick={onCancel}>إلغاء</button></div>
    </form>
  )
}

function EditAct({ a, members, trades, isSuper, onDone, onCancel }) {
  const [f, setF] = useState({ name: a.name, unit: a.unit, planned_qty: a.planned_qty ?? '', weight: a.weight, trade_id: a.trade_id ?? '', responsible_id: a.responsible_id ?? '', notes: a.notes ?? '', planned_start: a.planned_start, planned_finish: a.planned_finish })
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const save = async (e) => {
    e.preventDefault()
    try {
      const row = { name: f.name, unit: f.unit, planned_qty: f.planned_qty === '' ? null : Number(f.planned_qty), weight: Number(f.weight) || 1, trade_id: f.trade_id === '' ? null : Number(f.trade_id), responsible_id: f.responsible_id || null, notes: f.notes || null, updated_at: new Date().toISOString() }
      if (isSuper) Object.assign(row, { planned_start: f.planned_start, planned_finish: f.planned_finish })
      must(await sb.from('activities').update(row).eq('id', a.id)); toast('تم حفظ إعدادات البند'); onDone()
    } catch (err) { toast(translateError(err), 'bad') }
  }
  return (
    <form className="card inset form-grid" onSubmit={save}>
      <h4 className="wide">إعدادات البند وطريقة احتساب الإنجاز</h4>
      <Field label="اسم البند" wide><input value={f.name} onChange={set('name')} /></Field>
      <Field label="طريقة الاحتساب / الوحدة" hint={(() => { const s = suggestUnit(f.name); return s && s !== f.unit ? '' : 'م³ للخرسانة، م² للطلاء والمحارة، طن للحديد…' })()}>
        <select value={f.unit} onChange={set('unit')}>{Object.entries(UNITS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        {(() => { const s = suggestUnit(f.name); return s && s !== f.unit ? <button type="button" className="btn sm ghost sug-btn" onClick={() => setF({ ...f, unit: s })}>الوحدة المقترحة: {UNITS[s]} ✓</button> : null })()}
      </Field>
      <Field label="الكمية المخططة" hint="اتركها فارغة للمتابعة بالنسبة المئوية"><input type="number" step="any" value={f.planned_qty} onChange={set('planned_qty')} disabled={f.unit === '%'} /></Field>
      <Field label="الوزن النسبي" hint="يؤثر في نسبة إنجاز المشروع (افتراضياً المدة أو القيمة)"><input type="number" step="any" value={f.weight} onChange={set('weight')} /></Field>
      <Field label="التخصص"><select value={f.trade_id} onChange={set('trade_id')}><option value="">—</option>{trades.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
      <Field label="المسؤول عن البند"><select value={f.responsible_id} onChange={set('responsible_id')}><option value="">—</option>{members.map((m) => <option key={m.user_id} value={m.user_id}>{m.profile.full_name}</option>)}</select></Field>
      <Field label="بداية مخططة" hint={isSuper ? '' : 'التواريخ تتغير عبر طلب تعديل معتمد'}><input type="date" value={f.planned_start} onChange={set('planned_start')} disabled={!isSuper} /></Field>
      <Field label="نهاية مخططة"><input type="date" value={f.planned_finish} onChange={set('planned_finish')} disabled={!isSuper} /></Field>
      <Field label="ملاحظات" wide><textarea rows={2} value={f.notes} onChange={set('notes')} /></Field>
      <div className="wide row-a"><button className="btn primary">حفظ</button><button type="button" className="btn ghost" onClick={onCancel}>إلغاء</button></div>
    </form>
  )
}

function EntryEdit({ e, byQty, unit, onClose, onDone }) {
  const [f, setF] = useState({ v: byQty ? e.qty ?? '' : e.percent ?? '', entry_date: e.entry_date, location: e.location || '', notes: e.notes || '', status: e.status })
  const set = (k) => (ev) => setF((x) => ({ ...x, [k]: ev.target.value }))
  const save = async () => {
    const v = Number(f.v)
    if (!(v >= 0) || (!byQty && v > 100)) return toast('قيمة غير صحيحة', 'bad')
    try {
      must(await sb.from('progress_entries').update({ [byQty ? 'qty' : 'percent']: v, entry_date: f.entry_date, location: f.location || null, notes: f.notes || null, status: f.status }).eq('id', e.id))
      toast('حُفظ التعديل'); onDone()
    } catch (err) { toast(translateError(err), 'bad') }
  }
  return (
    <Modal title="تعديل إدخال إنجاز" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>إلغاء</button><button className="btn primary" onClick={save}>حفظ</button></>}>
      <div className="form-grid">
        <Field label={byQty ? `الكمية (${unit})` : 'النسبة التراكمية %'}><input type="number" inputMode="decimal" value={f.v} onChange={set('v')} /></Field>
        <Field label="التاريخ"><input type="date" value={f.entry_date} onChange={set('entry_date')} /></Field>
        <Field label="الموقع / المحور"><input value={f.location} onChange={set('location')} /></Field>
        <Field label="الحالة"><select value={f.status} onChange={set('status')}><option value="approved">معتمد</option><option value="pending">بانتظار الاعتماد</option><option value="rejected">مرفوض</option></select></Field>
        <Field label="ملاحظات" wide><textarea value={f.notes} onChange={set('notes')} /></Field>
      </div>
    </Modal>
  )
}

// Quick inline progress recorder — one tap from «مهامي اليوم» or a schedule item.
export function QuickProgress({ a, onClose, onDone }) {
  const { pid } = useProject()
  const { write } = useApp()
  const byQty = a.planned_qty > 0
  const [v, setV] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const remaining = byQty ? Math.max(0, Number(a.planned_qty) - Number(a.qty_done)) : null
  const submit = async () => {
    const val = Number(v)
    if (v === '' || isNaN(val)) return toast(byQty ? 'أدخل الكمية المنفذة' : 'أدخل النسبة', 'bad')
    if (byQty && !(val > 0)) return toast('الكمية يجب أن تكون أكبر من صفر', 'bad')
    setBusy(true)
    try {
      const row = { activity_id: a.id, project_id: pid, entry_date: todayStr(), notes: note || null, ...(byQty ? { qty: val } : { percent: clamp(val, 0, 100) }) }
      const out = await write('progress_entries', row, { op: 'insert' })
      toast(out === null ? 'سيُسجَّل عند عودة الاتصال' : 'سُجّل إنجاز اليوم على البند')
      onDone?.(); onClose()
    } catch (e) { toast(translateError(e), 'bad') } finally { setBusy(false) }
  }
  return (
    <Modal title={`تسجيل سريع — ${a.code}`} onClose={onClose} footer={<>
      <button className="btn ghost" onClick={onClose}>إلغاء</button>
      <button className="btn primary" disabled={busy} onClick={submit}>{busy ? '…' : 'تسجيل'}</button>
    </>}>
      <div className="qp">
        <p className="qp-name"><b>{a.name}</b></p>
        <p className="muted small">{byQty ? `المنجز ${num(a.qty_done, 1)} / ${num(a.planned_qty)} ${UNITS[a.unit]} — المتبقي ${num(remaining, 1)}` : `${num(a.actual_pct, 0)}% منجز حتى الآن`}</p>
        <Field label={byQty ? `الكمية المنفذة اليوم (${UNITS[a.unit]})` : 'النسبة التراكمية المنجزة %'}>
          <input type="number" inputMode="decimal" step="any" min="0" autoFocus value={v} onChange={(e) => setV(e.target.value)} />
        </Field>
        <button type="button" className="btn ghost sm" onClick={() => setV(String(byQty ? remaining : 100))}><Icon n="check" s={14} />تمّ البند كاملاً</button>
        <Field label="ملاحظة (اختياري)"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}
