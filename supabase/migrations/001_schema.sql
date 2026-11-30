-- =====================================================================
-- Site Tracker (متابعة التنفيذ) — isolated schema "site" in Maamar DB
-- Additive only: touches nothing in public.*
-- =====================================================================
create schema if not exists site;
grant usage on schema site to anon, authenticated, service_role;

-- ---------- reference ----------
create table site.trades (
  id smallserial primary key,
  code text unique not null,
  name text not null,
  color text not null default '#64748b'
);

create table site.roles (
  code text primary key,
  name text not null,
  rank smallint not null default 0          -- higher = more senior
);

create table site.permissions (
  code text primary key,
  name text not null,
  grp text not null
);

create table site.role_permissions (
  role text references site.roles(code) on delete cascade,
  perm text references site.permissions(code) on delete cascade,
  primary key (role, perm)
);

create table site.app_settings (
  key text primary key,
  value text
);

-- ---------- people ----------
create table site.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  phone text,
  whatsapp text,
  job_title text,
  is_super boolean not null default false,
  active boolean not null default true,
  notify_whatsapp boolean not null default true,
  notify_email boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- projects ----------
create table site.projects (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  client text,
  consultant text,
  location text,
  start_date date,
  finish_date date,
  status text not null default 'active' check (status in ('planning','active','on_hold','completed')),
  require_verification boolean not null default true,
  report_due_hour smallint not null default 18,
  behind_threshold numeric not null default 10,    -- % points
  color text not null default '#0f766e',
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create table site.project_members (
  project_id uuid references site.projects(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  role text not null references site.roles(code),
  trades smallint[] not null default '{}',         -- empty = all trades
  daily_report_required boolean not null default false,
  added_at timestamptz not null default now(),
  primary key (project_id, user_id)
);

create table site.teams (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references site.projects(id) on delete cascade,
  name text not null,
  trade_id smallint references site.trades(id),
  lead_id uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create table site.team_members (
  team_id uuid references site.teams(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  primary key (team_id, user_id)
);

-- ---------- schedule ----------
create table site.wbs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references site.projects(id) on delete cascade,
  code text not null,
  name text not null,
  sort int not null default 0,
  unique (project_id, code)
);

create table site.activities (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references site.projects(id) on delete cascade,
  wbs_id uuid references site.wbs(id) on delete set null,
  code text not null,
  name text not null,
  trade_id smallint references site.trades(id),
  unit text not null default '%' check (unit in ('%','m2','m3','m','ton','kg','no','point','ls','day')),
  planned_qty numeric,                     -- null => tracked by %
  weight numeric not null default 1,       -- relative weight in project progress
  duration int,
  baseline_start date,
  baseline_finish date,
  planned_start date not null,
  planned_finish date not null,
  actual_start date,
  actual_finish date,
  responsible_id uuid references auth.users(id),
  notes text,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, code),
  check (planned_finish >= planned_start)
);
create index on site.activities(project_id);

create table site.activity_links (
  pred_id uuid references site.activities(id) on delete cascade,
  succ_id uuid references site.activities(id) on delete cascade,
  kind text not null default 'FS' check (kind in ('FS','SS','FF','SF')),
  lag int not null default 0,
  primary key (pred_id, succ_id)
);

create table site.progress_entries (
  id uuid primary key default gen_random_uuid(),
  activity_id uuid not null references site.activities(id) on delete cascade,
  project_id uuid not null references site.projects(id) on delete cascade,
  entry_date date not null default current_date,
  qty numeric,                 -- quantity done in this entry (when activity has planned_qty)
  percent numeric,             -- cumulative % (when tracked by %)
  location text,               -- e.g. floor / zone
  notes text,
  photos text[] not null default '{}',
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  entered_by uuid not null default auth.uid() references auth.users(id),
  entered_at timestamptz not null default now(),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  review_note text,
  check (qty is not null or percent is not null),
  check (percent is null or (percent >= 0 and percent <= 100))
);
create index on site.progress_entries(activity_id);
create index on site.progress_entries(project_id, entry_date);

-- ---------- tasks ----------
create table site.tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references site.projects(id) on delete cascade,
  activity_id uuid references site.activities(id) on delete set null,
  title text not null,
  description text,
  period text not null default 'once' check (period in ('once','daily','weekly','monthly')),
  is_template boolean not null default false,       -- recurring generator
  template_id uuid references site.tasks(id) on delete set null,
  assignees uuid[] not null default '{}',
  team_id uuid references site.teams(id) on delete set null,
  trade_id smallint references site.trades(id),
  priority text not null default 'normal' check (priority in ('low','normal','high','critical')),
  start_date date not null default current_date,
  due_date date not null default current_date,
  status text not null default 'todo' check (status in ('todo','in_progress','done','blocked','cancelled')),
  progress smallint not null default 0 check (progress between 0 and 100),
  result_note text,
  completed_at timestamptz,
  completed_by uuid references auth.users(id),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on site.tasks(project_id, due_date);
create index on site.tasks using gin(assignees);

-- ---------- daily reports ----------
create table site.daily_reports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references site.projects(id) on delete cascade,
  report_date date not null default current_date,
  author_id uuid not null default auth.uid() references auth.users(id),
  weather text,
  temperature numeric,
  manpower jsonb not null default '[]',     -- [{trade:"..", count:n}]
  equipment jsonb not null default '[]',    -- [{name:"..", count:n, hours:n}]
  work_done text,
  materials text,
  issues text,
  safety text,
  next_day_plan text,
  photos text[] not null default '{}',
  status text not null default 'submitted' check (status in ('draft','submitted','reviewed','returned')),
  submitted_at timestamptz default now(),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  review_note text,
  unique (project_id, report_date, author_id)
);

-- ---------- schedule revisions ----------
create table site.revisions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references site.projects(id) on delete cascade,
  rev_no int not null,
  title text not null,
  source text not null default 'consultant' check (source in ('consultant','management','site','client')),
  letter_ref text,
  recommendation text,
  attachment text,
  status text not null default 'draft' check (status in ('draft','pending','approved','rejected')),
  rebaseline boolean not null default false,
  requested_by uuid not null default auth.uid() references auth.users(id),
  requested_at timestamptz not null default now(),
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  signature text,                    -- typed full name of the approver (written approval)
  decision_note text,
  unique (project_id, rev_no)
);

