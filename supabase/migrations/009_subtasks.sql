-- 009: subtasks — a task can branch into subtasks (one or more levels), each with its own
-- assignees, due date, priority and alerts. Managers (tasks.assign) and supers create them;
-- the assignee updates their own. Parent progress rolls up automatically from its children.
alter table site.tasks add column if not exists parent_id uuid references site.tasks(id) on delete cascade;
alter table site.tasks drop constraint if exists tasks_parent_not_self;
alter table site.tasks add constraint tasks_parent_not_self check (parent_id is null or parent_id <> id);
create index if not exists tasks_parent_idx on site.tasks(parent_id);

create or replace function site.tg_subtask_rollup() returns trigger
language plpgsql security definer set search_path = '' as $$
declare pid uuid; avgp int;
begin
  pid := coalesce(new.parent_id, old.parent_id);
  if pid is null then return null; end if;
  select round(avg(coalesce(progress, 0)))::int into avgp from site.tasks where parent_id = pid;
  update site.tasks set progress = coalesce(avgp, 0), updated_at = now()
    where id = pid and progress is distinct from coalesce(avgp, 0);
  return null;
end $$;

drop trigger if exists subtask_rollup on site.tasks;
create trigger subtask_rollup after insert or delete or update of progress, parent_id on site.tasks
for each row execute function site.tg_subtask_rollup();
