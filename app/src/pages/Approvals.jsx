import { useProject } from '../lib/store'
import { sb, must, translateError } from '../lib/supabase'
import { toast } from '../lib/store'
import { fmtDate, UNITS, num } from '../lib/util'
import { Icon, Badge, Empty } from '../components/ui'

const srcOf = (e) =>
  (e.notes || '').startsWith('اقتراح ذكاء') ? ['اقتراح ذكاء', 'brand']
    : e.task_id ? ['من مهمة', 'brand']
    : e.report_id ? ['من التقرير', 'muted']
    : ['تسجيل مباشر', 'muted']

export function Approvals() {
  const { entries, acts, person, reload } = useProject()
  const pend = (entries || []).filter((e) => e.status === 'pending')

  const act = async (e, status) => {
    let note = null
    if (status === 'rejected') { note = prompt('سبب الرفض (اختياري)'); if (note === null) return }
    try {
      must(await sb.from('progress_entries').update({ status, review_note: note }).eq('id', e.id))
      toast(status === 'approved' ? 'اعتُمد الإنجاز وتحدّث الجدول' : 'رُفض الإدخال')
      reload()
    } catch (err) { toast(translateError(err), 'bad') }
  }

  return (
    <div className="page">
      <div className="page-h"><div><h1>بانتظار الاعتماد</h1><p className="muted">كل إدخالات الإنجاز التي سجّلها الفريق وتنتظر اعتماد الإدارة. الاعتماد يُحرّك الجدول فوراً.</p></div></div>
      {pend.length === 0 ? (
        <Empty icon="check" title="لا شيء بانتظار الاعتماد">كل الإدخالات مُعتمدة — الجدول محدّث.</Empty>
      ) : (
        <div className="appr-list">
          {pend.map((e) => {
            const a = acts?.find((x) => x.id === e.activity_id) || {}
            const [sl, st] = srcOf(e)
            const val = e.qty != null ? `${num(e.qty, 2)} ${UNITS[a.unit] || ''}` : `${num(e.percent, 0)}٪`
            return (
              <div className="appr-card" key={e.id}>
                <div className="appr-main">
                  <div className="appr-top"><span className="code">{a.code || '—'}</span><Badge tone={st}>{sl}</Badge></div>
                  <b className="appr-name">{a.name || ''}</b>
                  <div className="appr-meta">
                    <span className="appr-val">{val}</span>
                    <span>{person(e.entered_by)}</span>
                    <span>{fmtDate(e.entry_date, false)}</span>
                  </div>
                  {e.notes && <p className="appr-note">{e.notes}</p>}
                </div>
                <div className="appr-actions">
                  <button className="btn sm primary" onClick={() => act(e, 'approved')}><Icon n="check" s={16} />اعتماد</button>
                  <button className="btn sm ghost" onClick={() => act(e, 'rejected')}>رفض</button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
