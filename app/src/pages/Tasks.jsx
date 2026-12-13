import { useState, useEffect } from 'react'
import { useProject, useApp, useRoute, toast, go } from '../lib/store'
import { sb, must, translateError } from '../lib/supabase'
import { todayStr, addDays, weekStart, monthStart, monthEnd, fmtDate, TASK_STATUS, PRIORITY, PERIOD, diffDays } from '../lib/util'
import { Icon, Badge, Tabs, Empty, Modal, Field, Avatar, useAsync, Loading } from '../components/ui'

export function useTasks(pid, deps = []) {
  return useAsync(async () => must(await sb.from('tasks').select('*').eq('project_id', pid).order('due_date')), [pid, ...deps])
}

export function Tasks() {
  const { pid, can, person, acts, members } = useProject()
  const { user } = useApp()
  const myRole = members?.find((m) => m.user_id === user.id)?.role
  const canAdd = can('tasks.assign') || ['site_engineer', 'supervisor'].includes(myRole)
  const { query } = useRoute()
  const T = useTasks(pid)
  const [view, setView] = useState(query.v || 'today')
  const [scope, setScope] = useState(can('tasks.view_all') || can('tasks.assign') ? 'all' : 'mine')
  const [adding, setAdding] = useState(false)
  const today = todayStr()
  const openT = T.data?.find((t) => t.id === query.t)

  const all = (T.data || []).filter((t) => !t.is_template)
  const kids = {}
  for (const t of all) if (t.parent_id) (kids[t.parent_id] = kids[t.parent_id] || []).push(t)
  // managers see top-level tasks (subtasks appear nested inside); a person sees their own items, subtasks included
  const scoped = scope === 'mine'
    ? all.filter((t) => t.assignees.includes(user.id) || t.created_by === user.id)
    : all.filter((t) => !t.parent_id)
  const ws = weekStart(today), we = addDays(ws, 6), ms = monthStart(today), me = monthEnd(today)
  const open = (t) => !['done', 'cancelled'].includes(t.status)
  const sets = {
    today: scoped.filter((t) => (t.start_date <= today && t.due_date >= today) || (open(t) && t.due_date < today) || (t.status === 'done' && t.completed_at?.slice(0, 10) === today)),
    week: scoped.filter((t) => t.due_date >= ws && t.start_date <= we),
    month: scoped.filter((t) => t.due_date >= ms && t.start_date <= me),
    late: scoped.filter((t) => open(t) && t.due_date < today),
    all: scoped,
  }
  const templates = (T.data || []).filter((t) => t.is_template)
  const list = view === 'templates' ? templates : sets[view]
  const cols = ['todo', 'in_progress', 'blocked', 'done']

  return (
    <div className="page">
      <div className="page-h">
        <div><h1>المهام</h1><p className="muted">مهام يومية وأسبوعية وشهرية لكل تخصص — يصل لكل شخص ما هو مطلوب منه، وتُتابعه المستويات الأعلى.</p></div>
        <div className="row-a">
          {(can('tasks.view_all') || can('tasks.assign')) && <Tabs value={scope} onChange={setScope} items={[['all', 'كل المهام'], ['mine', 'مهامي']]} />}
          {canAdd && <button className="btn primary" onClick={() => setAdding(true)}><Icon n="plus" />{can('tasks.assign') ? 'مهمة جديدة' : 'إضافة مهمة'}</button>}
        </div>
      </div>
      <div className="chips">
        {[['today', 'اليوم'], ['week', 'هذا الأسبوع'], ['month', 'هذا الشهر'], ['late', 'المتأخرة'], ['all', 'الكل'], ['templates', 'المتكررة']].map(([k, l]) => (
          <button key={k} className={'chip' + (view === k ? ' on' : '') + (k === 'late' && sets.late.length ? ' alert' : '')} onClick={() => setView(k)}>{l}<em>{k === 'templates' ? templates.length : sets[k].length}</em></button>
        ))}
      </div>
      {T.loading ? <Loading /> : T.error ? <div className="card err">{T.error}</div> : !list.length ? (
        <Empty icon="tasks" title="لا توجد مهام هنا">{view === 'templates' ? 'المهام المتكررة تُنشئ نسخة جديدة تلقائياً كل يوم أو أسبوع أو شهر.' : 'أضف مهمة أو غيّر الفترة.'}</Empty>
      ) : view === 'templates' ? (
        <div className="tlist">{list.map((t) => <TaskCard key={t.id} t={t} sub={kids[t.id]} person={person} acts={acts} onOpen={() => go(`#/p/${pid}/tasks?t=${t.id}`)} />)}</div>
      ) : (
        <div className="kanban">
          {cols.map((c) => {
            const items = list.filter((t) => t.status === c)
            return (
              <section key={c} className={'kcol k-' + c}>
                <h3>{TASK_STATUS[c].label}<em>{items.length}</em></h3>
                {items.map((t) => <TaskCard key={t.id} t={t} sub={kids[t.id]} person={person} acts={acts} today={today} onOpen={() => go(`#/p/${pid}/tasks?t=${t.id}`)} onProg={async (p) => { await setTaskProgress(t, p); T.reload() }} me={user.id} />)}
              </section>
            )
          })}
        </div>
      )}
      {adding && <Modal title={can('tasks.assign') ? 'مهمة جديدة' : 'إضافة مهمة من أعمالي'} onClose={() => setAdding(false)} wide><TaskForm onDone={() => { setAdding(false); T.reload() }} onCancel={() => setAdding(false)} /></Modal>}
      {openT && <TaskDetail t={openT} onClose={() => go(`#/p/${pid}/tasks`)} onChanged={T.reload} />}
    </div>
  )
}

