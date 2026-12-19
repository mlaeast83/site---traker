CREATE OR REPLACE FUNCTION site_private.run_checks()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  d date := site.today();
  hr int := extract(hour from now() at time zone 'Africa/Tripoli');
  v record; t record; tt site.tasks; m record; n int := 0; u uuid;
  wk date;
begin
  insert into site_private.app_settings(key, value) values ('last_checks', now()::text)
  on conflict (key) do update set value = excluded.value;

  perform site_private.daily_summary();

  for v in select a.*, p.name as pname from site.v_activities a join site.projects p on p.id = a.project_id
           where p.status = 'active' loop
    if v.state = 'late_start' then
      perform site_private.notify(v.responsible_id, v.project_id, 'late_start', 'warning',
        'تأخر بدء البند ' || v.code || ' (' || (d - v.planned_start) || ' يوم)', v.name, '#activity/' || v.id,
        'late_start:' || v.id || ':' || ((d - v.planned_start) / 7));
      perform site_private.notify_perm(v.project_id, 'schedule.approve', null, 'late_start', 'warning',
        'تأخر بدء البند ' || v.code || ' (' || (d - v.planned_start) || ' يوم)', v.name || ' — ' || v.pname, '#activity/' || v.id,
        'late_start:' || v.id || ':' || ((d - v.planned_start) / 7));
      perform site_private.notify_perm(v.project_id, 'progress.enter', v.trade_id, 'late_start', 'warning',
        'تأخر بدء البند ' || v.code, v.name, '#activity/' || v.id, 'late_start:' || v.id || ':' || ((d - v.planned_start) / 7));
      n := n + 1;
    elsif v.state = 'overdue' then
      perform site_private.notify(v.responsible_id, v.project_id, 'overdue', 'danger',
        'تجاوز البند ' || v.code || ' موعد انتهائه (' || (d - v.planned_finish) || ' يوم) — منجز ' || round(v.actual_pct) || '%', v.name, '#activity/' || v.id,
        'overdue:' || v.id || ':' || ((d - v.planned_finish) / 7));
      perform site_private.notify_perm(v.project_id, 'schedule.approve', null, 'overdue', 'danger',
        'تجاوز البند ' || v.code || ' موعد انتهائه (' || (d - v.planned_finish) || ' يوم)', v.name || ' — ' || v.pname, '#activity/' || v.id,
        'overdue:' || v.id || ':' || ((d - v.planned_finish) / 7));
      n := n + 1;
    elsif v.state = 'behind' then
      perform site_private.notify_perm(v.project_id, 'progress.enter', v.trade_id, 'behind', 'warning',
        'البند ' || v.code || ' متأخر عن المخطط ' || round(v.variance) || ' نقطة', v.name, '#activity/' || v.id,
        'behind:' || v.id || ':' || (d - date '2026-01-04') / 7);
      perform site_private.notify_perm(v.project_id, 'schedule.approve', null, 'behind', 'warning',
        'البند ' || v.code || ' متأخر عن المخطط ' || round(v.variance) || ' نقطة', v.name, '#activity/' || v.id,
        'behind:' || v.id || ':' || (d - date '2026-01-04') / 7);
      n := n + 1;
    end if;
    if v.state <> 'completed' and v.actual_start is not null and coalesce(v.last_entry, v.actual_start) <= d - 3 then
      perform site_private.notify(v.responsible_id, v.project_id, 'stale', 'warning',
        'لم يُحدَّث إنجاز البند ' || v.code || ' منذ ' || (d - coalesce(v.last_entry, v.actual_start)) || ' أيام', v.name, '#activity/' || v.id,
        'stale:' || v.id || ':' || (d - coalesce(v.last_entry, v.actual_start)) / 3);
      perform site_private.notify_perm(v.project_id, 'progress.enter', v.trade_id, 'stale', 'warning',
        'لم يُحدَّث إنجاز البند ' || v.code || ' منذ ' || (d - coalesce(v.last_entry, v.actual_start)) || ' أيام', v.name, '#activity/' || v.id,
        'stale:' || v.id || ':' || (d - coalesce(v.last_entry, v.actual_start)) / 3);
    end if;
    if v.actual_start is null and v.planned_start between d and d + 3 then
      perform site_private.notify(v.responsible_id, v.project_id, 'upcoming', 'info',
        'يبدأ البند ' || v.code || ' بتاريخ ' || to_char(v.planned_start, 'YYYY-MM-DD'), v.name, '#activity/' || v.id, 'upcoming:' || v.id);
      perform site_private.notify_perm(v.project_id, 'progress.enter', v.trade_id, 'upcoming', 'info',
        'يبدأ البند ' || v.code || ' بتاريخ ' || to_char(v.planned_start, 'YYYY-MM-DD'), v.name, '#activity/' || v.id, 'upcoming:' || v.id);
    end if;
  end loop;

  for tt in select * from site.tasks where not is_template and status not in ('done','cancelled') and due_date < d loop
    t := tt;
    foreach u in array site.task_people(tt) loop
      perform site_private.notify(u, t.project_id, 'task_overdue', 'danger', 'مهمة متأخرة: ' || t.title,
        'كان استحقاقها ' || to_char(t.due_date, 'YYYY-MM-DD'), '#task/' || t.id, 'task_overdue:' || t.id);
    end loop;
    if d - t.due_date >= 2 then
      perform site_private.notify(t.created_by, t.project_id, 'task_overdue', 'danger', 'مهمة متأخرة ' || (d - t.due_date) || ' يوم: ' || t.title,
        null, '#task/' || t.id, 'task_overdue_mgr:' || t.id);
    end if;
    n := n + 1;
  end loop;

  for m in select pm.*, p.report_due_hour, p.name pname, pr.full_name from site.project_members pm
           join site.projects p on p.id = pm.project_id and p.status = 'active'
           join site.profiles pr on pr.id = pm.user_id and pr.active
           where pm.daily_report_required loop
    if extract(dow from d - 1) <> 5 and not exists(select 1 from site.daily_reports r where r.project_id = m.project_id and r.author_id = m.user_id and r.report_date = d - 1 and r.status <> 'draft') then
      perform site_private.notify(m.user_id, m.project_id, 'report_missing', 'danger', 'لم تُرفع التقرير اليومي لتاريخ ' || to_char(d - 1, 'YYYY-MM-DD'),
        m.pname, '#reports', 'report_missing:' || m.user_id || ':' || m.project_id || ':' || (d - 1));
      perform site_private.notify_perm(m.project_id, 'reports.review', null, 'report_missing', 'danger',
        'تأخر ' || m.full_name || ' في رفع التقرير اليومي', to_char(d - 1, 'YYYY-MM-DD') || ' — ' || m.pname, '#reports',
        'report_missing:' || m.user_id || ':' || m.project_id || ':' || (d - 1), m.user_id);
      n := n + 1;
    end if;
    if hr >= m.report_due_hour and extract(dow from d) <> 5 and not exists(select 1 from site.daily_reports r where r.project_id = m.project_id and r.author_id = m.user_id and r.report_date = d and r.status <> 'draft') then
      perform site_private.notify(m.user_id, m.project_id, 'report_due', 'warning', 'حان موعد رفع التقرير اليومي',
        m.pname, '#reports', 'report_due:' || m.user_id || ':' || m.project_id || ':' || d);
    end if;
  end loop;

  for t in select e.*, a.code, a.name, a.trade_id from site.progress_entries e join site.activities a on a.id = e.activity_id
           where e.status = 'pending' and e.entered_at < now() - interval '48 hours' loop
    perform site_private.notify_perm(t.project_id, 'schedule.approve', null, 'verify_late', 'warning',
      'إنجاز بانتظار الاعتماد منذ أكثر من يومين: ' || t.code, t.name, '#activity/' || t.activity_id, 'verify_late:' || t.id);
  end loop;

  for t in select * from site.tasks where is_template and status <> 'cancelled' and start_date <= d loop
    wk := case t.period
      when 'daily' then d
      when 'weekly' then d - ((extract(dow from d)::int + 7) % 7)
      when 'monthly' then date_trunc('month', d)::date
      else null end;
    if wk is not null and extract(dow from d) <> 5 and not exists(select 1 from site.tasks x where x.template_id = t.id and x.start_date = wk) then
      insert into site.tasks(project_id, activity_id, title, description, period, template_id, assignees, team_id, trade_id,
                             priority, start_date, due_date, created_by)
      values (t.project_id, t.activity_id, t.title, t.description, t.period, t.id, t.assignees, t.team_id, t.trade_id, t.priority, wk,
        case t.period when 'daily' then wk when 'weekly' then wk + 4 else (date_trunc('month', d) + interval '1 month - 1 day')::date end,
        t.created_by);
    end if;
  end loop;
  return n;
end $function$