-- Security hardening (from Wiz "vibe-coded apps" 7-point checklist review)
-- 1) v_activities was a SECURITY DEFINER view: it bypassed RLS, so any signed-in
--    user could read activities of projects they are NOT a member of.
--    Switch to security_invoker so the caller's RLS (is_member) applies.
alter view site.v_activities set (security_invoker = true);

-- 2) Trigger functions were exposed as callable REST RPCs to anon/authenticated.
--    They are only meant to fire from triggers (run as table owner), never direct calls.
revoke execute on function site.tg_self_task_notify() from anon, authenticated;
revoke execute on function site.tg_subtask_rollup() from anon, authenticated;