async function setStatus(t, status, extra = {}) {
  try { must(await sb.from('tasks').update({ status, ...extra }).eq('id', t.id)); toast({ in_progress: 'بدأ العمل على المهمة', done: 'أُنجزت المهمة', blocked: 'سُجّلت المهمة متوقفة' }[status] || 'تم التحديث') }
  catch (e) { toast(translateError(e), 'bad') }
}

// Leaf-task progress/completion through the secure RPC (sets status + completed_by/at).
async function setTaskProgress(t, p) {
  try { must(await sb.rpc('set_task_progress', { task_id: t.id, p })); toast(p >= 100 ? 'أُنجزت المهمة ✓' : p > 0 ? 'حُفظ التقدم' : 'أُعيد فتح المهمة') }
  catch (e) { toast(translateError(e), 'bad') }
}

export function TaskCard({ t, sub = [], person, acts, today = todayStr(), onOpen, onProg, me }) {
  const late = !['done', 'cancelled'].includes(t.status) && t.due_date < today
  const act = t.activity_id && acts.find((a) => a.id === t.activity_id)
  const mine = me && (t.assignees.includes(me) || t.created_by === me)
  const subDone = sub.filter((s) => s.status === 'done').length
  return (
    <article className={'tcard' + (late ? ' late' : '') + ' p-' + t.priority}>
      <button className="tc-main" onClick={onOpen}>
        <div className="tc-top">
          <Badge tone={t.period === 'once' ? 'muted' : 'brand'}>{t.is_template ? `متكررة ${PERIOD[t.period]}` : PERIOD[t.period]}</Badge>
          {t.priority !== 'normal' && <Badge tone={t.priority === 'low' ? 'muted' : 'bad'}>{PRIORITY[t.priority]}</Badge>}
          {late && <Badge tone="bad">متأخرة {diffDays(today, t.due_date)} يوم</Badge>}
        </div>
        <b>{t.title}</b>
        {act && <small className="muted">{act.code} — {act.name}</small>}
        <div className="tc-meta">
          <span><Icon n="clock" s={14} />{t.start_date === t.due_date ? fmtDate(t.due_date, false) : `${fmtDate(t.start_date, false)} ← ${fmtDate(t.due_date, false)}`}</span>
          <span className="avs">{t.assignees.slice(0, 4).map((u) => <Avatar key={u} name={person(u)} size={22} />)}{t.assignees.length > 4 && <small>+{t.assignees.length - 4}</small>}</span>
        </div>
        {sub.length > 0 && <small className={'subchip' + (subDone === sub.length ? ' done' : '')}><Icon n="tasks" s={13} />{subDone}/{sub.length} مهام فرعية</small>}
        {!t.is_template && <div className="tc-prog"><div className="mbar"><span style={{ width: `${t.progress || 0}%` }} /></div><em>{t.progress || 0}%</em></div>}
      </button>
      {mine && !t.is_template && (
        sub.length ? <div className="tc-act"><span className="muted sub-note">تُنجَز بإنجاز فروعها</span></div> : (
          <label className="tc-check" onClick={(e) => e.stopPropagation()}>
            <input type="checkbox" checked={t.status === 'done'} onChange={(e) => onProg?.(e.target.checked ? 100 : 0)} />
            <span>{t.status === 'done' ? 'منجزة' : 'تعليم كمنجزة'}</span>
          </label>
        )
      )}
    </article>
  )
}

