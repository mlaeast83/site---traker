-- 007: no site SECURITY DEFINER function should be callable by the anon role.
-- They were granted to PUBLIC by default (anon is a PUBLIC member), so revoke from
-- PUBLIC and re-grant only to authenticated (app + RLS) and service_role (edge functions).
do $$
declare sig text;
begin
  foreach sig in array array[
    'site.is_super()', 'site.is_member(uuid)', 'site.has_perm(uuid, text)',
    'site.trade_ok(uuid, smallint)', 'site.can_on_activity(uuid, text)', 'site.my_perms(uuid)',
    'site.task_people(site.tasks)', 'site.run_checks_if_stale()', 'site.submit_revision(uuid)',
    'site.decide_revision(uuid, boolean, text, text)', 'site.claim_super(text, text)'
  ] loop
    execute format('revoke execute on function %s from public, anon', sig);
    execute format('grant execute on function %s to authenticated, service_role', sig);
  end loop;
end $$;
