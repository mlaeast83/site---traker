-- 005: fixes from the full simulation test (2026-12-03)

-- 1) HSE can record progress on safety activities
insert into site.role_permissions(role, perm) values ('hse', 'progress.enter') on conflict do nothing;

-- 2) per-user channel preferences: {"email": {"kind": bool}, "whatsapp": {"kind": bool}}
alter table site.profiles add column if not exists notify_prefs jsonb not null default '{}'::jsonb;

-- 3) absolute-rights users receive every project's alerts in the app, member or not
create or replace function site_private.notify_perm(p uuid, perm text, t smallint, kind text, sev text, title text, body text, link text, akey text default null, exclude uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in
    select m.user_id from site.project_members m
    join site.role_permissions rp on rp.role = m.role and rp.perm = notify_perm.perm
    join site.profiles pr on pr.id = m.user_id and pr.active
    where m.project_id = p and (t is null or cardinality(m.trades) = 0 or t = any(m.trades))
    union
    select pr.id from site.profiles pr where pr.is_super and pr.active
  loop
    if r.user_id is distinct from exclude then
      perform site_private.notify(r.user_id, p, kind, sev, title, body, link, akey);
    end if;
  end loop;
end $$;

-- 4) correct actual start/finish: finish = the day the cumulative total first reached 100%
create or replace function site.recompute_activity(aid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare a site.activities; s date; f date; lp numeric;
begin
  select * into a from site.activities where id = aid;
  if not found then return; end if;
  select min(entry_date) into s from site.progress_entries where activity_id = aid and status = 'approved';
  if coalesce(a.planned_qty, 0) > 0 then
    select x.entry_date into f from (
      select entry_date, sum(qty) over (order by entry_date, entered_at, id) cum
      from site.progress_entries where activity_id = aid and status = 'approved' and qty is not null) x
    where x.cum >= a.planned_qty order by x.entry_date limit 1;
  else
    select percent into lp from site.progress_entries
      where activity_id = aid and status = 'approved' and percent is not null order by entry_date desc, entered_at desc limit 1;
    if lp >= 100 then
      select min(entry_date) into f from site.progress_entries where activity_id = aid and status = 'approved' and percent >= 100;
    end if;
  end if;
  update site.activities set actual_start = s, actual_finish = f, updated_at = now()
  where id = aid and (actual_start is distinct from s or actual_finish is distinct from f);
end $$;
revoke execute on function site.recompute_activity(uuid) from public, anon, authenticated;

drop trigger if exists progress_recompute_upd on site.progress_entries;

-- 5) progress validation
create or replace function site.tg_progress_before() returns trigger
language plpgsql security definer set search_path = '' as $$
declare a site.activities; p site.projects; lp numeric;
begin
  select * into a from site.activities where id = new.activity_id;
  select * into p from site.projects where id = a.project_id;
  new.project_id := a.project_id;
  if tg_op = 'UPDATE' and new.activity_id <> old.activity_id and not site.is_super() then
    raise exception 'لا يمكن نقل الإدخال إلى بند آخر — احذفه وأدخله على البند الصحيح';
  end if;
  if new.entry_date > site.today() then
    raise exception 'لا يمكن تسجيل إنجاز بتاريخ مستقبلي';
  end if;
  if coalesce(a.planned_qty, 0) > 0 then
    if new.qty is null or new.qty <= 0 then
      raise exception 'هذا البند يُتابَع بالكمية — أدخل كمية أكبر من صفر';
    end if;
    new.percent := null;
  else
    if new.percent is null then
      raise exception 'هذا البند يُتابَع بالنسبة المئوية — أدخل النسبة التراكمية المنجزة حتى اليوم';
    end if;
    new.qty := null;
    if tg_op = 'INSERT' and not site.can_on_activity(a.id, 'progress.verify') then
      select percent into lp from site.progress_entries
        where activity_id = a.id and status = 'approved' and percent is not null order by entry_date desc, entered_at desc limit 1;
      if lp is not null and new.percent < lp then
        raise exception '%', format('النسبة المدخلة (%s%%) أقل من آخر نسبة معتمدة (%s%%). النسبة تراكمية: أدخل إجمالي المنجز حتى اليوم، أو اطلب التصحيح من المهندس', new.percent, lp);
      end if;
    end if;
  end if;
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

create or replace function site.tg_progress_after() returns trigger
language plpgsql security definer set search_path = '' as $$
declare a site.activities; b site.activities; who text;
begin
  select * into a from site.activities where id = new.activity_id;
  select full_name into who from site.profiles where id = new.entered_by;

  if new.status = 'pending' and tg_op = 'INSERT' then
    perform site_private.notify_perm(a.project_id, 'progress.verify', a.trade_id, 'progress_pending', 'info',
      'إنجاز بانتظار الاعتماد: ' || a.code,
      coalesce(who,'') || ' أدخل إنجازاً على «' || a.name || '»', '#activity/' || a.id,
      'progress_pending:' || a.id || ':' || site.today(), new.entered_by);
  end if;

  if tg_op = 'UPDATE' and new.status <> old.status and new.status in ('approved','rejected') and new.entered_by is distinct from auth.uid() then
    perform site_private.notify(new.entered_by, a.project_id, 'progress_reviewed',
      case when new.status = 'approved' then 'success' else 'warning' end,
      case when new.status = 'approved' then 'اعتُمد إنجازك على البند ' else 'رُفض إنجازك على البند ' end || a.code,
      coalesce(new.review_note, a.name), '#activity/' || a.id,
      'progress_reviewed:' || a.id || ':' || site.today() || ':' || new.status);
  end if;

  if new.status = 'approved' or (tg_op = 'UPDATE' and old.status = 'approved') then
    perform site.recompute_activity(a.id);
    select * into b from site.activities where id = a.id;
    if a.actual_start is null and b.actual_start is not null then
      perform site_private.notify_perm(a.project_id, 'dashboard.view', null, 'activity_started', 'info',
        'بدأ تنفيذ البند ' || a.code, a.name, '#activity/' || a.id, 'started:' || a.id);
    end if;
    if a.actual_finish is null and b.actual_finish is not null then
      perform site_private.notify_perm(a.project_id, 'dashboard.view', null, 'activity_completed', 'success',
        'اكتمل البند ' || a.code || case when b.actual_finish > a.planned_finish
           then ' (متأخر ' || (b.actual_finish - a.planned_finish) || ' يوم)' else ' في موعده' end,
        a.name, '#activity/' || a.id, 'completed:' || a.id);
    end if;
  end if;
  return null;
