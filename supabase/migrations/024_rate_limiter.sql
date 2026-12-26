-- Rate limiter for Edge Functions (protects the Gemini key & admin actions —
-- OWASP LLM10 "Unbounded Consumption"). A sliding fixed-window counter per bucket.
create table if not exists site_private.rate_limits (
  bucket text primary key,
  window_start timestamptz not null default now(),
  count int not null default 0
);

create or replace function site_private.rate_hit(p_bucket text, p_max int, p_window_secs int)
returns boolean language plpgsql security definer set search_path to '' as $$
declare v_count int;
begin
  insert into site_private.rate_limits as rl (bucket, window_start, count)
  values (p_bucket, now(), 1)
  on conflict (bucket) do update
    set count = case when rl.window_start < now() - make_interval(secs => p_window_secs) then 1 else rl.count + 1 end,
        window_start = case when rl.window_start < now() - make_interval(secs => p_window_secs) then now() else rl.window_start end
  returning count into v_count;
  return v_count <= p_max;
end $$;

revoke all on function site_private.rate_hit(text,int,int) from anon, authenticated;
