create schema if not exists site_private;
create table if not exists site_private.app_settings (key text primary key, value text);
alter table site.app_settings enable row level security;

-- =====================================================================
-- Logic: helpers, views, triggers, RLS, alert engine
-- =====================================================================

create or replace function site.today() returns date
language sql stable as $$ select (now() at time zone 'Africa/Tripoli')::date $$;

create or replace function site.is_super() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from site.profiles where id = auth.uid() and is_super and active)
$$;

create or replace function site.is_member(p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select site.is_super() or exists(
    select 1 from site.project_members m join site.profiles pr on pr.id = m.user_id
    where m.project_id = p and m.user_id = auth.uid() and pr.active)
$$;

create or replace function site.has_perm(p uuid, perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select site.is_super() or exists(
    select 1 from site.project_members m
    join site.role_permissions rp on rp.role = m.role and rp.perm = has_perm.perm
    join site.profiles pr on pr.id = m.user_id and pr.active
    where m.project_id = p and m.user_id = auth.uid())
$$;

create or replace function site.trade_ok(p uuid, t smallint) returns boolean
language sql stable security definer set search_path = '' as $$
  select site.is_super() or t is null or exists(
    select 1 from site.project_members m
    where m.project_id = p and m.user_id = auth.uid()
      and (cardinality(m.trades) = 0 or t = any(m.trades)))
$$;

create or replace function site.can_on_activity(a uuid, perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from site.activities x where x.id = a
      and site.has_perm(x.project_id, perm)
      and (x.responsible_id = auth.uid() or site.trade_ok(x.project_id, x.trade_id)))
$$;

create or replace function site.planned_pct(s date, f date, d date) returns numeric
language sql immutable as $$
  select case when d < s then 0
              when d >= f then 100
              else round((d - s + 1) * 100.0 / greatest(f - s + 1, 1), 2) end
$$;

create or replace function site.my_perms(p uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  select case when site.is_super() then (select array_agg(code) from site.permissions)
  else coalesce((select array_agg(rp.perm) from site.project_members m
     join site.role_permissions rp on rp.role = m.role
     where m.project_id = p and m.user_id = auth.uid()), '{}') end
$$;

-- ---------- progress view ----------
create or replace view site.v_activities with (security_invoker = true) as
with ap as (
  select activity_id,
         sum(qty) filter (where qty is not null) as qty_done,
         (array_agg(percent order by entry_date desc, entered_at desc) filter (where percent is not null))[1] as last_pct,
         max(entry_date) as last_entry
  from site.progress_entries where status = 'approved' group by activity_id
), pend as (
  select activity_id, count(*) n from site.progress_entries where status = 'pending' group by activity_id
), calc as (
  select a.*,
    coalesce(ap.qty_done, 0) as qty_done,
    ap.last_entry,
    coalesce(pend.n, 0)::int as pending_entries,
    round(case when a.actual_finish is not null then 100
         when a.planned_qty > 0 then least(100, coalesce(ap.qty_done, 0) * 100.0 / a.planned_qty)
         else coalesce(ap.last_pct, 0) end, 2) as actual_pct,
    site.planned_pct(a.planned_start, a.planned_finish, site.today()) as planned_pct,
    p.behind_threshold
  from site.activities a
  join site.projects p on p.id = a.project_id
  left join ap on ap.activity_id = a.id
  left join pend on pend.activity_id = a.id
)
select c.*,
  case when c.actual_pct >= 100 then 'completed'
       when site.today() > c.planned_finish then 'overdue'
       when c.actual_start is null and c.actual_pct = 0 and site.today() > c.planned_start then 'late_start'
       when c.planned_pct - c.actual_pct > c.behind_threshold then 'behind'
       when c.actual_pct > 0 or c.actual_start is not null then 'in_progress'
       else 'not_started' end as state,
  (c.planned_pct - c.actual_pct) as variance
from calc c;

-- ---------- notifications helpers ----------
create or replace function site_private.notify(u uuid, p uuid, kind text, sev text, title text, body text, link text, akey text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if u is null then return; end if;
  insert into site.notifications(user_id, project_id, kind, severity, title, body, link, alert_key)
  values (u, p, kind, sev, title, body, link, akey)
  on conflict do nothing;
end $$;

-- notify every active member of project holding perm (and matching trade if given)
create or replace function site_private.notify_perm(p uuid, perm text, t smallint, kind text, sev text, title text, body text, link text, akey text default null, exclude uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in
    select distinct m.user_id from site.project_members m
    join site.role_permissions rp on rp.role = m.role and rp.perm = notify_perm.perm
    join site.profiles pr on pr.id = m.user_id and pr.active
    where m.project_id = p
      and (t is null or cardinality(m.trades) = 0 or t = any(m.trades))
      and m.user_id is distinct from exclude
  loop
    perform site_private.notify(r.user_id, p, kind, sev, title, body, link, akey);
  end loop;
end $$;

create or replace function site_private.audit(p uuid, action text, entity text, eid text, details jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into site.audit_log(project_id, action, entity, entity_id, details) values (p, action, entity, eid, details)
$$;

-- ---------- triggers: profiles guard ----------
create or replace function site.tg_profiles_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  -- only restrict direct client writes; trusted definer functions run as the owner role
  if current_user = 'authenticated' and not site.is_super() then
    if tg_op = 'INSERT' then
      new.is_super := false; new.active := true;
    else
      new.is_super := old.is_super; new.active := old.active;
    end if;
  end if;
  return new;
end $$;
create trigger profiles_guard before insert or update on site.profiles
for each row execute function site.tg_profiles_guard();

-- ---------- triggers: progress ----------
create or replace function site.tg_progress_before() returns trigger
language plpgsql security definer set search_path = '' as $$
declare a site.activities; p site.projects;
begin
  select * into a from site.activities where id = new.activity_id;
  select * into p from site.projects where id = a.project_id;
  new.project_id := a.project_id;
  if tg_op = 'INSERT' then
    if not p.require_verification or site.can_on_activity(a.id, 'progress.verify') then
      new.status := 'approved'; new.reviewed_by := auth.uid(); new.reviewed_at := now();
    else
      new.status := 'pending';
    end if;
  elsif new.status <> old.status and new.status in ('approved','rejected') then
    if not site.can_on_activity(a.id, 'progress.verify') then
      raise exception 'ليست لديك صلاحية اعتماد الإنجاز لهذا البند';
    end if;
    new.reviewed_by := auth.uid(); new.reviewed_at := now();
  end if;
  return new;
end $$;
create trigger progress_before before insert or update on site.progress_entries
for each row execute function site.tg_progress_before();

create or replace function site.tg_progress_after() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v record; a site.activities; first_d date; who text;
begin
  select * into a from site.activities where id = new.activity_id;
  select full_name into who from site.profiles where id = new.entered_by;

  if new.status = 'pending' and tg_op = 'INSERT' then
    perform site_private.notify_perm(a.project_id, 'progress.verify', a.trade_id, 'progress_pending', 'info',
      'إنجاز بانتظار الاعتماد: ' || a.code,
      coalesce(who,'') || ' أدخل إنجازاً على «' || a.name || '»', '#activity/' || a.id, null, new.entered_by);
  end if;

  if tg_op = 'UPDATE' and new.status <> old.status and new.status in ('approved','rejected') then
    perform site_private.notify(new.entered_by, a.project_id, 'progress_reviewed',
      case when new.status = 'approved' then 'success' else 'warning' end,
      case when new.status = 'approved' then 'تم اعتماد إنجازك: ' else 'تم رفض إنجازك: ' end || a.code,
      coalesce(new.review_note, a.name), '#activity/' || a.id);
  end if;

  if new.status = 'approved' then
    select min(entry_date) into first_d from site.progress_entries where activity_id = a.id and status = 'approved';
    if a.actual_start is null or first_d < a.actual_start then
      update site.activities set actual_start = first_d, updated_at = now() where id = a.id;
      if a.actual_start is null then
        perform site_private.notify_perm(a.project_id, 'dashboard.view', null, 'activity_started', 'info',
          'بدأ تنفيذ البند ' || a.code, a.name, '#activity/' || a.id, 'started:' || a.id);
      end if;
    end if;
    select * into v from site.v_activities where id = a.id;
    if v.actual_pct >= 100 and a.actual_finish is null then
      update site.activities set actual_finish = new.entry_date, updated_at = now() where id = a.id;
      perform site_private.notify_perm(a.project_id, 'dashboard.view', null, 'activity_completed', 'success',
        'اكتمل البند ' || a.code || case when new.entry_date > a.planned_finish
           then ' (متأخر ' || (new.entry_date - a.planned_finish) || ' يوم)' else ' في موعده' end,
        a.name, '#activity/' || a.id, 'completed:' || a.id);
    elsif v.actual_pct < 100 and a.actual_finish is not null then
      update site.activities set actual_finish = null, updated_at = now() where id = a.id;
    end if;
  end if;
  return null;
end $$;
create trigger progress_after after insert or update on site.progress_entries
for each row execute function site.tg_progress_after();

-- ---------- triggers: tasks ----------
create or replace function site.tg_tasks_before() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' then
    if not site.has_perm(old.project_id, 'tasks.assign') and old.created_by is distinct from auth.uid() and auth.uid() is not null then
      -- assignees may only move status / progress / result
      new.title := old.title; new.description := old.description; new.assignees := old.assignees;
      new.team_id := old.team_id; new.due_date := old.due_date; new.start_date := old.start_date;
      new.priority := old.priority; new.period := old.period; new.is_template := old.is_template;
      new.activity_id := old.activity_id; new.trade_id := old.trade_id;
    end if;
    if new.status = 'done' and old.status <> 'done' then
      new.completed_at := now(); new.completed_by := auth.uid(); new.progress := 100;
    elsif new.status <> 'done' then
      new.completed_at := null;
    end if;
  end if;
  return new;
end $$;
create trigger tasks_before before insert or update on site.tasks
for each row execute function site.tg_tasks_before();

create or replace function site.task_people(t site.tasks) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select array(select distinct x from (
    select unnest(t.assignees) x
    union select user_id from site.team_members where team_id = t.team_id
  ) s where x is not null)
$$;

create or replace function site.tg_tasks_after() returns trigger
language plpgsql security definer set search_path = '' as $$
declare u uuid; label text;
begin
  if new.is_template then return null; end if;
  label := case new.period when 'daily' then 'مهمة يومية' when 'weekly' then 'مهمة أسبوعية'
                           when 'monthly' then 'مهمة شهرية' else 'مهمة' end;
  if tg_op = 'INSERT' then
    foreach u in array site.task_people(new) loop
      if u is distinct from new.created_by then
        perform site_private.notify(u, new.project_id, 'task_assigned',
          case when new.priority in ('high','critical') then 'warning' else 'info' end,
          label || ' جديدة: ' || new.title, 'الاستحقاق ' || to_char(new.due_date, 'YYYY-MM-DD'), '#task/' || new.id);
      end if;
    end loop;
  elsif new.status <> old.status then
    if new.status = 'in_progress' then
      perform site_private.notify(new.created_by, new.project_id, 'task_started', 'info', 'بدأ العمل على: ' || new.title, null, '#task/' || new.id);
    elsif new.status = 'done' then
      perform site_private.notify(new.created_by, new.project_id, 'task_done',
        case when site.today() > new.due_date then 'warning' else 'success' end,
        'أُنجزت المهمة: ' || new.title || case when site.today() > new.due_date then ' (متأخرة)' else '' end,
        new.result_note, '#task/' || new.id);
    elsif new.status = 'blocked' then
      perform site_private.notify(new.created_by, new.project_id, 'task_blocked', 'danger', 'مهمة متوقفة: ' || new.title, new.result_note, '#task/' || new.id);
    end if;
  end if;
  return null;
end $$;
create trigger tasks_after after insert or update on site.tasks
for each row execute function site.tg_tasks_after();

-- ---------- triggers: daily reports ----------
create or replace function site.tg_reports_after() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who text;
begin
  select full_name into who from site.profiles where id = new.author_id;
  if tg_op = 'INSERT' and new.status = 'submitted' or
     tg_op = 'UPDATE' and new.status = 'submitted' and old.status in ('draft','returned') then
    perform site_private.notify_perm(new.project_id, 'reports.review', null, 'report_submitted', 'info',
      'تقرير يومي جديد — ' || coalesce(who, ''), to_char(new.report_date, 'YYYY-MM-DD'), '#report/' || new.id, null, new.author_id);
  elsif tg_op = 'UPDATE' and new.status in ('reviewed','returned') and old.status <> new.status then
    perform site_private.notify(new.author_id, new.project_id, 'report_reviewed',
      case when new.status = 'reviewed' then 'success' else 'warning' end,
      case when new.status = 'reviewed' then 'تمت مراجعة تقريرك ' else 'أُعيد تقريرك للتعديل ' end || to_char(new.report_date, 'YYYY-MM-DD'),
      new.review_note, '#report/' || new.id);
  end if;
  return null;
end $$;
create trigger reports_after after insert or update on site.daily_reports
for each row execute function site.tg_reports_after();

-- ---------- revisions workflow ----------
create or replace function site.submit_revision(rid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r site.revisions;
begin
  select * into r from site.revisions where id = rid;
  if r.requested_by <> auth.uid() and not site.has_perm(r.project_id, 'schedule.approve') then
    raise exception 'غير مسموح';
  end if;
  if r.status <> 'draft' then raise exception 'التعديل ليس مسودة'; end if;
  if not exists(select 1 from site.revision_changes where revision_id = rid) then
    raise exception 'أضف بنداً واحداً على الأقل للتعديل';
  end if;
  update site.revisions set status = 'pending', requested_at = now() where id = rid;
  perform site_private.notify_perm(r.project_id, 'schedule.approve', null, 'revision_pending', 'warning',
    'طلب تعديل جدول بانتظار اعتمادك — مراجعة ' || r.rev_no, r.title, '#revision/' || rid);
  perform site_private.audit(r.project_id, 'submit', 'revision', rid::text, null);
end $$;

create or replace function site.decide_revision(rid uuid, approve boolean, sig text, note text) returns void
language plpgsql security definer set search_path = '' as $$
declare r site.revisions; c record; snap jsonb;
begin
  select * into r from site.revisions where id = rid for update;
  if not site.has_perm(r.project_id, 'schedule.approve') then
    raise exception 'الاعتماد مقصور على المخولين بصلاحية اعتماد تعديلات الجدول';
  end if;
  if r.status <> 'pending' then raise exception 'الطلب ليس بانتظار الاعتماد'; end if;
  if coalesce(trim(sig), '') = '' then raise exception 'التوقيع (الاسم الكامل) مطلوب للاعتماد الكتابي'; end if;

  if approve then
    select jsonb_agg(jsonb_build_object('id', id, 'code', code, 'name', name, 'planned_start', planned_start,
      'planned_finish', planned_finish, 'baseline_start', baseline_start, 'baseline_finish', baseline_finish,
      'weight', weight, 'planned_qty', planned_qty, 'unit', unit))
      into snap from site.activities where project_id = r.project_id;
    insert into site.baselines(project_id, revision_id, label, snapshot, created_by)
    values (r.project_id, rid, 'قبل المراجعة ' || r.rev_no, snap, auth.uid());

    for c in select * from site.revision_changes where revision_id = rid loop
      update site.activities set
        planned_start = coalesce(c.new_start, planned_start),
        planned_finish = coalesce(c.new_finish, planned_finish),
        duration = coalesce(c.new_finish, planned_finish) - coalesce(c.new_start, planned_start) + 1,
        name = coalesce(c.new_name, name),
        weight = coalesce(c.new_weight, weight),
        planned_qty = coalesce(c.new_planned_qty, planned_qty),
        unit = coalesce(c.new_unit, unit),
        baseline_start = case when r.rebaseline then coalesce(c.new_start, planned_start) else baseline_start end,
        baseline_finish = case when r.rebaseline then coalesce(c.new_finish, planned_finish) else baseline_finish end,
        updated_at = now()
      where id = c.activity_id;
    end loop;
  end if;

  update site.revisions set status = case when approve then 'approved' else 'rejected' end,
    decided_by = auth.uid(), decided_at = now(), signature = sig, decision_note = note where id = rid;

  perform site_private.notify(r.requested_by, r.project_id, 'revision_decided',
    case when approve then 'success' else 'danger' end,
    case when approve then 'اعتُمد تعديل الجدول — مراجعة ' else 'رُفض تعديل الجدول — مراجعة ' end || r.rev_no,
    coalesce(note, r.title), '#revision/' || rid);
  if approve then
    perform site_private.notify_perm(r.project_id, 'dashboard.view', null, 'schedule_updated', 'info',
      'تحديث معتمد على الجدول الزمني (مراجعة ' || r.rev_no || ')', r.title, '#revision/' || rid, null, r.requested_by);
  end if;
  perform site_private.audit(r.project_id, case when approve then 'approve' else 'reject' end, 'revision', rid::text,
    jsonb_build_object('signature', sig, 'note', note));
end $$;

-- ---------- bootstrap: claim super admin with a one-time setup code ----------
create or replace function site.claim_super(code text, name text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare stored text;
begin
  if auth.uid() is null then raise exception 'سجّل الدخول أولاً'; end if;
  select value into stored from site_private.app_settings where key = 'setup_code';
  if stored is null or stored <> code then raise exception 'رمز الإعداد غير صحيح'; end if;
  insert into site.profiles(id, full_name, is_super) values (auth.uid(), name, true)
  on conflict (id) do update set is_super = true, active = true, full_name = coalesce(nullif(excluded.full_name,''), site.profiles.full_name);
  delete from site_private.app_settings where key = 'setup_code';
  return true;
end $$;

-- ---------- alert engine ----------
create or replace function site_private.run_checks() returns int
language plpgsql security definer set search_path = '' as $$
declare
  d date := site.today();
  hr int := extract(hour from now() at time zone 'Africa/Tripoli');
  v record; t record; tt site.tasks; m record; n int := 0; u uuid;
  wk date;
begin
  insert into site_private.app_settings(key, value) values ('last_checks', now()::text)
  on conflict (key) do update set value = excluded.value;

  -- 1) activity alerts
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
    -- stale: started, not complete, no approved update for 3+ days
    if v.state <> 'completed' and v.actual_start is not null and coalesce(v.last_entry, v.actual_start) <= d - 3 then
      perform site_private.notify(v.responsible_id, v.project_id, 'stale', 'warning',
        'لم يُحدَّث إنجاز البند ' || v.code || ' منذ ' || (d - coalesce(v.last_entry, v.actual_start)) || ' أيام', v.name, '#activity/' || v.id,
        'stale:' || v.id || ':' || (d - coalesce(v.last_entry, v.actual_start)) / 3);
      perform site_private.notify_perm(v.project_id, 'progress.enter', v.trade_id, 'stale', 'warning',
        'لم يُحدَّث إنجاز البند ' || v.code || ' منذ ' || (d - coalesce(v.last_entry, v.actual_start)) || ' أيام', v.name, '#activity/' || v.id,
        'stale:' || v.id || ':' || (d - coalesce(v.last_entry, v.actual_start)) / 3);
    end if;
    -- look-ahead: starts within 3 days
    if v.actual_start is null and v.planned_start between d and d + 3 then
      perform site_private.notify(v.responsible_id, v.project_id, 'upcoming', 'info',
        'يبدأ البند ' || v.code || ' بتاريخ ' || to_char(v.planned_start, 'YYYY-MM-DD'), v.name, '#activity/' || v.id, 'upcoming:' || v.id);
      perform site_private.notify_perm(v.project_id, 'progress.enter', v.trade_id, 'upcoming', 'info',
        'يبدأ البند ' || v.code || ' بتاريخ ' || to_char(v.planned_start, 'YYYY-MM-DD'), v.name, '#activity/' || v.id, 'upcoming:' || v.id);
    end if;
  end loop;

  -- 2) overdue tasks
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

  -- 3) missing daily reports (yesterday; and today after due hour)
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

  -- 4) pending verifications older than 48h
  for t in select e.*, a.code, a.name, a.trade_id from site.progress_entries e join site.activities a on a.id = e.activity_id
           where e.status = 'pending' and e.entered_at < now() - interval '48 hours' loop
    perform site_private.notify_perm(t.project_id, 'schedule.approve', null, 'verify_late', 'warning',
      'إنجاز بانتظار الاعتماد منذ أكثر من يومين: ' || t.code, t.name, '#activity/' || t.activity_id, 'verify_late:' || t.id);
  end loop;

  -- 5) recurring task generation
  for t in select * from site.tasks where is_template and status <> 'cancelled' and start_date <= d loop
    wk := case t.period
      when 'daily' then d
      when 'weekly' then d - ((extract(dow from d)::int + 7) % 7)        -- week starts Sunday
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
end $$;

create or replace function site.run_checks_if_stale() returns void
language plpgsql security definer set search_path = '' as $$
declare last timestamptz;
begin
  select value::timestamptz into last from site_private.app_settings where key = 'last_checks';
  if last is null or last < now() - interval '20 minutes' then perform site_private.run_checks(); end if;
end $$;

-- ---------- RLS ----------
alter table site.trades enable row level security;
alter table site.roles enable row level security;
alter table site.permissions enable row level security;
alter table site.role_permissions enable row level security;
alter table site_private.app_settings enable row level security;
alter table site.profiles enable row level security;
alter table site.projects enable row level security;
alter table site.project_members enable row level security;
alter table site.teams enable row level security;
alter table site.team_members enable row level security;
alter table site.wbs enable row level security;
alter table site.activities enable row level security;
alter table site.activity_links enable row level security;
alter table site.progress_entries enable row level security;
alter table site.tasks enable row level security;
alter table site.daily_reports enable row level security;
alter table site.revisions enable row level security;
alter table site.revision_changes enable row level security;
alter table site.baselines enable row level security;
alter table site.notifications enable row level security;
alter table site.audit_log enable row level security;

create policy r on site.trades for select to authenticated using (true);
create policy w on site.trades for all to authenticated using (site.is_super()) with check (site.is_super());
create policy r on site.roles for select to authenticated using (true);
create policy w on site.roles for all to authenticated using (site.is_super()) with check (site.is_super());
create policy r on site.permissions for select to authenticated using (true);
create policy r on site.role_permissions for select to authenticated using (true);
create policy w on site.role_permissions for all to authenticated using (site.is_super()) with check (site.is_super());

create policy r on site.profiles for select to authenticated using (
  id = auth.uid() or site.is_super() or exists(
    select 1 from site.project_members a join site.project_members b on a.project_id = b.project_id
    where a.user_id = auth.uid() and b.user_id = profiles.id));
create policy i on site.profiles for insert to authenticated with check (id = auth.uid() or site.is_super());
create policy u on site.profiles for update to authenticated using (id = auth.uid() or site.is_super());

create policy r on site.projects for select to authenticated using (site.is_member(id));
create policy i on site.projects for insert to authenticated with check (site.is_super());
create policy u on site.projects for update to authenticated using (site.has_perm(id, 'project.manage'));
create policy d on site.projects for delete to authenticated using (site.is_super());

create policy r on site.project_members for select to authenticated using (site.is_member(project_id));
create policy w on site.project_members for all to authenticated
  using (site.has_perm(project_id, 'members.manage')) with check (site.has_perm(project_id, 'members.manage'));

create policy r on site.teams for select to authenticated using (site.is_member(project_id));
create policy w on site.teams for all to authenticated
  using (site.has_perm(project_id, 'members.manage') or site.has_perm(project_id, 'tasks.assign'))
  with check (site.has_perm(project_id, 'members.manage') or site.has_perm(project_id, 'tasks.assign'));
create policy r on site.team_members for select to authenticated using (
  exists(select 1 from site.teams t where t.id = team_id and site.is_member(t.project_id)));
create policy w on site.team_members for all to authenticated using (
  exists(select 1 from site.teams t where t.id = team_id and (site.has_perm(t.project_id, 'members.manage') or site.has_perm(t.project_id, 'tasks.assign'))))
  with check (exists(select 1 from site.teams t where t.id = team_id and (site.has_perm(t.project_id, 'members.manage') or site.has_perm(t.project_id, 'tasks.assign'))));

create policy r on site.wbs for select to authenticated using (site.is_member(project_id));
create policy w on site.wbs for all to authenticated
  using (site.has_perm(project_id, 'schedule.manage')) with check (site.has_perm(project_id, 'schedule.manage'));
create policy r on site.activities for select to authenticated using (site.is_member(project_id));
create policy w on site.activities for all to authenticated
  using (site.has_perm(project_id, 'schedule.manage')) with check (site.has_perm(project_id, 'schedule.manage'));
create policy r on site.activity_links for select to authenticated using (
  exists(select 1 from site.activities a where a.id = pred_id and site.is_member(a.project_id)));
create policy w on site.activity_links for all to authenticated using (
  exists(select 1 from site.activities a where a.id = pred_id and site.has_perm(a.project_id, 'schedule.manage')))
  with check (exists(select 1 from site.activities a where a.id = pred_id and site.has_perm(a.project_id, 'schedule.manage')));

create policy r on site.progress_entries for select to authenticated using (site.is_member(project_id));
create policy i on site.progress_entries for insert to authenticated with check (
  entered_by = auth.uid() and site.can_on_activity(activity_id, 'progress.enter'));
create policy u on site.progress_entries for update to authenticated using (
  site.can_on_activity(activity_id, 'progress.verify') or (entered_by = auth.uid() and status = 'pending'));
create policy d on site.progress_entries for delete to authenticated using (
  site.is_super() or (entered_by = auth.uid() and status = 'pending'));

create policy r on site.tasks for select to authenticated using (
  site.has_perm(project_id, 'tasks.view_all') or auth.uid() = any(assignees) or created_by = auth.uid()
  or exists(select 1 from site.team_members tm join site.teams tt on tt.id = tm.team_id
            where tm.team_id = tasks.team_id and (tm.user_id = auth.uid() or tt.lead_id = auth.uid()))
  or exists(select 1 from site.teams tt where tt.id = tasks.team_id and tt.lead_id = auth.uid()));
create policy i on site.tasks for insert to authenticated with check (
  site.is_member(project_id) and (site.has_perm(project_id, 'tasks.assign') or assignees = array[auth.uid()]));
create policy u on site.tasks for update to authenticated using (
  site.has_perm(project_id, 'tasks.assign') or created_by = auth.uid() or auth.uid() = any(assignees)
  or exists(select 1 from site.team_members tm where tm.team_id = tasks.team_id and tm.user_id = auth.uid()));
create policy d on site.tasks for delete to authenticated using (site.has_perm(project_id, 'tasks.assign') or created_by = auth.uid());

create policy r on site.daily_reports for select to authenticated using (
  author_id = auth.uid() or site.has_perm(project_id, 'reports.review') or site.has_perm(project_id, 'dashboard.view'));
create policy i on site.daily_reports for insert to authenticated with check (
  author_id = auth.uid() and site.has_perm(project_id, 'reports.submit'));
create policy u on site.daily_reports for update to authenticated using (
  (author_id = auth.uid() and status in ('draft','submitted','returned')) or site.has_perm(project_id, 'reports.review'));

create policy r on site.revisions for select to authenticated using (site.is_member(project_id));
create policy i on site.revisions for insert to authenticated with check (
  requested_by = auth.uid() and site.has_perm(project_id, 'schedule.propose') and status = 'draft');
create policy u on site.revisions for update to authenticated using (requested_by = auth.uid() and status = 'draft')
  with check (status = 'draft');
create policy d on site.revisions for delete to authenticated using (requested_by = auth.uid() and status = 'draft');
create policy r on site.revision_changes for select to authenticated using (
  exists(select 1 from site.revisions r where r.id = revision_id and site.is_member(r.project_id)));
create policy w on site.revision_changes for all to authenticated using (
  exists(select 1 from site.revisions r where r.id = revision_id and r.status = 'draft' and r.requested_by = auth.uid()))
  with check (exists(select 1 from site.revisions r where r.id = revision_id and r.status = 'draft' and r.requested_by = auth.uid()));

create policy r on site.baselines for select to authenticated using (site.is_member(project_id));

create policy r on site.notifications for select to authenticated using (user_id = auth.uid());
create policy u on site.notifications for update to authenticated using (user_id = auth.uid());
create policy d on site.notifications for delete to authenticated using (user_id = auth.uid());

create policy r on site.audit_log for select to authenticated using (site.has_perm(project_id, 'audit.view'));

-- ---------- grants ----------
grant select, insert, update, delete on all tables in schema site to authenticated;
grant usage, select on all sequences in schema site to authenticated;
grant execute on all functions in schema site to authenticated;
grant all on all tables in schema site to service_role;
grant all on all sequences in schema site to service_role;
grant execute on all functions in schema site to service_role;

-- storage bucket for photos and letters (path: <project_id>/...)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('site-files','site-files', false, 10485760, array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do nothing;
create policy "site files read" on storage.objects for select to authenticated
  using (bucket_id = 'site-files' and site.is_member(((storage.foldername(name))[1])::uuid));
create policy "site files insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'site-files' and site.is_member(((storage.foldername(name))[1])::uuid));
