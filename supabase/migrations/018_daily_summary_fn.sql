-- Daily summary / heartbeat: one notification per working day to dashboard.view holders
-- (admins, monitor director, …) so quiet days still send a signal instead of silence.
-- Dedup once/day via alert_key. Skips Friday (weekly day off). Picked up by site-outbox
-- (daily_summary added to its WhatsApp defaults) and sent by email + WhatsApp.
create or replace function site_private.daily_summary()
returns void language plpgsql security definer set search_path to ''
as $function$
declare
  d date := site.today();
  hr int := extract(hour from now() at time zone 'Africa/Tripoli');
  yday date := d - 1;
  pr record;
  o int; l int; b int; act int; starts int; pend int; rep_req int; rep_done int;
  sev text; ttl text; bdy text; akey text;
begin
  if extract(dow from d) = 5 then return; end if;   -- Friday: weekly day off
  if hr < 7 then return; end if;                     -- only once working hours begin
  for pr in select id, code, name from site.projects where status = 'active' loop
    select
      count(*) filter (where state='overdue'),
      count(*) filter (where state='late_start'),
      count(*) filter (where state='behind'),
      count(*) filter (where state<>'completed' and planned_start<=d and planned_finish>=d),
      count(*) filter (where planned_start=d)
      into o, l, b, act, starts
    from site.v_activities where project_id = pr.id;

    select coalesce(count(*),0) into pend
      from site.progress_entries e where e.project_id = pr.id and e.status='pending';

    if extract(dow from yday) = 5 then
      rep_req := 0; rep_done := 0;
    else
      select count(*) into rep_req
        from site.project_members pm join site.profiles p2 on p2.id = pm.user_id and p2.active
        where pm.project_id = pr.id and pm.daily_report_required;
      select count(*) into rep_done
        from site.daily_reports r
        join site.project_members pm on pm.project_id = r.project_id and pm.user_id = r.author_id and pm.daily_report_required
        where r.project_id = pr.id and r.report_date = yday and r.status <> 'draft';
    end if;

    if o>0 or l>0 or b>0 then sev := 'warning'; else sev := 'info'; end if;
    ttl := 'ملخّص اليوم — ' || pr.code || ' — ' || to_char(d,'YYYY-MM-DD');
    if o=0 and l=0 and b=0 and act=0 and starts=0 and pend=0 then
      bdy := 'كل شيء على المسار — لا متأخرات ولا بنود مستحقّة اليوم.';
    else
      bdy := 'جارٍ اليوم: '||act||' • يبدأ اليوم: '||starts||' • متأخر البدء: '||l
          || ' • متجاوز الموعد: '||o||' • متأخر عن المخطّط: '||b||' • بانتظار الاعتماد: '||pend;
    end if;
    if rep_req > 0 then bdy := bdy || ' • تقرير أمس: '||rep_done||'/'||rep_req; end if;

    akey := 'daily_summary:' || pr.id || ':' || d;
    perform site_private.notify_perm(pr.id, 'dashboard.view', null::smallint, 'daily_summary', sev, ttl, bdy, '#dashboard', akey);
  end loop;
end $function$;
