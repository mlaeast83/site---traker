-- Task linked to a schedule item pushes its progress onto that item as a
-- progress entry (subject to management approval). Adds task_id link + updates
-- set_task_progress. NOTE: making field-role progress always wait for
-- management approval also requires removing progress.verify from site_engineer
-- (done separately once approved: delete from site.role_permissions where
-- role='site_engineer' and perm='progress.verify';).
alter table site.progress_entries
  add column if not exists task_id uuid references site.tasks(id) on delete set null;
create index if not exists idx_pe_task on site.progress_entries(task_id) where task_id is not null;

create or replace function site.set_task_progress(task_id uuid, p integer)
 returns void language plpgsql security definer set search_path to ''
as $function$
declare t site.tasks; nkids int; st text; a site.activities; rem numeric; lp numeric;
begin
  select * into t from site.tasks where id = task_id;
  if not found then raise exception 'المهمة غير موجودة'; end if;
  if not (site.is_super()
          or site.has_perm(t.project_id,'tasks.assign')
          or t.created_by = auth.uid()
          or auth.uid() = any(t.assignees)) then
    raise exception 'ليست لديك صلاحية تحديث هذه المهمة';
  end if;
  select count(*) into nkids from site.tasks where parent_id = task_id;
  if nkids > 0 then raise exception 'تقدّم هذه المهمة يُحسب تلقائياً من مهامها الفرعية'; end if;
  if p is null or p < 0 or p > 100 then raise exception 'النسبة يجب أن تكون بين 0 و 100'; end if;
  st := case when p >= 100 then 'done' when p > 0 then 'in_progress' else 'todo' end;
  update site.tasks set progress = p, status = st,
    completed_by = case when p >= 100 then auth.uid() else null end,
    completed_at = case when p >= 100 then now() else null end,
    updated_at = now()
  where id = task_id;

  if t.activity_id is not null and not t.is_template then
    select * into a from site.activities where id = t.activity_id;
    delete from site.progress_entries where task_id = set_task_progress.task_id and status = 'pending';
    if coalesce(a.planned_qty,0) > 0 then
      if p >= 100 then
        select greatest(a.planned_qty - coalesce(sum(qty) filter (where status='approved'), 0), 0)
          into rem from site.progress_entries where activity_id = a.id;
        if rem > 0 then
          insert into site.progress_entries(activity_id, entry_date, qty, notes, entered_by, task_id)
          values (a.id, site.today(), rem, 'من إنجاز مهمة: ' || coalesce(t.title,''), auth.uid(), set_task_progress.task_id);
        end if;
      end if;
    else
      if p > 0 then
        select percent into lp from site.progress_entries
          where activity_id = a.id and status = 'approved' and percent is not null
          order by entry_date desc, entered_at desc limit 1;
        if lp is null or p >= lp then
          insert into site.progress_entries(activity_id, entry_date, percent, notes, entered_by, task_id)
          values (a.id, site.today(), p, 'من إنجاز مهمة: ' || coalesce(t.title,''), auth.uid(), set_task_progress.task_id);
        end if;
      end if;
    end if;
  end if;
end $function$;
