-- 004: absolute-rights users can edit/delete anything; recompute activity dates after entry delete/edit
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'site' loop
    execute format('drop policy if exists super_all on site.%I', t);
    execute format('create policy super_all on site.%I for all to authenticated using (site.is_super()) with check (site.is_super())', t);
  end loop;
end $$;

create or replace function site.recompute_activity(aid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare first_d date; last_d date; v record;
begin
  select min(entry_date), max(entry_date) into first_d, last_d
    from site.progress_entries where activity_id = aid and status = 'approved';
  select * into v from site.v_activities where id = aid;
  update site.activities set
    actual_start = first_d,
    actual_finish = case when coalesce(v.actual_pct, 0) >= 100 then last_d else null end,
    updated_at = now()
  where id = aid;
end $$;
revoke execute on function site.recompute_activity(uuid) from public, anon, authenticated;

create or replace function site.tg_progress_recompute() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform site.recompute_activity(coalesce(old.activity_id, new.activity_id));
  return null;
end $$;
drop trigger if exists progress_recompute_del on site.progress_entries;
create trigger progress_recompute_del after delete on site.progress_entries
for each row execute function site.tg_progress_recompute();
drop trigger if exists progress_recompute_upd on site.progress_entries;
create trigger progress_recompute_upd after update of status, qty, percent, entry_date on site.progress_entries
for each row when (old.status = 'approved' and (new.status <> 'approved' or new.qty is distinct from old.qty or new.percent is distinct from old.percent or new.entry_date <> old.entry_date))
execute function site.tg_progress_recompute();
