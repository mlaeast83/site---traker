import { useMemo } from 'react'
import { useProject } from '../lib/store'
import { fmtDate, UNITS, num, dayName } from '../lib/util'
import { Icon, Badge, Empty } from '../components/ui'

const srcOf = (e) =>
  (e.notes || '').startsWith('اقتراح ذكاء') ? ['ذكاء', 'brand']
    : e.task_id ? ['مهمة', 'brand']
    : e.report_id ? ['تقرير', 'muted']
    : ['مباشر', 'muted']

// التقرير اليومي التلقائي — يجمع كل إنجاز معتمد، مجمّعاً بحسب اليوم، دون كتابة يدوية
export function DailyLog() {
  const { entries, acts, person } = useProject()

  const days = useMemo(() => {
    const appr = (entries || []).filter((e) => e.status === 'approved')
    const byDay = {}
    for (const e of appr) {
      const d = (e.entry_date || '').slice(0, 10)
      if (!d) continue
      ;(byDay[d] ||= []).push(e)
    }
    return Object.keys(byDay).sort().reverse().map((d) => ({
      date: d,
      rows: byDay[d].sort((a, b) => (b.reviewed_at || '').localeCompare(a.reviewed_at || '')),
    }))
  }, [entries])

  return (
    <div className="page">
      <div className="page-h">
        <div>
          <h1>سجل الإنجاز اليومي</h1>
          <p className="muted">كل إنجاز اعتمدته الإدارة، مرتّباً بالأيام تلقائياً — دون كتابة تقرير يدوي.</p>
        </div>
      </div>

      {days.length === 0 ? (
        <Empty icon="report" title="لا يوجد إنجاز معتمد بعد">
          بمجرد اعتماد أول إدخال إنجاز سيظهر هنا يوماً بيوم.
        </Empty>
      ) : (
        <div className="dlog">
          {days.map(({ date, rows }) => (
            <section className="dlog-day" key={date}>
              <header className="dlog-head">
                <b>{dayName(date)} · {fmtDate(date)}</b>
                <span className="muted">{rows.length} إدخال</span>
              </header>
              <div className="dlog-rows">
                {rows.map((e) => {
                  const a = acts?.find((x) => x.id === e.activity_id) || {}
                  const [sl, st] = srcOf(e)
                  const val = e.qty != null ? `${num(e.qty, 2)} ${UNITS[a.unit] || ''}` : `${num(e.percent, 0)}٪`
                  return (
                    <div className="dlog-row" key={e.id}>
                      <div className="dlog-main">
                        <span className="code">{a.code || '—'}</span>
                        <span className="dlog-name">{a.name || ''}</span>
                      </div>
                      <div className="dlog-side">
                        <b className="dlog-val">{val}</b>
                        <span className="muted">{person(e.entered_by)}</span>
                        <Badge tone={st}>{sl}</Badge>
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