end $$;

-- fix data already recorded with the old logic
do $$ declare r record; begin
  for r in select id from site.activities loop perform site.recompute_activity(r.id); end loop;
end $$;

-- 6) planned dates change only through an approved revision (or by an absolute-rights user)
create or replace function site.tg_activities_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user = 'authenticated' and not site.is_super() and (
     new.planned_start is distinct from old.planned_start or new.planned_finish is distinct from old.planned_finish or
     new.baseline_start is distinct from old.baseline_start or new.baseline_finish is distinct from old.baseline_finish) then
    raise exception 'تواريخ الجدول لا تتغير إلا عبر طلب تعديل معتمد كتابياً (صفحة تعديلات الجدول)';
  end if;
  return new;
end $$;
drop trigger if exists activities_guard on site.activities;
create trigger activities_guard before update on site.activities
for each row execute function site.tg_activities_guard();

-- 7) daily reports: no future dates; flag late submissions; one "new reports" alert per day for reviewers
create or replace function site.tg_reports_before() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.report_date > site.today() then raise exception 'لا يمكن رفع تقرير بتاريخ مستقبلي'; end if;
  if new.status = 'submitted' and (tg_op = 'INSERT' or old.status in ('draft','returned')) and new.submitted_at is null then
    new.submitted_at := now();
  end if;
  return new;
end $$;
drop trigger if exists reports_before on site.daily_reports;
create trigger reports_before before insert or update on site.daily_reports
for each row execute function site.tg_reports_before();

create or replace function site.tg_reports_after() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who text; due_h int; late_h numeric;
begin
  select full_name into who from site.profiles where id = new.author_id;
  if tg_op = 'INSERT' and new.status = 'submitted' or
     tg_op = 'UPDATE' and new.status = 'submitted' and old.status in ('draft','returned') then
    perform site_private.notify_perm(new.project_id, 'reports.review', null, 'report_submitted', 'info',
      'تقارير يومية جديدة لتاريخ ' || to_char(new.report_date, 'YYYY-MM-DD'), 'افتح صفحة التقارير لمراجعتها', '#reports',
      'report_submitted:' || new.project_id || ':' || new.report_date, new.author_id);
    select report_due_hour into due_h from site.projects where id = new.project_id;
    late_h := extract(epoch from ((coalesce(new.submitted_at, now()) at time zone 'Africa/Tripoli') - (new.report_date + make_interval(hours => coalesce(due_h, 18))))) / 3600;
    if late_h > 0 then
      perform site_private.notify_perm(new.project_id, 'reports.review', null, 'report_late', 'warning',
        'تقرير متأخر: ' || coalesce(who, '') || ' رفع تقرير ' || to_char(new.report_date, 'YYYY-MM-DD') || ' بعد الموعد بـ ' ||
          case when late_h >= 24 then floor(late_h / 24) || ' يوم' else ceil(late_h) || ' ساعة' end,
        null, '#report/' || new.id, 'report_late:' || new.id, new.author_id);
    end if;
  elsif tg_op = 'UPDATE' and new.status in ('reviewed','returned') and old.status <> new.status then
    perform site_private.notify(new.author_id, new.project_id, 'report_reviewed',
      case when new.status = 'reviewed' then 'success' else 'warning' end,
      case when new.status = 'reviewed' then 'تمت مراجعة تقريرك ' else 'أُعيد تقريرك للتعديل ' end || to_char(new.report_date, 'YYYY-MM-DD'),
      new.review_note, '#report/' || new.id);
  end if;
  return null;
end $$;

-- 8) revisions: no self-approval (except absolute rights), clear date validation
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
  if approve and r.requested_by = auth.uid() and not site.is_super() then
    raise exception 'لا يمكنك اعتماد طلب قدّمته بنفسك — يعتمده شخص مخوّل آخر';
  end if;

  if approve then
    for c in select rc.*, a.code, a.planned_start ps, a.planned_finish pf from site.revision_changes rc join site.activities a on a.id = rc.activity_id where rc.revision_id = rid loop
      if coalesce(c.new_finish, c.pf) < coalesce(c.new_start, c.ps) then
        raise exception 'في البند % تاريخ النهاية (%) قبل تاريخ البداية (%) — صحّح الطلب', c.code, coalesce(c.new_finish, c.pf), coalesce(c.new_start, c.ps);
      end if;
    end loop;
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
      perform site.recompute_activity(c.activity_id);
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
