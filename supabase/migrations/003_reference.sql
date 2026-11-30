insert into site.trades(code, name, color) values
 ('mgmt','الإدارة والتخطيط','#475569'),
 ('proc','المشتريات والعقود','#7c3aed'),
 ('civil','الأعمال المدنية والإنشائية','#0f766e'),
 ('arch','الأعمال المعمارية والتشطيبات','#c2410c'),
 ('elec','الأعمال الكهربائية','#ca8a04'),
 ('mech','الأعمال الميكانيكية والصحية','#2563eb'),
 ('facade','الواجهات والألمنيوم والزجاج','#0891b2'),
 ('lift','المصاعد','#9333ea'),
 ('survey','المساحة','#65a30d'),
 ('qa','الجودة','#db2777'),
 ('hse','السلامة','#dc2626');

insert into site.roles(code, name, rank) values
 ('admin','مدير عام / صلاحيات كاملة',100),
 ('pm','مدير المشروع',80),
 ('planner','مهندس تخطيط ومتابعة',60),
 ('consultant','المكتب الاستشاري',55),
 ('site_engineer','مهندس موقع',50),
 ('qa','مهندس جودة',45),
 ('hse','مسؤول سلامة',40),
 ('supervisor','مشرف',30),
 ('foreman','رئيس عمال / مقاول باطن',20),
 ('viewer','مطّلع',10);

insert into site.permissions(code, name, grp) values
 ('project.manage','تعديل بيانات المشروع','المشروع'),
 ('members.manage','إدارة الفريق والصلاحيات','المشروع'),
 ('dashboard.view','لوحة المؤشرات والتقارير الكاملة','المشروع'),
 ('audit.view','سجل التدقيق','المشروع'),
 ('schedule.manage','إعداد الجدول واستيراده','الجدول الزمني'),
 ('schedule.propose','اقتراح تعديل على الجدول','الجدول الزمني'),
 ('schedule.approve','اعتماد تعديلات الجدول (توقيع)','الجدول الزمني'),
 ('progress.enter','إدخال الإنجاز والقياسات','الإنجاز'),
 ('progress.verify','اعتماد الإنجاز','الإنجاز'),
 ('tasks.assign','توزيع المهام','المهام'),
 ('tasks.view_all','متابعة كل المهام','المهام'),
 ('reports.submit','رفع التقرير اليومي','التقارير'),
 ('reports.review','مراجعة التقارير اليومية','التقارير');

insert into site.role_permissions(role, perm)
select 'admin', code from site.permissions;
insert into site.role_permissions(role, perm)
select 'pm', code from site.permissions where code <> 'audit.view';
insert into site.role_permissions(role, perm) values
 ('planner','dashboard.view'),('planner','schedule.manage'),('planner','schedule.propose'),('planner','progress.enter'),
 ('planner','tasks.assign'),('planner','tasks.view_all'),('planner','reports.review'),
 ('consultant','dashboard.view'),('consultant','schedule.propose'),
 ('site_engineer','dashboard.view'),('site_engineer','schedule.propose'),('site_engineer','progress.enter'),
 ('site_engineer','progress.verify'),('site_engineer','tasks.assign'),('site_engineer','reports.submit'),
 ('qa','dashboard.view'),('qa','progress.verify'),('qa','reports.submit'),
 ('hse','reports.submit'),
 ('supervisor','progress.enter'),('supervisor','reports.submit'),('supervisor','tasks.assign'),
 ('foreman','progress.enter'),
 ('viewer','dashboard.view');
