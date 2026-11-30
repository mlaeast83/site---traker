import { useState } from 'react'
import { useApp, go, toast } from '../lib/store'
import { sb, must, translateError } from '../lib/supabase'
import { projectMetrics, fmtDate, groupBy } from '../lib/util'
import { Ring, Badge, Modal, Field, Empty, Loading, useAsync, Icon } from '../components/ui'
import { ImportBox, importInto } from '../components/Importer'

export function Portfolio() {
  const { projects, isSuper, reloadBase } = useApp()
  const [adding, setAdding] = useState(false)
  const stats = useAsync(async () => {
    if (!projects.length) return new Map()
    const acts = must(await sb.from('v_activities').select('project_id,weight,planned_pct,actual_pct,state,planned_start,planned_finish,baseline_start,baseline_finish').in('project_id', projects.map((p) => p.id)))
    const g = groupBy(acts.map((a) => ({ ...a, weight: +a.weight, planned_pct: +a.planned_pct, actual_pct: +a.actual_pct })), 'project_id')
    return new Map([...g].map(([k, v]) => [k, projectMetrics(v)]))
  }, [projects.map((p) => p.id).join()])

  return (
    <div className="page">
      <div className="page-h">
        <div><h1>المشاريع</h1><p className="muted">نظرة على كل المشاريع المسندة إليك — اضغط أي مشروع لفتح لوحة متابعته.</p></div>
        {isSuper && <button className="btn primary" onClick={() => setAdding(true)}><Icon n="plus" />مشروع جديد</button>}
      </div>
      {stats.loading && <Loading />}
      {!projects.length && !stats.loading && (
        <Empty icon="helmet" title="لا توجد مشاريع بعد">
          {isSuper ? 'أنشئ أول مشروع واستورد جدوله الزمني.' : 'لم تتم إضافتك إلى أي مشروع بعد. تواصل مع مدير المشروع.'}
        </Empty>
      )}
      <div className="proj-grid">
        {projects.map((p) => {
          const m = stats.data?.get(p.id)
          const late = m ? (m.counts.behind || 0) + (m.counts.late_start || 0) + (m.counts.overdue || 0) : 0
          return (
            <button key={p.id} className="proj-card" onClick={() => go(`#/p/${p.id}`)} style={{ '--pc': p.color }}>
              <div className="pc-top"><span className="pc-code">{p.code}</span><Badge tone={p.status === 'active' ? 'brand' : 'muted'}>{{ active: 'قيد التنفيذ', planning: 'تخطيط', on_hold: 'متوقف', completed: 'منتهٍ' }[p.status]}</Badge></div>
              <h3>{p.name}</h3>
              {m ? (
                <div className="pc-body">
                  <Ring value={m.actual} planned={m.planned} size={96} stroke={9} sub="فعلي" />
                  <dl>
                    <div><dt>المخطط حتى اليوم</dt><dd>{m.planned.toFixed(1)}%</dd></div>
                    <div><dt>مؤشر الأداء SPI</dt><dd className={m.spi < 0.9 ? 'bad-t' : m.spi < 1 ? 'warn-t' : 'ok-t'}>{m.spi.toFixed(2)}</dd></div>
                    <div><dt>بنود متأخرة</dt><dd className={late ? 'bad-t' : ''}>{late}</dd></div>
                    <div><dt>الانتهاء المخطط</dt><dd>{fmtDate(m.finish)}</dd></div>
                  </dl>
                </div>
              ) : <p className="muted small">لا توجد بنود بعد</p>}
            </button>
          )
        })}
      </div>
      {adding && <NewProject onClose={() => setAdding(false)} onDone={async (id) => { await reloadBase(); go(`#/p/${id}`) }} />}
    </div>
  )
}

function NewProject({ onClose, onDone }) {
  const { user } = useApp()
  const [f, setF] = useState({ code: '', name: '', client: '', consultant: '', location: '', start_date: '', finish_date: '' })
  const [items, setItems] = useState([])
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const save = async () => {
    if (!f.code || !f.name) return toast('الرمز والاسم مطلوبان', 'bad')
    setBusy(true)
    try {
      const s = items.length ? items.reduce((m, x) => (x.start < m ? x.start : m), items[0].start) : f.start_date || null
      const e = items.length ? items.reduce((m, x) => (x.finish > m ? x.finish : m), items[0].finish) : f.finish_date || null
      const p = must(await sb.from('projects').insert({ ...f, start_date: s, finish_date: e, created_by: user.id }).select().single())
      must(await sb.from('project_members').insert({ project_id: p.id, user_id: user.id, role: 'admin' }))
      if (items.length) await importInto(p.id, items)
      toast('تم إنشاء المشروع'); onDone(p.id)
    } catch (err) { toast(translateError(err), 'bad') } finally { setBusy(false) }
  }
  return (
    <Modal title="مشروع جديد" onClose={onClose} wide footer={<><button className="btn ghost" onClick={onClose}>إلغاء</button><button className="btn primary" disabled={busy} onClick={save}>{busy ? 'جارٍ الإنشاء…' : 'إنشاء المشروع'}</button></>}>
      <div className="form-grid">
        <Field label="رمز المشروع"><input value={f.code} onChange={set('code')} placeholder="B2" /></Field>
        <Field label="اسم المشروع"><input value={f.name} onChange={set('name')} /></Field>
        <Field label="المالك"><input value={f.client} onChange={set('client')} /></Field>
        <Field label="المكتب الاستشاري"><input value={f.consultant} onChange={set('consultant')} /></Field>
        <Field label="الموقع"><input value={f.location} onChange={set('location')} /></Field>
        <Field label="تاريخ البدء"><input type="date" value={f.start_date} onChange={set('start_date')} /></Field>
      </div>
      <ImportBox onParsed={setItems} />
      {items.length > 0 && (
        <div className="scroll mini-table"><table><thead><tr><th>الرمز</th><th>البند</th><th>المجموعة</th><th>البداية</th><th>النهاية</th></tr></thead>
          <tbody>{items.slice(0, 8).map((x) => <tr key={x.code}><td>{x.code}</td><td>{x.name}</td><td>{x.wbs}</td><td>{x.start}</td><td>{x.finish}</td></tr>)}</tbody></table>
          {items.length > 8 && <p className="small muted">و{items.length - 8} بنداً آخر…</p>}
        </div>
      )}
    </Modal>
  )
}
