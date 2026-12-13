-- Monitor Director (مدير مراقب): senior oversight role.
-- Broad read access across the project, NO execution permissions.
-- Can still be added as a task assignee for a specific reason (assignee-based
-- RLS on tasks lets him act only on tasks he is explicitly added to).
insert into site.roles(code, name, rank) values ('monitor','مدير مراقب',75)
  on conflict (code) do update set name=excluded.name, rank=excluded.rank;

insert into site.role_permissions(role, perm) values
 ('monitor','dashboard.view'),   -- KPIs + view all daily reports + compliance
 ('monitor','tasks.view_all'),   -- see every task (read)
 ('monitor','audit.view')        -- audit log oversight
  on conflict (role, perm) do nothing;