function TaskDetail({ t, onClose, onChanged }) {
  const { person, acts, can, pid } = useProject()
  const { user } = useApp()
  const [note, setNote] = useState(t.result_note || '')
  const [prog, setProg] = useState(t.progress)
  const [edit, setEdit] = useState(false)
  const [addingSub, setAddingSub] = useState(false)
  const [parent, setParent] = useState(null)
  const manage = can('tasks.assign') || t.created_by === user.id
  const mine = t.assignees.includes(user.id) || t.created_by === user.id || can('tasks.assign')
  const act = acts.find((a) => a.id === t.activity_id)
  const K = useAsync(async () => must(await sb.from('tasks').select('*').eq('parent_id', t.id).order('due_date')), [t.id])
  const subs = K.data || []
  const rollupProg = t.parent_id ? null : t.progress
  useEffect(() => { if (t.parent_id) sb.from('tasks').select('id,title').eq('id', t.parent_id).maybeSingle().then(({ data }) => setParent(data)) }, [t.parent_id])
  const upd = async (patch) => { await setStatus(t, patch.status || t.status, patch); onChanged() }
  const del = async () => { try { must(await sb.from('tasks').delete().eq('id', t.id)); toast(subs.length ? 'حُذفت المهمة ومهامها الفرعية' : 'حُذفت المهمة'); onChanged(); onClose() } catch (e) { toast(translateError(e), 'bad') } }
  const saveNote = async () => { if (note !== (t.result_note || '')) must(await sb.from('tasks').update({ result_note: note }).eq('id', t.id)) }
  const doProg = async (p) => { try { await saveNote(); must(await sb.rpc('set_task_progress', { task_id: t.id, p })); toast(p >= 100 ? 'أُنجزت المهمة ✓' : 'حُفظ التقدم'); onChanged() } catch (e) { toast(translateError(e), 'bad') } }
  const subProg = async (s, p) => { try { must(await sb.rpc('set_task_progress', { task_id: s.id, p })); K.reload(); onChanged() } catch (e) { toast(translateError(e), 'bad') } }
  if (edit) return <Modal title="تعديل المهمة" onClose={() => setEdit(false)} wide><TaskForm task={t} onDone={() => { setEdit(false); onChanged() }} onCancel={() => setEdit(false)} /></Modal>
  if (addingSub) return <Modal title={`مهمة فرعية ضمن: ${t.title}`} onClose={() => setAddingSub(false)} wide><TaskForm preset={{ parent_id: t.id, activity_id: t.activity_id || '', trade_id: t.trade_id ?? '', start_date: t.start_date, due_date: t.due_date }} onDone={() => { setAddingSub(false); K.reload(); onChanged() }} onCancel={() => setAddingSub(false)} /></Modal>
  return (
    <Modal title={t.title} onClose={onClose} footer={mine && !t.is_template && <>
      {t.status !== 'done' && <button className="btn ghost" onClick={() => upd({ status: 'blocked', result_note: note })}>متوقفة (مع السبب)</button>}
      {!subs.length && <button className="btn" onClick={() => doProg(Number(prog))}>حفظ التقدم</button>}
      {!subs.length && t.status !== 'done' && <button className="btn primary" onClick={() => doProg(100)}><Icon n="check" />تم الإنجاز</button>}
    </>}>
      <div className="td">
        {parent && <a className="parent-link" href={`#/p/${pid}/tasks?t=${parent.id}`}><Icon n="up" s={14} />ضمن مهمة: {parent.title}</a>}
        <div className="row-a"><Badge tone={TASK_STATUS[t.status].tone}>{TASK_STATUS[t.status].label}</Badge><Badge>{t.is_template ? `متكررة ${PERIOD[t.period]}` : PERIOD[t.period]}</Badge><Badge tone={t.priority === 'normal' ? 'muted' : 'bad'}>أولوية {PRIORITY[t.priority]}</Badge></div>
        {t.description && <p>{t.description}</p>}
        <dl className="kv">
          <div><dt>الفترة</dt><dd>{fmtDate(t.start_date)} ← {fmtDate(t.due_date)}</dd></div>
          <div><dt>المكلّفون</dt><dd>{t.assignees.map(person).join('، ') || '—'}</dd></div>
          <div><dt>أنشأها</dt><dd>{person(t.created_by)}</dd></div>
          {act && <div><dt>البند</dt><dd><a href={`#/p/${pid}/schedule?a=${act.id}`}>{act.code} — {act.name}</a></dd></div>}
          {t.completed_at && <div><dt>أُنجزت</dt><dd>{fmtDate(t.completed_at)} — {person(t.completed_by)}</dd></div>}
        </dl>

        {/* subtasks */}
        {(subs.length > 0 || manage) && !t.is_template && <div className="subs">
          <div className="subs-h"><h4>المهام الفرعية {subs.length > 0 && <span className="muted">({subs.filter((s) => s.status === 'done').length}/{subs.length})</span>}</h4>
            {manage && <button className="btn sm ghost" onClick={() => setAddingSub(true)}><Icon n="plus" s={14} />إضافة فرع</button>}</div>
          {subs.length > 0 && <div className="mbar big"><span style={{ width: `${rollupProg}%` }} /></div>}
          <ul className="sublist">
            {subs.map((s) => {
              const sLate = !['done', 'cancelled'].includes(s.status) && s.due_date < todayStr()
              const canS = s.assignees.includes(user.id) || manage
              return (
                <li key={s.id} className={'subitem s-' + s.status}>
                  <button className="si-main" onClick={() => go(`#/p/${pid}/tasks?t=${s.id}`)}>
                    <Icon n={s.status === 'done' ? 'check' : 'chev'} s={15} />
                    <span className="si-t"><b>{s.title}</b><small className="muted">{s.assignees.map(person).join('، ') || 'غير مُكلّف'} · {fmtDate(s.due_date, false)}{sLate ? ' · متأخرة' : ''}</small></span>
                  </button>
                  <div className="si-a">
                    <Badge tone={TASK_STATUS[s.status].tone}>{TASK_STATUS[s.status].label}</Badge>
                    {canS && s.status !== 'done' && <button className="btn sm primary" onClick={() => subProg(s, 100)}><Icon n="check" s={13} /></button>}
                    {canS && s.status === 'done' && <button className="btn sm ghost" onClick={() => subProg(s, 0)}>إعادة</button>}
                  </div>
                </li>
              )
            })}
          </ul>
          {subs.length > 0 && <p className="small muted">تقدّم المهمة الأم يُحسب تلقائياً من فروعها.</p>}
        </div>}

        {mine && !t.is_template && !subs.length && <>
          <Field label={`نسبة التقدم ${prog}%`}><input type="range" min="0" max="100" step="10" value={prog} onChange={(e) => setProg(e.target.value)} /></Field>
          <Field label="ملاحظات التنفيذ / سبب التوقف"><textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </>}
        {!mine && t.result_note && <p className="note">{t.result_note}</p>}
        {manage && <div className="row-a"><button className="btn ghost sm" onClick={() => setEdit(true)}><Icon n="edit" s={16} />تعديل</button><button className="btn ghost sm danger-t" onClick={del}><Icon n="trash" s={16} />حذف</button></div>}
      </div>
    </Modal>
  )
}

