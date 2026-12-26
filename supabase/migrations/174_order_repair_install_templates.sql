-- Create new service workflows only. Existing templates and orders are untouched.
insert into public.order_workflow_templates(template_key,name_fa,name_en,sales_path,is_default,is_active)
values ('repair_install_short_5','تعمیرات و نصب — کوتاه','Repair and installation short','repair_install',true,true),
       ('repair_install_long_9','تعمیرات و نصب — کامل','Repair and installation full','repair_install',false,true)
on conflict (template_key) do nothing;
with steps(template_key,stage_key,stage_order,stage_name_fa,responsible_role,is_terminal) as (values
('repair_install_short_5','draft',1,'ثبت درخواست','sales',false),
('repair_install_short_5','technical_review',2,'بررسی فنی و برآورد','production',false),
('repair_install_short_5','execution',3,'اجرای تعمیرات یا نصب','production',false),
('repair_install_short_5','delivered',4,'تحویل به مشتری','sales',false),
('repair_install_short_5','closed',5,'بسته‌شده','accountant',true),
('repair_install_long_9','draft',1,'ثبت درخواست','sales',false),
('repair_install_long_9','inspection',2,'بازدید و عیب‌یابی','production',false),
('repair_install_long_9','quotation',3,'اعلام برآورد و تأیید مشتری','sales',false),
('repair_install_long_9','planning',4,'برنامه‌ریزی و تأمین ملزومات','production',false),
('repair_install_long_9','execution',5,'اجرای تعمیرات یا نصب','production',false),
('repair_install_long_9','testing',6,'آزمایش و کنترل کیفیت','production',false),
('repair_install_long_9','customer_review',7,'تأیید مشتری','sales',false),
('repair_install_long_9','delivered',8,'تحویل به مشتری','sales',false),
('repair_install_long_9','closed',9,'بسته‌شده','accountant',true)
)
insert into public.order_workflow_template_steps(template_id,stage_key,stage_order,stage_name_fa,responsible_role,is_required,is_terminal,is_active)
select t.id,s.stage_key,s.stage_order,s.stage_name_fa,s.responsible_role::public.user_role,
       (s.stage_order=1 or s.is_terminal),s.is_terminal,true
from steps s join public.order_workflow_templates t on t.template_key=s.template_key
on conflict do nothing;
