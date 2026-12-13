import { useState } from 'react'
import { useProject, useApp, go, toast } from '../lib/store'
import { sb, must, translateError } from '../lib/supabase'
import { todayStr, addDays, fmtDate, dayName, STATES } from '../lib/util'
import { Icon, Badge, DualBar, Loading, useAsync, Empty } from '../components/ui'
import { TaskCard, useTasks } from './Tasks'
import { QuickProgress } from './ActivityDrawer'

export function MyWork() {
  const P = useProject()
  const { pid, acts, myMember, person, canOnAct, can, entries, reload } = P
  const { user, profile } = useApp()
  const today = todayStr()
  const [quick, setQuick] = useState(null)
  const T = useTasks(pid)
  const rep = useAsync(async () => must(await sb.from('daily_reports').select('id,status,report_date').eq('project_id', pid).eq('author_id', user.id).eq('report_date', today).maybeSingle()), [pid])

  const myActs = acts.filter((a) => a.state !== 'completed' && (a.responsible_id === user.id || canOnAct(a, 'progress.enter'))
    && a.planned_start <= addDays(today, 7) && (a.actual_start || a.planned_start >= addDays(today, -60)))
    .sort((a, b) => (a.planned_start < b.planned_start ? -1 : 1))
  const myTasks = (T.data || []).filter((t) => !t.is_template && t.assignees.includes(user.id) && t.status !== 'cancelled'
    && ((t.start_date <= today && t.due_date >= today) || (t.status !== 'done' && t.due_date < today)))
  const toVerify = entries.filter((e) => e.status === 'pending' && canOnAct(acts.find((a) => a.id === e.activity_id) || {}, 'progress.verify'))

  const status = async (t, s) => { try { must(await sb.from('tasks').update({ status: s }).eq('id', t.id)); T.reload() } catch (e) { toast(translateError(e), 'bad') } }

  return (
    <div className="page">
      <div className="page-h">
        <div><h1>صباح الخير، {profile.full_name.split(' ')[0]}</h1><p className="muted">{dayName(today)} {fmtDate(today)} — هذا ما هو مطلوب منك اليوم.</p></div>
      </div>
      <div className="mw-strip">
        {myMember?.daily_report_required && (
          <a className={'mw-tile ' + (rep.data ? 'ok' : 'warn')} href={`#/p/${pid}/reports?new=1`}>
            <Icon n="report" s={26} /><span><b>{rep.data ? 'رُفع تقرير اليوم' : 'التقرير اليومي لم يُرفع بعد'}</b><small>{rep.data ? 'يمكنك تعديله حتى تتم مراجعته' : `الموعد قبل الساعة ${P.project.report_due_hour}:00`}</small></span>
          </a>
        )}
        <div className="mw-tile"><Icon n="tasks" s={26} /><span><b>{myTasks.filter((t) => t.status !== 'done').length} مهام مفتوحة</b><small>{myTasks.filter((t) => t.status !== 'done' && t.due_date < today).length} متأخرة</small></span></div>
        {can('progress.verify') && <a className={'mw-tile ' + (toVerify.length ? 'warn' : '')} href={`#/p/${pid}/schedule?f=pending`}><Icon n="check" s={26} /><span><b>{toVerify.length} بانتظار اعتمادك</b><small>إدخالات إنجاز من فريقك</small></span></a>}
      </div>

      <section className="card">
        <div className="card-h"><h2>مهامي اليوم</h2><a className="btn ghost sm" href={`#/p/${pid}/tasks`}>كل المهام</a></div>
        {T.loading ? <Loading /> : !myTasks.length ? <p className="muted">لا توجد مهام مستحقة عليك اليوم.</p> : (
          <div className="tlist">{myTasks.map((t) => <TaskCard key={t.id} t={t} person={person} acts={acts} me={user.id} onOpen={() => go(`#/p/${pid}/tasks?t=${t.id}`)} onStatus={(s) => status(t, s)} />)}</div>
        )}
      </section>

      <section className="card">
        <div className="card-h"><h2>بنودي الجارية والقادمة خلال أسبوع</h2></div>
        {!myActs.length ? <Empty icon="gantt" title="لا بنود جارية في تخصصك الآن" /> : (
          <div className="act-list">
            {myActs.map((a) => (
              <div key={a.id} className={'act-item s-' + a.state}>
                <button className="ai-click" onClick={() => go(`#/p/${pid}/schedule?a=${a.id}`)}>
                  <div className="ai-top"><span className="code">{a.code}</span><Badge tone={STATES[a.state].tone} dot>{STATES[a.state].label}</Badge>{a.is_critical && <Badge tone="bad">حرِج</Badge>}
                    {a.planned_start > today && <Badge tone="brand">يبدأ {fmtDate(a.planned_start, false)}</Badge>}</div>
                  <b className="ai-name">{a.name}</b>
                  <DualBar actual={a.actual_pct} planned={a.planned_pct} />
                  <div className="ai-meta"><span><b>{a.actual_pct.toFixed(0)}%</b> / {a.planned_pct.toFixed(0)}% مخطط</span><span className="go">التفاصيل ←</span></div>
                </button>
                {a.planned_start <= today && canOnAct(a, 'progress.enter') && <button className="btn sm primary ai-quick" onClick={() => setQuick(a)}><Icon n="check" s={14} />تسجيل سريع</button>}
              </div>
            ))}
          </div>
        )}
      </section>
      {quick && <QuickProgress a={quick} onClose={() => setQuick(null)} onDone={() => reload?.()} />}
    </div>
  )
}