export function TaskForm({ task, preset = {}, onDone, onCancel }) {
  const { pid, members, teams, teamMembers, acts, can } = useProject()
  const { user, ref } = useApp()
  const today = todayStr()
  const [f, setF] = useState(() => task ? { ...task } : {
    title: '', description: '', period: 'once', is_template: false, assignees: can('tasks.assign') ? [] : [user.id], team_id: '', trade_id: '', activity_id: '', priority: 'normal', start_date: today, due_date: today, ...preset,
  })
  const [tradeFilter, setTradeFilter] = useState(preset.trade_id || '')
  const [busy, setBusy] = useState(false)
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }))
  const people = members.filter((m) => !tradeFilter || !m.trades?.length || m.trades.includes(Number(tradeFilter)))
  const toggle = (id) => set('assignees', f.assignees.includes(id) ? f.assignees.filter((x) => x !== id) : [...f.assignees, id])
  const onPeriod = (p) => {
    const s = f.start_date
    const due = p === 'daily' || p === 'once' ? s : p === 'weekly' ? addDays(weekStart(s), 4) : monthEnd(s)
    setF((x) => ({ ...x, period: p, due_date: p === 'once' ? x.due_date : due, is_template: p === 'once' ? false : x.is_template }))
  }
  const assignTeam = (tid) => {
    set('team_id', tid)
    if (tid) { const ids = teamMembers.filter((x) => x.team_id === tid).map((x) => x.user_id); setF((x) => ({ ...x, team_id: tid, assignees: [...new Set([...x.assignees, ...ids])] })) }
  }
  const save = async (e) => {
    e.preventDefault()
    if (!f.title.trim()) return toast('عنوان المهمة مطلوب', 'bad')
    if (!f.assignees.length && !f.team_id) return toast('اختر شخصاً أو فريقاً', 'bad')
    if (f.due_date < f.start_date) return toast('تاريخ الاستحقاق قبل البداية', 'bad')
    setBusy(true)
    try {
      const row = {
        project_id: pid, title: f.title.trim(), description: f.description || null, period: f.period, is_template: !!f.is_template,
        assignees: f.assignees, team_id: f.team_id || null, trade_id: f.trade_id === '' ? null : Number(f.trade_id), activity_id: f.activity_id || null,
        parent_id: f.parent_id || null,
        priority: f.priority, start_date: f.start_date, due_date: f.is_template ? f.start_date : f.due_date,
      }
      if (task) must(await sb.from('tasks').update(row).eq('id', task.id))
      else {
        const created = must(await sb.from('tasks').insert(row).select().single())
        if (row.is_template && row.start_date <= today) {
          const s = row.period === 'daily' ? today : row.period === 'weekly' ? weekStart(today) : monthStart(today)
          const d = row.period === 'daily' ? today : row.period === 'weekly' ? addDays(s, 4) : monthEnd(today)
          must(await sb.from('tasks').insert({ ...row, is_template: false, template_id: created.id, start_date: s, due_date: d }))
        }
      }
      toast(task ? 'حُدّثت المهمة' : row.is_template ? 'أُنشئت المهمة المتكررة ووُزّعت نسخة اليوم' : 'أُنشئت المهمة وأُبلغ المكلّفون')
      onDone()
    } catch (err) { toast(translateError(err), 'bad') } finally { setBusy(false) }
  }
  return (
    <form className="form-grid" onSubmit={save}>
      <Field label="عنوان المهمة" wide><input value={f.title} onChange={(e) => set('title', e.target.value)} autoFocus /></Field>
      <Field label="التفاصيل / المطلوب تسليمه" wide><textarea rows={2} value={f.description || ''} onChange={(e) => set('description', e.target.value)} /></Field>
      {!f.parent_id && <Field label="نوع المهمة"><select value={f.period} onChange={(e) => onPeriod(e.target.value)}>{Object.entries(PERIOD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>}
      {!f.parent_id && f.period !== 'once' && !task?.template_id && can('tasks.assign') && (
        <label className="check"><input type="checkbox" checked={!!f.is_template} onChange={(e) => set('is_template', e.target.checked)} /><span>تتكرر تلقائياً كل {f.period === 'daily' ? 'يوم عمل' : f.period === 'weekly' ? 'أسبوع (الأحد–الخميس)' : 'شهر'}</span></label>
      )}
      <Field label="الأولوية"><select value={f.priority} onChange={(e) => set('priority', e.target.value)}>{Object.entries(PRIORITY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      <Field label={f.is_template ? 'يبدأ التكرار من' : 'البداية'}><input type="date" value={f.start_date} onChange={(e) => set('start_date', e.target.value)} /></Field>
      {!f.is_template && <Field label="الاستحقاق"><input type="date" value={f.due_date} onChange={(e) => set('due_date', e.target.value)} /></Field>}
      <Field label="البند المرتبط (اختياري)" wide><select value={f.activity_id || ''} onChange={(e) => set('activity_id', e.target.value)}><option value="">—</option>{acts.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}</select></Field>
      {can('tasks.assign') && <>
        <Field label="التخصص"><select value={f.trade_id ?? ''} onChange={(e) => { set('trade_id', e.target.value); setTradeFilter(e.target.value) }}><option value="">كل التخصصات</option>{ref.trades.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
        <Field label="فريق (يُضاف أعضاؤه تلقائياً)"><select value={f.team_id || ''} onChange={(e) => assignTeam(e.target.value)}><option value="">—</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
        <div className="field wide"><span>المكلّفون ({f.assignees.length}) — يمكن تكليف أكثر من شخص بأكثر من تخصص</span>
          <div className="people">
            {people.map((m) => (
              <label key={m.user_id} className={'person' + (f.assignees.includes(m.user_id) ? ' on' : '')}>
                <input type="checkbox" checked={f.assignees.includes(m.user_id)} onChange={() => toggle(m.user_id)} />
                <Avatar name={m.profile.full_name} size={26} /><span><b>{m.profile.full_name}</b><small>{ref.roles.find((r) => r.code === m.role)?.name}</small></span>
              </label>
            ))}
          </div>
        </div>
      </>}
      <div className="wide row-a"><button className="btn primary" disabled={busy}>{busy ? '…' : task ? 'حفظ التعديلات' : 'إنشاء وتوزيع المهمة'}</button>{onCancel && <button type="button" className="btn ghost" onClick={onCancel}>إلغاء</button>}</div>
    </form>
  )
}