create table site.revision_changes (
  id uuid primary key default gen_random_uuid(),
  revision_id uuid not null references site.revisions(id) on delete cascade,
  activity_id uuid not null references site.activities(id) on delete cascade,
  old_start date, old_finish date,
  new_start date, new_finish date,
  new_name text,
  new_weight numeric,
  new_planned_qty numeric,
  new_unit text,
  note text
);

create table site.baselines (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references site.projects(id) on delete cascade,
  revision_id uuid references site.revisions(id) on delete set null,
  label text not null,
  snapshot jsonb not null,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id)
);

-- ---------- notifications & audit ----------
create table site.notifications (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid references site.projects(id) on delete cascade,
  kind text not null,
  severity text not null default 'info' check (severity in ('info','success','warning','danger')),
  title text not null,
  body text,
  link text,
  alert_key text,
  read_at timestamptz,
  sent_whatsapp_at timestamptz,
  sent_email_at timestamptz,
  created_at timestamptz not null default now()
);
create index on site.notifications(user_id, created_at desc);
create unique index notifications_alert_key on site.notifications(user_id, alert_key) where alert_key is not null;

create table site.audit_log (
  id bigserial primary key,
  project_id uuid,
  actor uuid default auth.uid(),
  action text not null,
  entity text not null,
  entity_id text,
  details jsonb,
  at timestamptz not null default now()
);
create index on site.audit_log(project_id, at desc);
