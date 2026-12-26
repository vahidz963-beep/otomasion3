-- مرحله ۲: فقط پس از اجرای موفق و commit مرحله ۱. migration گزارش 182 عمداً وجود ندارد.


-- ========== 174_order_repair_install_templates.sql ==========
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


-- ========== 175_order_customer_change_draft.sql ==========
alter table public.orders add column if not exists invoice_print_note text;
-- Atomic stage-safe customer change for editable proformas only.
create or replace function public.fn_update_order_stage_safe(
  p_order_id uuid,
  p_order jsonb,
  p_items jsonb,
  p_reason text,
  p_expected_revision integer default null
) returns jsonb
language plpgsql
security definer
set search_path=public
as $$
declare
  v_old public.orders%rowtype;
  v_reason text:=nullif(trim(coalesce(p_reason,'')),'');
  v_actor uuid:=auth.uid();
  v_old_items jsonb;
  v_dependencies jsonb;
  v_revision integer;
  v_removed_ids uuid[]:='{}'::uuid[];
  v_item jsonb;
  v_item_id uuid;
  v_existing public.order_items%rowtype;
  v_sent numeric;
  v_new_qty numeric;
  v_new_code text;
  v_new_unit text;
  v_new_count integer;
  v_existing_count integer;
  v_shipment_count integer;
  v_production_count integer;
  v_production_started boolean;
  v_production_id uuid;
  v_produced numeric;
  v_finance_confirmed boolean;
  v_can_repost_finance boolean;
  v_doc record;
  v_fin_items jsonb;
  v_doc_sync jsonb;
  v_finance_sync jsonb:='[]'::jsonb;
  v_warnings jsonb:='[]'::jsonb;
  v_reservations integer:=0;
  v_current_item_count integer;
  v_single_quantity numeric;
  v_has_quantity_change boolean:=false;
  v_customer_id uuid;
  v_sales_path text;
  v_expected_date date;
  v_title text;
begin
  if coalesce(auth.role(),'') <> 'service_role'
     and not public.has_role(array['admin','sales','sales_manager','accountant']) then
    raise exception 'دسترسی ویرایش سفارش را ندارید';
  end if;
  if v_reason is null then raise exception 'ثبت دلیل ویرایش سفارش الزامی است'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then
    raise exception 'سفارش باید حداقل یک قلم معتبر داشته باشد';
  end if;

  select * into v_old from public.orders where id=p_order_id for update;
  if not found then raise exception 'سفارش یافت نشد'; end if;
  if v_old.is_cancelled then raise exception 'سفارش لغوشده قابل ویرایش نیست'; end if;
  if p_expected_revision is not null and p_expected_revision<>v_old.edit_revision then
    raise exception 'این سفارش هم‌زمان توسط کاربر دیگری تغییر کرده است؛ صفحه را به‌روزرسانی کنید';
  end if;

  select count(*),coalesce(jsonb_agg(to_jsonb(oi) order by oi.line_no),'[]'::jsonb)
  into v_existing_count,v_old_items
  from public.order_items oi where oi.order_id=p_order_id;

  if (select count(*) from jsonb_array_elements(p_items)) <>
     (select count(*) from (
       select distinct nullif(e->>'id','') as id_key,
         coalesce(nullif(e->>'id',''),'new-'||ordinality::text) as unique_key
       from jsonb_array_elements(p_items) with ordinality rows(e,ordinality)
     ) q) then
    raise exception 'یک ردیف سفارش بیش از یک بار ارسال شده است';
  end if;

  select coalesce(array_agg(oi.id),'{}'::uuid[]) into v_removed_ids
  from public.order_items oi
  where oi.order_id=p_order_id
    and not exists (
      select 1 from jsonb_array_elements(p_items) e
      where nullif(e->>'id','')::uuid=oi.id
    );

  select count(*) into v_new_count
  from jsonb_array_elements(p_items) e where nullif(e->>'id','') is null;

  select count(*) into v_shipment_count
  from public.warehouse_shipments s
  where s.related_order_id=p_order_id and s.status in ('sent','delivered') and s.cancelled_at is null;

  select count(*),
         bool_or(status::text not in ('draft','planned','cancelled') or coalesce(quantity_produced,0)>0),
         (array_agg(id order by created_at,id))[1],max(coalesce(quantity_produced,0))
  into v_production_count,v_production_started,v_production_id,v_produced
  from public.production_orders
  where source_order_id=p_order_id and status::text<>'cancelled';
  v_production_started:=coalesce(v_production_started,false);
  v_produced:=coalesce(v_produced,0);

  select exists(
    select 1 from public.finance_documents d
    where d.related_order_id=p_order_id and d.document_type::text='sales_invoice'
      and d.status::text in ('approved','sent','partially_paid','paid')
  ) into v_finance_confirmed;
  v_can_repost_finance:=coalesce(auth.role(),'')='service_role' or public.has_role(array['admin','accountant']);

  if p_order ? 'invoice_print_note' and nullif(trim(coalesce(p_order->>'invoice_print_note','')),'') is distinct from v_old.invoice_print_note
     and exists (select 1 from public.finance_documents d where d.related_order_id=p_order_id and d.document_type::text in ('sales_proforma','sales_invoice') and d.status::text not in ('void','cancelled','draft','pending_approval')) then
     raise exception 'تغییر جزئیات چاپ پس از تأیید سند مالی باید از مسیر مالی انجام شود';
  end if;

  v_customer_id:=case when p_order?'customer_id' then nullif(p_order->>'customer_id','')::uuid else v_old.customer_id end;
  v_sales_path:=case when p_order?'sales_path' then nullif(p_order->>'sales_path','') else v_old.sales_path::text end;
  if v_customer_id is distinct from v_old.customer_id then
    if v_customer_id is null or not exists(select 1 from public.customers where id=v_customer_id and coalesce(is_active,true)) then raise exception 'مشتری انتخاب‌شده معتبر یا فعال نیست'; end if;
    -- Serialize with changes to existing linked documents before evaluating their state.
    perform 1 from public.finance_documents where related_order_id=p_order_id order by id for update;
    if v_shipment_count>0 or v_production_count>0
       or exists(select 1 from public.rnd_projects where source_order_id=p_order_id)
       or exists(select 1 from public.finance_payments where related_order_id=p_order_id and status::text not in ('cancelled','void'))
       or exists(select 1 from public.finance_documents d where d.related_order_id=p_order_id and d.status::text not in ('void','cancelled')
          and (d.document_type::text <> 'sales_proforma' or d.status::text not in ('draft','pending_approval')
            or exists(select 1 from public.finance_payment_allocations a where a.document_id=d.id)
            or exists(select 1 from public.finance_journal_entries j where j.related_document_id=d.id)))
    then raise exception 'تغییر مشتری به دلیل اسناد قطعی یا وابستگی مالی، ارسال، تولید یا تحقیق مجاز نیست'; end if;
  end if;
  if v_sales_path is distinct from v_old.sales_path::text and (
    v_shipment_count>0 or v_production_count>0 or exists(select 1 from public.rnd_projects where source_order_id=p_order_id)
  ) then raise exception 'پس از ایجاد وابستگی اجرایی، مسیر سفارش قابل تغییر نیست'; end if;
  if v_sales_path not in ('trading','rnd','production','repair_install') then raise exception 'مسیر سفارش نامعتبر است'; end if;

  if v_production_started and (cardinality(v_removed_ids)>0 or v_new_count>0) then
    raise exception 'پس از شروع تولید، افزودن یا حذف ردیف سفارش مجاز نیست؛ فقط مقادیر با رعایت مقدار تولید/ارسال‌شده قابل اصلاح‌اند';
  end if;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    if nullif(trim(coalesce(v_item->>'item_name_fa','')),'') is null then raise exception 'شرح همه اقلام سفارش الزامی است'; end if;
    v_new_qty:=coalesce(nullif(v_item->>'quantity','')::numeric,0);
    if v_new_qty<=0 then raise exception 'مقدار همه اقلام باید بیشتر از صفر باشد'; end if;
    if coalesce(nullif(v_item->>'unit_price','')::numeric,0)<0 then raise exception 'قیمت قلم سفارش نمی‌تواند منفی باشد'; end if;
    if coalesce(nullif(v_item->>'discount_percent','')::numeric,0) not between 0 and 100 then raise exception 'درصد تخفیف نامعتبر است'; end if;

    v_item_id:=nullif(v_item->>'id','')::uuid;
    if v_item_id is not null then
      select * into v_existing from public.order_items where id=v_item_id and order_id=p_order_id for update;
      if not found then raise exception 'یکی از اقلام متعلق به این سفارش نیست یا حذف شده است'; end if;
      select coalesce(sum(sl.quantity),0) into v_sent
      from public.warehouse_shipment_lines sl
      join public.warehouse_shipments s on s.id=sl.shipment_id
      where sl.order_item_id=v_item_id and s.status in ('sent','delivered') and s.cancelled_at is null;
      if v_new_qty<v_sent then
        raise exception 'مقدار قلم «%» نمی‌تواند از مقدار ارسال‌شده (%) کمتر باشد',v_existing.item_name_fa,v_sent;
      end if;
      v_new_code:=nullif(trim(coalesce(v_item->>'warehouse_item_code','')),'');
      v_new_unit:=coalesce(nullif(trim(v_item->>'unit'),''),'عدد');
      if (v_sent>0 or v_production_started) and (
        v_new_code is distinct from v_existing.warehouse_item_code or v_new_unit is distinct from v_existing.unit
      ) then raise exception 'پس از تولید/ارسال، اتصال انبار و واحد قلم «%» قابل تغییر نیست',v_existing.item_name_fa; end if;
      if v_new_qty is distinct from v_existing.quantity then v_has_quantity_change:=true; end if;
    end if;
  end loop;

  if cardinality(v_removed_ids)>0 then
    for v_item_id in select unnest(v_removed_ids)
    loop
      select coalesce(sum(sl.quantity),0) into v_sent
      from public.warehouse_shipment_lines sl
      join public.warehouse_shipments s on s.id=sl.shipment_id
      where sl.order_item_id=v_item_id and s.status in ('sent','delivered') and s.cancelled_at is null;
      if v_sent>0 then raise exception 'قلم دارای ارسال فیزیکی را نمی‌توان از سفارش حذف کرد'; end if;
    end loop;
  end if;

  if v_production_started and v_has_quantity_change then
    if v_production_count<>1 or v_existing_count<>1 or jsonb_array_length(p_items)<>1 then
      raise exception 'این سفارش چندقلمی/چندبرنامه‌ای پس از شروع تولید است؛ تغییر مقدار نیازمند اصلاح برنامه تولید توسط مدیر تولید است';
    end if;
    v_new_qty:=coalesce(nullif((p_items->0)->>'quantity','')::numeric,0);
    if v_new_qty<v_produced then raise exception 'مقدار سفارش نمی‌تواند از مقدار تولیدشده (%) کمتر باشد',v_produced; end if;
  end if;

  if v_finance_confirmed and not v_can_repost_finance then
    raise exception 'سفارش دارای فاکتور تأییدشده است؛ ویرایش مرحله‌ای آن باید توسط مدیر یا حسابدار انجام شود تا سند مالی اتمیک بازثبت شود';
  end if;

  v_revision:=v_old.edit_revision+1;
  select jsonb_build_object(
    'shipment_count',v_shipment_count,'production_count',v_production_count,
    'production_started',v_production_started,'maximum_produced_quantity',v_produced,
    'has_confirmed_invoice',v_finance_confirmed,
    'finance_documents',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'doc_number',doc_number,'type',document_type,'status',status,'party_id',party_id,'print_note',print_note)),'[]'::jsonb) from public.finance_documents where related_order_id=p_order_id and status::text<>'void'),
    'reservations',(select count(*) from public.order_inventory_reservations where order_id=p_order_id and status='reserved')
  ) into v_dependencies;

  insert into public.order_revision_snapshots(
    order_id,revision_no,reason,order_snapshot,items_snapshot,dependency_snapshot,created_by
  ) values(p_order_id,v_revision,v_reason,to_jsonb(v_old),v_old_items,v_dependencies,v_actor);

  update public.orders
  set customer_id=v_customer_id,
      sales_path=v_sales_path::public.order_sales_path,
      registered_at=case when p_order?'registered_at' then coalesce(nullif(p_order->>'registered_at','')::date,registered_at) else registered_at end,
      expected_delivery_date=case when p_order?'expected_delivery_date' then nullif(p_order->>'expected_delivery_date','')::date else expected_delivery_date end,
      title_fa=case when p_order?'title_fa' then coalesce(nullif(trim(p_order->>'title_fa'),''),title_fa) else title_fa end,
      title_en=case when p_order?'title_en' then nullif(trim(p_order->>'title_en'),'') else title_en end,
      description_fa=case when p_order?'description_fa' then nullif(trim(p_order->>'description_fa'),'') else description_fa end,
      invoice_print_note=case when p_order?'invoice_print_note' then nullif(trim(coalesce(p_order->>'invoice_print_note','')),'') else invoice_print_note end,
      description_en=case when p_order?'description_en' then nullif(trim(p_order->>'description_en'),'') else description_en end,
      priority=case when p_order?'priority' then greatest(1,least(3,coalesce(nullif(p_order->>'priority','')::integer,priority))) else priority end,
      contact_channel=case when p_order?'contact_channel' then nullif(p_order->>'contact_channel','')::public.crm_contact_channel else contact_channel end,
      customer_phone_snapshot=case when p_order?'customer_phone_snapshot' then nullif(trim(p_order->>'customer_phone_snapshot'),'') else customer_phone_snapshot end,
      customer_city_snapshot=case when p_order?'customer_city_snapshot' then nullif(trim(p_order->>'customer_city_snapshot'),'') else customer_city_snapshot end,
      edit_revision=v_revision,last_edited_at=now(),last_edited_by=v_actor,last_edit_reason=v_reason,updated_at=now()
  where id=p_order_id;

  if v_customer_id is distinct from v_old.customer_id then
    update public.finance_documents set party_id=public.fn_finance_party_for_customer(v_customer_id),updated_at=now()
      where related_order_id=p_order_id and document_type::text='sales_proforma' and status::text in ('draft','pending_approval');
  end if;

  -- Move current line numbers out of the way so arbitrary reordering remains
  -- compatible with the unique(order_id,line_no) constraint.
  update public.order_items set line_no=line_no+100000 where order_id=p_order_id;

  for v_item in select value||jsonb_build_object('_line_no',ordinality) from jsonb_array_elements(p_items) with ordinality rows(value,ordinality)
  loop
    v_item_id:=nullif(v_item->>'id','')::uuid;
    if v_item_id is null then
      insert into public.order_items(
        order_id,line_no,item_name_fa,item_name_en,warehouse_item_code,quantity,unit,
        unit_price,discount_percent,discount_amount,notes
      ) values(
        p_order_id,(v_item->>'_line_no')::integer,trim(v_item->>'item_name_fa'),nullif(trim(v_item->>'item_name_en'),''),
        nullif(trim(v_item->>'warehouse_item_code'),''),nullif(v_item->>'quantity','')::numeric,
        coalesce(nullif(trim(v_item->>'unit'),''),'عدد'),coalesce(nullif(v_item->>'unit_price','')::numeric,0),
        greatest(0,least(100,coalesce(nullif(v_item->>'discount_percent','')::numeric,0))),
        greatest(0,coalesce(nullif(v_item->>'discount_amount','')::numeric,0)),nullif(trim(v_item->>'notes'),'')
      );
    else
      update public.order_items
      set line_no=(v_item->>'_line_no')::integer,item_name_fa=trim(v_item->>'item_name_fa'),
          item_name_en=nullif(trim(v_item->>'item_name_en'),''),warehouse_item_code=nullif(trim(v_item->>'warehouse_item_code'),''),
          quantity=nullif(v_item->>'quantity','')::numeric,unit=coalesce(nullif(trim(v_item->>'unit'),''),'عدد'),
          unit_price=coalesce(nullif(v_item->>'unit_price','')::numeric,0),
          discount_percent=greatest(0,least(100,coalesce(nullif(v_item->>'discount_percent','')::numeric,0))),
          discount_amount=greatest(0,coalesce(nullif(v_item->>'discount_amount','')::numeric,0)),
          notes=nullif(trim(v_item->>'notes'),'')
      where id=v_item_id and order_id=p_order_id;
    end if;
  end loop;

  -- Synchronize every active order-derived sales document from the edited order.
  for v_doc in
    select d.* from public.finance_documents d
    where d.related_order_id=p_order_id
      and d.document_type::text in ('sales_proforma','sales_invoice')
      and d.status::text not in ('void','cancelled')
    order by d.created_at,d.id
    for update
  loop
    select coalesce(jsonb_agg(jsonb_build_object(
      'item_type','goods','description_fa',oi.item_name_fa,'description_en',oi.item_name_en,
      'quantity',oi.quantity,'unit',oi.unit,'unit_price',oi.unit_price,
      'discount_amount',oi.discount_amount,'tax_rate',coalesce(oldfi.tax_rate,0),
      'warehouse_item_id',wi.id,'order_item_id',oi.id,
      'price_currency_snapshot',oldfi.price_currency_snapshot,
      'base_cost_price_snapshot',oldfi.base_cost_price_snapshot,
      'base_sale_price_snapshot',oldfi.base_sale_price_snapshot,
      'exchange_rate_rial_snapshot',oldfi.exchange_rate_rial_snapshot,
      'catalog_cost_rial_snapshot',oldfi.catalog_cost_rial_snapshot,
      'catalog_sale_rial_snapshot',oldfi.catalog_sale_rial_snapshot,
      'price_snapshot_at',oldfi.price_snapshot_at
    ) order by oi.line_no),'[]'::jsonb)
    into v_fin_items
    from public.order_items oi
    left join public.warehouse_items wi on wi.item_code=oi.warehouse_item_code
    left join lateral(
      select fi.* from public.finance_document_items fi
      where fi.document_id=v_doc.id and fi.order_item_id=oi.id
      order by fi.line_no limit 1
    ) oldfi on true
    where oi.order_id=p_order_id and not (oi.id=any(v_removed_ids));

    if v_doc.document_type::text='sales_invoice' and v_doc.status::text in ('approved','sent','partially_paid','paid') then
      v_doc_sync:=public.fn_update_confirmed_finance_document(
        v_doc.id,
        jsonb_build_object('party_id',v_doc.party_id,'related_order_id',p_order_id,'issue_date',v_doc.issue_date,
          'due_date',v_doc.due_date,'is_official',v_doc.is_official,'description',v_doc.description,
          'print_note',v_doc.print_note,'discount_amount',v_doc.discount_amount),
        v_fin_items,'ویرایش مرحله‌ای سفارش '||v_old.order_code||': '||v_reason
      );
    else
      -- Proformas and unposted invoices have no immutable journal/physical effect.
      if p_order ? 'invoice_print_note' then update public.finance_documents set print_note=nullif(trim(coalesce(p_order->>'invoice_print_note','')),'') where id=v_doc.id; end if;
      delete from public.finance_document_items where document_id=v_doc.id;
      insert into public.finance_document_items(
        document_id,line_no,item_type,description_fa,description_en,quantity,unit,unit_price,
        discount_amount,tax_rate,warehouse_item_id,order_item_id,
        price_currency_snapshot,base_cost_price_snapshot,base_sale_price_snapshot,
        exchange_rate_rial_snapshot,catalog_cost_rial_snapshot,catalog_sale_rial_snapshot,price_snapshot_at
      )
      select v_doc.id,ordinality,'goods',trim(e->>'description_fa'),nullif(e->>'description_en',''),
        (e->>'quantity')::numeric,coalesce(nullif(e->>'unit',''),'عدد'),coalesce(nullif(e->>'unit_price','')::numeric,0),
        coalesce(nullif(e->>'discount_amount','')::numeric,0),coalesce(nullif(e->>'tax_rate','')::numeric,0),
        nullif(e->>'warehouse_item_id','')::uuid,nullif(e->>'order_item_id','')::uuid,
        nullif(e->>'price_currency_snapshot',''),nullif(e->>'base_cost_price_snapshot','')::numeric,
        nullif(e->>'base_sale_price_snapshot','')::numeric,nullif(e->>'exchange_rate_rial_snapshot','')::numeric,
        nullif(e->>'catalog_cost_rial_snapshot','')::numeric,nullif(e->>'catalog_sale_rial_snapshot','')::numeric,
        nullif(e->>'price_snapshot_at','')::timestamptz
      from jsonb_array_elements(v_fin_items) with ordinality rows(e,ordinality);
      perform public.fn_finance_recalculate_document_totals(v_doc.id);
      perform public.fn_log_finance_document_event(v_doc.id,'note',
        'اقلام سند با نسخه '||v_revision::text||' سفارش همگام شد: '||v_reason,
        v_doc.status,v_doc.status,jsonb_build_object('order_revision',v_revision));
      v_doc_sync:=jsonb_build_object('id',v_doc.id,'mode','draft_or_proforma_sync');
    end if;
    v_finance_sync:=v_finance_sync||jsonb_build_array(v_doc_sync);
  end loop;

  -- Preserve reservation history before removing an unexecuted line.
  if cardinality(v_removed_ids)>0 then
    update public.order_inventory_reservations
    set status='released',released_at=coalesce(released_at,now()),
        notes=concat_ws(E'\n',notes,'آزادسازی به دلیل حذف امن قلم در نسخه '||v_revision::text),
        order_item_id=null
    where order_item_id=any(v_removed_ids);
    delete from public.order_items where order_id=p_order_id and id=any(v_removed_ids);
  end if;

  select count(*),max(quantity) into v_current_item_count,v_single_quantity
  from public.order_items where order_id=p_order_id;
  v_expected_date:=case when p_order?'expected_delivery_date' then nullif(p_order->>'expected_delivery_date','')::date else v_old.expected_delivery_date end;
  v_title:=case when p_order?'title_fa' then coalesce(nullif(trim(p_order->>'title_fa'),''),v_old.title_fa) else v_old.title_fa end;

  if v_production_count=1 and v_current_item_count=1 then
    if v_single_quantity<v_produced then raise exception 'مقدار جدید از مقدار تولیدشده کمتر است'; end if;
    update public.production_orders
    set quantity_planned=v_single_quantity,planned_end=coalesce(v_expected_date,planned_end),
        notes=concat_ws(E'\n',notes,'همگام‌سازی با نسخه '||v_revision::text||' سفارش: '||v_reason),updated_at=now()
    where id=v_production_id and status::text<>'cancelled';
  elsif v_production_count>0 and (v_has_quantity_change or cardinality(v_removed_ids)>0 or v_new_count>0) then
    v_warnings:=v_warnings||jsonb_build_array('برنامه تولید چندقلمی به‌صورت مخرب تغییر نکرد؛ برای بازبینی به تولید اعلان شد.');
    perform public.fn_log_order_event(p_order_id,'production','بازبینی برنامه تولید پس از ویرایش سفارش',v_reason);
  end if;

  update public.rnd_projects
  set title_fa=v_title,planned_end=coalesce(v_expected_date,planned_end),
      technical_notes=concat_ws(E'\n',technical_notes,'همگام‌سازی نسخه '||v_revision::text||' سفارش: '||v_reason),updated_at=now()
  where source_order_id=p_order_id and status::text not in ('rejected','archived','sent_to_production');

  if v_finance_confirmed or exists(select 1 from public.order_inventory_reservations where order_id=p_order_id and status='reserved') then
    v_reservations:=public.fn_sync_order_inventory_reservations(p_order_id,false);
  end if;

  perform public.fn_log_order_event(
    p_order_id,'note','نسخه '||v_revision::text||' سفارش ثبت شد',
    v_reason||' — اسناد فیزیکی قبلی بدون بازنویسی حفظ شدند.'
  );

  update public.order_revision_snapshots
  set sync_result=jsonb_build_object(
    'finance_documents',v_finance_sync,'reservations_synced',v_reservations,
    'production_count',v_production_count,'warnings',v_warnings
  )
  where order_id=p_order_id and revision_no=v_revision;

  return jsonb_build_object(
    'order_id',p_order_id,'revision_no',v_revision,'finance_documents',v_finance_sync,
    'reservations_synced',v_reservations,'warnings',v_warnings
  );
end;
$$;


-- ========== 176_order_print_note_creation.sql ==========
-- Create order/proforma note in the same transaction.
create or replace function public.fn_app_create_order(
  p_customer jsonb,
  p_order jsonb,
  p_items jsonb default '[]'::jsonb,
  p_create_proforma boolean default false,
  p_ref_finance boolean default false,
  p_ref_warehouse boolean default false,
  p_ref_path boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_customer_id uuid;
  v_order_id uuid;
  v_order_code text;
  v_doc_id uuid;
  v_item jsonb;
  v_item_no bigint;
  v_sales_path public.order_sales_path;
  v_target_module text;
  v_target_role public.user_role;
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and not public.has_role(array['admin','sales']) then
    raise exception 'Only sales/admin can create orders';
  end if;

  if v_actor is null then
    select id into v_actor from public.profiles where role = 'admin' and is_active limit 1;
  end if;

  v_customer_id := nullif(p_order->>'customer_id', '')::uuid;
  if v_customer_id is null then
    insert into public.customers (
      company_name, contact_person_name, contact_phone, contact_email, city, address,
      preferred_contact_channel, acquisition_source, crm_status, lead_score,
      assigned_sales_id, created_by
    ) values (
      coalesce(nullif(p_customer->>'company_name', ''), 'مشتری جدید'),
      nullif(p_customer->>'contact_person_name', ''),
      nullif(p_customer->>'contact_phone', ''),
      nullif(p_customer->>'contact_email', ''),
      nullif(p_customer->>'city', ''),
      nullif(p_customer->>'address', ''),
      nullif(p_customer->>'preferred_contact_channel', '')::public.crm_contact_channel,
      coalesce(nullif(p_customer->>'acquisition_source', ''), 'ثبت سفارش'),
      coalesce(nullif(p_customer->>'crm_status', '')::public.crm_party_status, 'lead'),
      coalesce(nullif(p_customer->>'lead_score', '')::int, 50),
      v_actor,
      v_actor
    ) returning id into v_customer_id;
  end if;

  v_sales_path := coalesce(nullif(p_order->>'sales_path', '')::public.order_sales_path, 'trading');

  insert into public.orders (
    order_code, customer_id, sales_path, workflow_template_id, current_stage,
    registered_at, title_fa, title_en, description_fa, priority,
    expected_delivery_date, sales_officer_id, created_by, contact_channel,
    customer_phone_snapshot, customer_city_snapshot
  ) values (
    null,
    v_customer_id,
    v_sales_path,
    nullif(p_order->>'workflow_template_id', '')::uuid,
    null,
    coalesce(nullif(p_order->>'registered_at', '')::date, current_date),
    coalesce(nullif(p_order->>'title_fa', ''), 'سفارش جدید'),
    nullif(p_order->>'title_en', ''),
    nullif(p_order->>'description_fa', ''),
    coalesce(nullif(p_order->>'priority', '')::smallint, 2),
    nullif(p_order->>'expected_delivery_date', '')::date,
    v_actor,
    v_actor,
    nullif(p_order->>'contact_channel', '')::public.crm_contact_channel,
    nullif(p_order->>'customer_phone_snapshot', ''),
    nullif(p_order->>'customer_city_snapshot', '')
  ) returning id, order_code into v_order_id, v_order_code;

  update public.orders set invoice_print_note=nullif(trim(coalesce(p_order->>'invoice_print_note','')),'') where id=v_order_id;

  for v_item, v_item_no in
    select value, ordinality
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) with ordinality
  loop
    insert into public.order_items (
      order_id, line_no, item_name_fa, item_name_en, warehouse_item_code,
      quantity, unit, unit_price, discount_percent, discount_amount, notes
    ) values (
      v_order_id,
      v_item_no::integer,
      coalesce(nullif(v_item->>'item_name_fa', ''), 'قلم سفارش'),
      nullif(v_item->>'item_name_en', ''),
      nullif(v_item->>'warehouse_item_code', ''),
      coalesce(nullif(v_item->>'quantity', '')::numeric, 1),
      coalesce(nullif(v_item->>'unit', ''), 'عدد'),
      coalesce(nullif(v_item->>'unit_price', '')::numeric, 0),
      least(100, greatest(0, coalesce(nullif(v_item->>'discount_percent', '')::numeric, 0))),
      greatest(0, coalesce(nullif(v_item->>'discount_amount', '')::numeric, 0)),
      nullif(v_item->>'notes', '')
    );
  end loop;

  if p_create_proforma then
    v_doc_id := public.fn_create_sales_proforma_from_order(v_order_id);
  end if;
  if p_ref_finance then
    perform public.fn_create_order_referral(v_order_id, 'accounting'::text, ('صدور/پیگیری فاکتور سفارش ' || v_order_code)::text, null::text, 'accountant'::public.user_role, 2::integer, null::date);
  end if;
  if p_ref_warehouse then
    perform public.fn_create_order_referral(v_order_id, 'warehouse'::text, ('بررسی موجودی سفارش ' || v_order_code)::text, null::text, 'warehouse'::public.user_role, 2::integer, null::date);
  end if;
  if p_ref_path and v_sales_path::text <> 'repair_install' then
    v_target_module := case v_sales_path when 'rnd' then 'rnd' when 'production' then 'production' else 'warehouse' end;
    v_target_role := case v_sales_path when 'rnd' then 'rnd'::public.user_role when 'production' then 'production'::public.user_role else 'warehouse'::public.user_role end;
    perform public.fn_create_order_referral(v_order_id, v_target_module::text, ('ارجاع مسیر سفارش ' || v_order_code)::text, null::text, v_target_role, 2::integer, null::date);
  end if;

  perform public.fn_log_crm_interaction(v_customer_id, ('ثبت سفارش ' || v_order_code)::text, null::text, 'note', null, v_order_id);
  return jsonb_build_object('id', v_order_id, 'order_code', v_order_code, 'proforma_id', v_doc_id);
end;
$$;

create or replace function public.fn_create_sales_proforma_from_order(p_order_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_party_id uuid;
  v_doc_id uuid;
begin
  if coalesce(auth.role(),'') <> 'service_role'
     and not public.has_role(array['admin','accountant','sales']) then
    raise exception 'Not allowed to create proforma from order';
  end if;

  select * into v_order from public.orders where id = p_order_id;
  if not found then raise exception 'Order not found'; end if;

  select id into v_doc_id
  from public.finance_documents
  where related_order_id = p_order_id
    and document_type = 'sales_proforma'
    and status <> 'void'
  order by created_at desc
  limit 1;
  if v_doc_id is not null then return v_doc_id; end if;

  v_party_id := public.fn_finance_party_for_customer(v_order.customer_id);
  insert into public.finance_documents (
    doc_number, document_type, status, party_id, related_order_id,
    source_module, source_record_id, issue_date, due_date, description, created_by
  ) values (
    null, 'sales_proforma', 'draft', v_party_id, v_order.id,
    'orders', v_order.id, current_date,
    coalesce(v_order.expected_delivery_date,current_date + 7),
    'پیش‌فاکتور برای سفارش ' || v_order.order_code, auth.uid()
  ) returning id into v_doc_id;

  update public.finance_documents set print_note=v_order.invoice_print_note where id=v_doc_id;

  insert into public.finance_document_items (
    document_id, line_no, item_type, description_fa, description_en,
    quantity, unit, unit_price, discount_amount, tax_rate,
    warehouse_item_id, order_item_id
  )
  select
    v_doc_id, oi.line_no, 'goods', oi.item_name_fa, oi.item_name_en,
    oi.quantity, oi.unit, oi.unit_price,
    least(greatest(coalesce(oi.discount_amount,0),0), oi.quantity * oi.unit_price),
    0, wi.id, oi.id
  from public.order_items oi
  left join public.warehouse_items wi on wi.item_code = oi.warehouse_item_code
  where oi.order_id = p_order_id
  order by oi.line_no;

  perform public.fn_finance_recalculate_document_totals(v_doc_id);
  perform public.fn_log_order_event(p_order_id, 'finance', 'پیش‌فاکتور از سفارش با ترتیب پایدار اقلام ساخته شد', null, null, null, jsonb_build_object('finance_document_id',v_doc_id));
  return v_doc_id;
end;
$$;


-- ========== 177_order_print_note_invoices.sql ==========
-- Apply order note to new direct invoice and preserve proforma note on conversion.
create or replace function public.fn_create_sales_invoice_from_order(p_order_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_party_id uuid;
  v_doc_id uuid;
begin
  if coalesce(auth.role(),'') <> 'service_role'
     and not public.has_role(array['admin','accountant','sales']) then
    raise exception 'Not allowed to create invoice from order';
  end if;

  select * into v_order from public.orders where id = p_order_id;
  if not found then raise exception 'Order not found'; end if;

  select id into v_doc_id
  from public.finance_documents
  where related_order_id = p_order_id
    and document_type = 'sales_invoice'
    and status <> 'void'
  order by created_at desc
  limit 1;
  if v_doc_id is not null then return v_doc_id; end if;

  v_party_id := public.fn_finance_party_for_customer(v_order.customer_id);
  insert into public.finance_documents (
    doc_number, document_type, status, party_id, related_order_id,
    source_module, source_record_id, issue_date, due_date, description, created_by
  ) values (
    null, 'sales_invoice', 'draft', v_party_id, v_order.id,
    'orders', v_order.id, current_date,
    coalesce(v_order.expected_delivery_date,current_date + 7),
    'فاکتور فروش برای سفارش ' || v_order.order_code, auth.uid()
  ) returning id into v_doc_id;

  update public.finance_documents set print_note=v_order.invoice_print_note where id=v_doc_id;

  insert into public.finance_document_items (
    document_id, line_no, item_type, description_fa, description_en,
    quantity, unit, unit_price, discount_amount, tax_rate,
    warehouse_item_id, order_item_id
  )
  select
    v_doc_id, oi.line_no, 'goods', oi.item_name_fa, oi.item_name_en,
    oi.quantity, oi.unit, oi.unit_price,
    least(greatest(coalesce(oi.discount_amount,0),0), oi.quantity * oi.unit_price),
    0, wi.id, oi.id
  from public.order_items oi
  left join public.warehouse_items wi on wi.item_code = oi.warehouse_item_code
  where oi.order_id = p_order_id
  order by oi.line_no;

  perform public.fn_finance_recalculate_document_totals(v_doc_id);
  perform public.fn_log_order_event(p_order_id, 'finance', 'فاکتور فروش از سفارش با ترتیب پایدار اقلام ساخته شد', null, null, null, jsonb_build_object('finance_document_id',v_doc_id));
  return v_doc_id;
end;
$$;

create or replace function public.fn_convert_finance_proforma_to_invoice(p_proforma_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_src public.finance_documents%rowtype;
  v_invoice_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and not public.has_role(array['admin','accountant','sales']) then
    raise exception 'Only sales/accountant/admin can convert proformas';
  end if;

  select * into v_src
  from public.finance_documents
  where id = p_proforma_id
  for update;

  if not found then
    raise exception 'Proforma not found';
  end if;

  if v_src.document_type <> 'sales_proforma' then
    raise exception 'Only sales proforma can be converted';
  end if;

  if v_src.status in ('cancelled','void') then
    raise exception 'Cancelled/void proforma cannot be converted';
  end if;

  select id into v_invoice_id
  from public.finance_documents
  where converted_from_document_id = p_proforma_id
    and document_type = 'sales_invoice'
    and status <> 'void'
  limit 1;

  if v_invoice_id is not null then
    return v_invoice_id;
  end if;

  insert into public.finance_documents (
    doc_number,
    document_type,
    status,
    party_id,
    related_order_id,
    related_quotation_id,
    related_rnd_project_id,
    related_production_order_id,
    source_module,
    source_record_id,
    issue_date,
    due_date,
    currency,
    exchange_rate,
    description,
    discount_amount,
    is_official,
    converted_from_document_id,
    created_by
  ) values (
    null,
    'sales_invoice',
    'draft',
    v_src.party_id,
    v_src.related_order_id,
    v_src.related_quotation_id,
    v_src.related_rnd_project_id,
    v_src.related_production_order_id,
    v_src.source_module,
    v_src.source_record_id,
    current_date,
    v_src.due_date,
    v_src.currency,
    v_src.exchange_rate,
    'تبدیل‌شده از پیش‌فاکتور ' || v_src.doc_number,
    v_src.discount_amount,
    v_src.is_official,
    p_proforma_id,
    auth.uid()
  ) returning id into v_invoice_id;

  update public.finance_documents set print_note=v_src.print_note where id=v_invoice_id;

  insert into public.finance_document_items (
    document_id, line_no, item_type, description_fa, description_en,
    quantity, unit, unit_price, discount_amount, tax_rate,
    warehouse_item_id, order_item_id, expense_category_id, cost_center_id
  )
  select
    v_invoice_id, line_no, item_type, description_fa, description_en,
    quantity, unit, unit_price, discount_amount, tax_rate,
    warehouse_item_id, order_item_id, expense_category_id, cost_center_id
  from public.finance_document_items
  where document_id = p_proforma_id
  order by line_no;

  perform public.fn_finance_recalculate_document_totals(v_invoice_id);

  perform public.fn_log_finance_document_event(
    p_proforma_id,
    'converted_to_invoice',
    'پیش‌فاکتور به فاکتور فروش تبدیل شد',
    v_src.status,
    v_src.status,
    jsonb_build_object('invoice_id', v_invoice_id)
  );

  perform public.fn_log_finance_document_event(
    v_invoice_id,
    'converted_to_invoice',
    'فاکتور از پیش‌فاکتور ' || v_src.doc_number || ' ساخته شد',
    null,
    'draft',
    jsonb_build_object('proforma_id', p_proforma_id)
  );

  return v_invoice_id;
end;
$$;
notify pgrst, 'reload schema';


-- ========== 178_order_document_creation_lock.sql ==========
-- Serialize order-linked document creation with order edits and other order-linked creates.
-- This is not a substitute for reviewing every document, payment and shipment entry point.
create or replace function public.fn_create_sales_proforma_from_order(p_order_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_party_id uuid;
  v_doc_id uuid;
begin
  if coalesce(auth.role(),'') <> 'service_role'
     and not public.has_role(array['admin','accountant','sales']) then
    raise exception 'Not allowed to create proforma from order';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;

  select id into v_doc_id
  from public.finance_documents
  where related_order_id = p_order_id
    and document_type = 'sales_proforma'
    and status <> 'void'
  order by created_at desc
  limit 1;
  if v_doc_id is not null then return v_doc_id; end if;

  v_party_id := public.fn_finance_party_for_customer(v_order.customer_id);
  insert into public.finance_documents (
    doc_number, document_type, status, party_id, related_order_id,
    source_module, source_record_id, issue_date, due_date, description, created_by
  ) values (
    null, 'sales_proforma', 'draft', v_party_id, v_order.id,
    'orders', v_order.id, current_date,
    coalesce(v_order.expected_delivery_date,current_date + 7),
    'پیش‌فاکتور برای سفارش ' || v_order.order_code, auth.uid()
  ) returning id into v_doc_id;

  update public.finance_documents set print_note=v_order.invoice_print_note where id=v_doc_id;

  insert into public.finance_document_items (
    document_id, line_no, item_type, description_fa, description_en,
    quantity, unit, unit_price, discount_amount, tax_rate,
    warehouse_item_id, order_item_id
  )
  select
    v_doc_id, oi.line_no, 'goods', oi.item_name_fa, oi.item_name_en,
    oi.quantity, oi.unit, oi.unit_price,
    least(greatest(coalesce(oi.discount_amount,0),0), oi.quantity * oi.unit_price),
    0, wi.id, oi.id
  from public.order_items oi
  left join public.warehouse_items wi on wi.item_code = oi.warehouse_item_code
  where oi.order_id = p_order_id
  order by oi.line_no;

  perform public.fn_finance_recalculate_document_totals(v_doc_id);
  perform public.fn_log_order_event(p_order_id, 'finance', 'پیش‌فاکتور از سفارش با ترتیب پایدار اقلام ساخته شد', null, null, null, jsonb_build_object('finance_document_id',v_doc_id));
  return v_doc_id;
end;
$$;

create or replace function public.fn_create_sales_invoice_from_order(p_order_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_party_id uuid;
  v_doc_id uuid;
begin
  if coalesce(auth.role(),'') <> 'service_role'
     and not public.has_role(array['admin','accountant','sales']) then
    raise exception 'Not allowed to create invoice from order';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;

  select id into v_doc_id
  from public.finance_documents
  where related_order_id = p_order_id
    and document_type = 'sales_invoice'
    and status <> 'void'
  order by created_at desc
  limit 1;
  if v_doc_id is not null then return v_doc_id; end if;

  v_party_id := public.fn_finance_party_for_customer(v_order.customer_id);
  insert into public.finance_documents (
    doc_number, document_type, status, party_id, related_order_id,
    source_module, source_record_id, issue_date, due_date, description, created_by
  ) values (
    null, 'sales_invoice', 'draft', v_party_id, v_order.id,
    'orders', v_order.id, current_date,
    coalesce(v_order.expected_delivery_date,current_date + 7),
    'فاکتور فروش برای سفارش ' || v_order.order_code, auth.uid()
  ) returning id into v_doc_id;

  update public.finance_documents set print_note=v_order.invoice_print_note where id=v_doc_id;

  insert into public.finance_document_items (
    document_id, line_no, item_type, description_fa, description_en,
    quantity, unit, unit_price, discount_amount, tax_rate,
    warehouse_item_id, order_item_id
  )
  select
    v_doc_id, oi.line_no, 'goods', oi.item_name_fa, oi.item_name_en,
    oi.quantity, oi.unit, oi.unit_price,
    least(greatest(coalesce(oi.discount_amount,0),0), oi.quantity * oi.unit_price),
    0, wi.id, oi.id
  from public.order_items oi
  left join public.warehouse_items wi on wi.item_code = oi.warehouse_item_code
  where oi.order_id = p_order_id
  order by oi.line_no;

  perform public.fn_finance_recalculate_document_totals(v_doc_id);
  perform public.fn_log_order_event(p_order_id, 'finance', 'فاکتور فروش از سفارش با ترتیب پایدار اقلام ساخته شد', null, null, null, jsonb_build_object('finance_document_id',v_doc_id));
  return v_doc_id;
end;
$$;

notify pgrst, 'reload schema';


-- ========== 179_orders_terminal_completion_status.sql ==========
-- Completion reflects the explicitly terminal workflow step, not visual progress.
create or replace function public.fn_orders_fast_overview(
  p_date_from date default null,
  p_date_to date default null,
  p_sales_path text default null,
  p_limit integer default 200
)
returns table (
  id uuid,
  order_code text,
  customer_id uuid,
  customer_name text,
  contact_phone text,
  customer_city text,
  preferred_contact_channel text,
  acquisition_source text,
  sales_path text,
  current_stage text,
  current_stage_name_fa text,
  workflow_template_id uuid,
  workflow_template_name text,
  total_stages bigint,
  done_stages bigint,
  progress_percent numeric,
  registered_at date,
  expected_delivery_date date,
  days_to_delivery integer,
  delivery_status text,
  stock_short_items bigint,
  stock_unknown_items bigint,
  stock_status text,
  proforma_count bigint,
  invoice_count bigint,
  invoiced_amount numeric,
  paid_amount numeric,
  balance_amount numeric,
  financial_status text,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and not public.is_active_user() then
    raise exception 'Access denied';
  end if;

  return query
  with limited_orders as (
    select
      o.id,
      o.order_code,
      o.customer_id,
      o.sales_path,
      o.current_stage,
      o.workflow_template_id,
      o.registered_at,
      o.expected_delivery_date,
      o.is_cancelled,
      o.customer_phone_snapshot,
      o.customer_city_snapshot,
      o.contact_channel,
      o.created_at,
      o.updated_at,
      c.company_name,
      c.contact_phone,
      c.city,
      c.preferred_contact_channel,
      c.acquisition_source
    from public.orders o
    join public.customers c on c.id = o.customer_id
    where (p_date_from is null or o.registered_at >= p_date_from)
      and (p_date_to is null or o.registered_at <= p_date_to)
      and (p_sales_path is null or p_sales_path = '' or o.sales_path::text = p_sales_path)
    order by o.registered_at desc, o.created_at desc
    limit greatest(1, least(coalesce(p_limit, 200), 500))
  ), stage_counts as (
    select
      osi.order_id,
      count(*) as total_stages,
      count(*) filter (where osi.status = 'done') as done_stages,
      count(*) filter (where osi.status = 'current') as current_stage_count
    from public.order_stage_instances osi
    join limited_orders lo on lo.id = osi.order_id
    group by osi.order_id
  ), stock_summary as (
    select
      oi.order_id,
      0::bigint as short_items,
      count(*) filter (where nullif(oi.warehouse_item_code, '') is not null and wi.id is null) as unknown_items
    from public.order_items oi
    join limited_orders lo on lo.id = oi.order_id
    left join public.warehouse_items wi on wi.item_code = oi.warehouse_item_code
    group by oi.order_id
  ), finance_summary as (
    select
      d.related_order_id as order_id,
      coalesce(sum(d.total_amount) filter (where d.document_type in ('sales_invoice','debit_note') and d.status <> 'void'), 0) as invoiced_amount,
      coalesce(sum(d.paid_amount) filter (where d.document_type in ('sales_invoice','debit_note') and d.status <> 'void'), 0) as paid_amount,
      coalesce(sum(d.balance_amount) filter (where d.document_type in ('sales_invoice','debit_note') and d.status <> 'void'), 0) as balance_amount,
      count(*) filter (where d.document_type = 'sales_proforma' and d.status <> 'void') as proforma_count,
      count(*) filter (where d.document_type = 'sales_invoice' and d.status <> 'void') as invoice_count
    from public.finance_documents d
    join limited_orders lo on lo.id = d.related_order_id
    group by d.related_order_id
  )
  select
    lo.id,
    lo.order_code,
    lo.customer_id,
    lo.company_name as customer_name,
    coalesce(lo.customer_phone_snapshot, lo.contact_phone) as contact_phone,
    coalesce(lo.customer_city_snapshot, lo.city) as customer_city,
    coalesce(lo.contact_channel::text, lo.preferred_contact_channel::text) as preferred_contact_channel,
    lo.acquisition_source,
    lo.sales_path::text as sales_path,
    lo.current_stage,
    coalesce(osi.stage_name_fa, osd.stage_name_fa, lo.current_stage) as current_stage_name_fa,
    lo.workflow_template_id,
    wt.name_fa as workflow_template_name,
    coalesce(sc.total_stages, 0) as total_stages,
    coalesce(sc.done_stages, 0) as done_stages,
    case when coalesce(sc.total_stages, 0) > 0
         then round(((coalesce(sc.done_stages, 0) + coalesce(sc.current_stage_count, 0))::numeric / sc.total_stages) * 100, 1)
         else 0 end as progress_percent,
    lo.registered_at,
    lo.expected_delivery_date,
    (lo.expected_delivery_date - current_date)::integer as days_to_delivery,
    case
      when lo.is_cancelled then 'cancelled'
      when lo.current_stage = 'closed' or coalesce(tpl_step.is_terminal, osd.is_terminal, false) then 'closed'
      when lo.expected_delivery_date < current_date then 'late'
      when lo.expected_delivery_date <= current_date + 3 then 'due_soon'
      else 'on_track'
    end as delivery_status,
    coalesce(ss.short_items, 0) as stock_short_items,
    coalesce(ss.unknown_items, 0) as stock_unknown_items,
    case
      when coalesce(ss.short_items, 0) > 0 then 'short'
      when coalesce(ss.unknown_items, 0) > 0 then 'unknown'
      else 'available'
    end as stock_status,
    coalesce(fs.proforma_count, 0) as proforma_count,
    coalesce(fs.invoice_count, 0) as invoice_count,
    coalesce(fs.invoiced_amount, 0) as invoiced_amount,
    coalesce(fs.paid_amount, 0) as paid_amount,
    coalesce(fs.balance_amount, 0) as balance_amount,
    case
      when coalesce(fs.invoice_count, 0) = 0 and coalesce(fs.proforma_count, 0) = 0 then 'none'
      when coalesce(fs.balance_amount, 0) <= 0 and coalesce(fs.invoice_count, 0) > 0 then 'paid'
      when coalesce(fs.paid_amount, 0) > 0 then 'partial'
      when coalesce(fs.invoice_count, 0) > 0 then 'invoiced'
      else 'proforma'
    end as financial_status,
    lo.created_at,
    lo.updated_at
  from limited_orders lo
  left join public.order_workflow_templates wt on wt.id = lo.workflow_template_id
  left join stage_counts sc on sc.order_id = lo.id
  left join stock_summary ss on ss.order_id = lo.id
  left join finance_summary fs on fs.order_id = lo.id
  left join public.order_stage_instances osi on osi.order_id = lo.id and osi.stage_key = lo.current_stage
  left join public.order_workflow_template_steps tpl_step on tpl_step.id = osi.template_step_id
  left join public.order_status_definitions osd on osd.sales_path = lo.sales_path and osd.stage_key = lo.current_stage
  order by lo.registered_at desc, lo.created_at desc;
end;
$$;

create or replace function public.fn_orders_sales_overview_2000(
  p_date_from date default null,
  p_date_to date default null,
  p_sales_path text default null,
  p_limit integer default 200
)
returns table (
  id uuid,
  order_code text,
  customer_id uuid,
  customer_name text,
  contact_phone text,
  customer_city text,
  preferred_contact_channel text,
  acquisition_source text,
  sales_path text,
  current_stage text,
  current_stage_name_fa text,
  workflow_template_id uuid,
  workflow_template_name text,
  total_stages bigint,
  done_stages bigint,
  progress_percent numeric,
  registered_at date,
  expected_delivery_date date,
  days_to_delivery integer,
  delivery_status text,
  stock_short_items bigint,
  stock_unknown_items bigint,
  stock_status text,
  proforma_count bigint,
  invoice_count bigint,
  invoiced_amount numeric,
  paid_amount numeric,
  balance_amount numeric,
  financial_status text,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.fn_has_full_orders_module_access() then
    raise exception 'Access denied';
  end if;

  return query
  with limited_orders as (
    select
      o.id,
      o.order_code,
      o.customer_id,
      o.sales_path,
      o.current_stage,
      o.workflow_template_id,
      o.registered_at,
      o.expected_delivery_date,
      o.is_cancelled,
      o.customer_phone_snapshot,
      o.customer_city_snapshot,
      o.contact_channel,
      o.created_at,
      o.updated_at,
      c.company_name,
      c.contact_phone,
      c.city,
      c.preferred_contact_channel,
      c.acquisition_source
    from public.orders o
    join public.customers c on c.id = o.customer_id
    where (p_date_from is null or o.registered_at >= p_date_from)
      and (p_date_to is null or o.registered_at <= p_date_to)
      and (p_sales_path is null or p_sales_path = '' or o.sales_path::text = p_sales_path)
    order by o.registered_at desc, o.created_at desc
    limit greatest(1, least(coalesce(p_limit, 2000), 2000))
  ), stage_counts as (
    select
      osi.order_id,
      count(*) as total_stages,
      count(*) filter (where osi.status = 'done') as done_stages,
      count(*) filter (where osi.status = 'current') as current_stage_count
    from public.order_stage_instances osi
    join limited_orders lo on lo.id = osi.order_id
    group by osi.order_id
  ), stock_summary as (
    select
      oi.order_id,
      0::bigint as short_items,
      count(*) filter (where nullif(oi.warehouse_item_code, '') is not null and wi.id is null) as unknown_items
    from public.order_items oi
    join limited_orders lo on lo.id = oi.order_id
    left join public.warehouse_items wi on wi.item_code = oi.warehouse_item_code
    group by oi.order_id
  ), finance_summary as (
    select
      d.related_order_id as order_id,
      coalesce(sum(d.total_amount) filter (where d.document_type in ('sales_invoice','debit_note') and d.status <> 'void'), 0) as invoiced_amount,
      coalesce(sum(d.paid_amount) filter (where d.document_type in ('sales_invoice','debit_note') and d.status <> 'void'), 0) as paid_amount,
      coalesce(sum(d.balance_amount) filter (where d.document_type in ('sales_invoice','debit_note') and d.status <> 'void'), 0) as balance_amount,
      count(*) filter (where d.document_type = 'sales_proforma' and d.status <> 'void') as proforma_count,
      count(*) filter (where d.document_type = 'sales_invoice' and d.status <> 'void') as invoice_count
    from public.finance_documents d
    join limited_orders lo on lo.id = d.related_order_id
    group by d.related_order_id
  )
  select
    lo.id,
    lo.order_code,
    lo.customer_id,
    lo.company_name as customer_name,
    coalesce(lo.customer_phone_snapshot, lo.contact_phone) as contact_phone,
    coalesce(lo.customer_city_snapshot, lo.city) as customer_city,
    coalesce(lo.contact_channel::text, lo.preferred_contact_channel::text) as preferred_contact_channel,
    lo.acquisition_source,
    lo.sales_path::text as sales_path,
    lo.current_stage,
    coalesce(osi.stage_name_fa, osd.stage_name_fa, lo.current_stage) as current_stage_name_fa,
    lo.workflow_template_id,
    wt.name_fa as workflow_template_name,
    coalesce(sc.total_stages, 0) as total_stages,
    coalesce(sc.done_stages, 0) as done_stages,
    case when coalesce(sc.total_stages, 0) > 0
         then round(((coalesce(sc.done_stages, 0) + coalesce(sc.current_stage_count, 0))::numeric / sc.total_stages) * 100, 1)
         else 0 end as progress_percent,
    lo.registered_at,
    lo.expected_delivery_date,
    (lo.expected_delivery_date - current_date)::integer as days_to_delivery,
    case
      when lo.is_cancelled then 'cancelled'
      when lo.current_stage = 'closed' or coalesce(tpl_step.is_terminal, osd.is_terminal, false) then 'closed'
      when lo.expected_delivery_date < current_date then 'late'
      when lo.expected_delivery_date <= current_date + 3 then 'due_soon'
      else 'on_track'
    end as delivery_status,
    coalesce(ss.short_items, 0) as stock_short_items,
    coalesce(ss.unknown_items, 0) as stock_unknown_items,
    case
      when coalesce(ss.short_items, 0) > 0 then 'short'
      when coalesce(ss.unknown_items, 0) > 0 then 'unknown'
      else 'available'
    end as stock_status,
    coalesce(fs.proforma_count, 0) as proforma_count,
    coalesce(fs.invoice_count, 0) as invoice_count,
    coalesce(fs.invoiced_amount, 0) as invoiced_amount,
    coalesce(fs.paid_amount, 0) as paid_amount,
    coalesce(fs.balance_amount, 0) as balance_amount,
    case
      when coalesce(fs.invoice_count, 0) = 0 and coalesce(fs.proforma_count, 0) = 0 then 'none'
      when coalesce(fs.balance_amount, 0) <= 0 and coalesce(fs.invoice_count, 0) > 0 then 'paid'
      when coalesce(fs.paid_amount, 0) > 0 then 'partial'
      when coalesce(fs.invoice_count, 0) > 0 then 'invoiced'
      else 'proforma'
    end as financial_status,
    lo.created_at,
    lo.updated_at
  from limited_orders lo
  left join public.order_workflow_templates wt on wt.id = lo.workflow_template_id
  left join stage_counts sc on sc.order_id = lo.id
  left join stock_summary ss on ss.order_id = lo.id
  left join finance_summary fs on fs.order_id = lo.id
  left join public.order_stage_instances osi on osi.order_id = lo.id and osi.stage_key = lo.current_stage
  left join public.order_workflow_template_steps tpl_step on tpl_step.id = osi.template_step_id
  left join public.order_status_definitions osd on osd.sales_path = lo.sales_path and osd.stage_key = lo.current_stage
  order by lo.registered_at desc, lo.created_at desc;
end;
$$;

notify pgrst, 'reload schema';


-- ========== 180_order_overview_stock_status.sql ==========
-- Derive the overview stock indicator from the same stock source used by order details.
-- Unmapped service/product lines remain unknown; insufficient or other-reserved stock is short.
create or replace function public.fn_orders_fast_overview(
  p_date_from date default null,
  p_date_to date default null,
  p_sales_path text default null,
  p_limit integer default 200
)
returns table (
  id uuid,
  order_code text,
  customer_id uuid,
  customer_name text,
  contact_phone text,
  customer_city text,
  preferred_contact_channel text,
  acquisition_source text,
  sales_path text,
  current_stage text,
  current_stage_name_fa text,
  workflow_template_id uuid,
  workflow_template_name text,
  total_stages bigint,
  done_stages bigint,
  progress_percent numeric,
  registered_at date,
  expected_delivery_date date,
  days_to_delivery integer,
  delivery_status text,
  stock_short_items bigint,
  stock_unknown_items bigint,
  stock_status text,
  proforma_count bigint,
  invoice_count bigint,
  invoiced_amount numeric,
  paid_amount numeric,
  balance_amount numeric,
  financial_status text,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and not public.is_active_user() then
    raise exception 'Access denied';
  end if;

  return query
  with limited_orders as (
    select
      o.id,
      o.order_code,
      o.customer_id,
      o.sales_path,
      o.current_stage,
      o.workflow_template_id,
      o.registered_at,
      o.expected_delivery_date,
      o.is_cancelled,
      o.customer_phone_snapshot,
      o.customer_city_snapshot,
      o.contact_channel,
      o.created_at,
      o.updated_at,
      c.company_name,
      c.contact_phone,
      c.city,
      c.preferred_contact_channel,
      c.acquisition_source
    from public.orders o
    join public.customers c on c.id = o.customer_id
    where (p_date_from is null or o.registered_at >= p_date_from)
      and (p_date_to is null or o.registered_at <= p_date_to)
      and (p_sales_path is null or p_sales_path = '' or o.sales_path::text = p_sales_path)
    order by o.registered_at desc, o.created_at desc
    limit greatest(1, least(coalesce(p_limit, 200), 2000))
  ), stage_counts as (
    select
      osi.order_id,
      count(*) as total_stages,
      count(*) filter (where osi.status = 'done') as done_stages,
      count(*) filter (where osi.status = 'current') as current_stage_count
    from public.order_stage_instances osi
    join limited_orders lo on lo.id = osi.order_id
    group by osi.order_id
  ), stock_summary as (
    select
      v.order_id,
      count(*) filter (where v.stock_status in ('short','reserved_by_others')) as short_items,
      count(*) filter (where v.stock_status in ('no_code','invalid_code')) as unknown_items
    from public.v_order_stock_status v
    join limited_orders lo on lo.id = v.order_id
    group by v.order_id
  ), finance_summary as (
    select
      d.related_order_id as order_id,
      coalesce(sum(d.total_amount) filter (where d.document_type in ('sales_invoice','debit_note') and d.status <> 'void'), 0) as invoiced_amount,
      coalesce(sum(d.paid_amount) filter (where d.document_type in ('sales_invoice','debit_note') and d.status <> 'void'), 0) as paid_amount,
      coalesce(sum(d.balance_amount) filter (where d.document_type in ('sales_invoice','debit_note') and d.status <> 'void'), 0) as balance_amount,
      count(*) filter (where d.document_type = 'sales_proforma' and d.status <> 'void') as proforma_count,
      count(*) filter (where d.document_type = 'sales_invoice' and d.status <> 'void') as invoice_count
    from public.finance_documents d
    join limited_orders lo on lo.id = d.related_order_id
    group by d.related_order_id
  )
  select
    lo.id,
    lo.order_code,
    lo.customer_id,
    lo.company_name as customer_name,
    coalesce(lo.customer_phone_snapshot, lo.contact_phone) as contact_phone,
    coalesce(lo.customer_city_snapshot, lo.city) as customer_city,
    coalesce(lo.contact_channel::text, lo.preferred_contact_channel::text) as preferred_contact_channel,
    lo.acquisition_source,
    lo.sales_path::text as sales_path,
    lo.current_stage,
    coalesce(osi.stage_name_fa, osd.stage_name_fa, lo.current_stage) as current_stage_name_fa,
    lo.workflow_template_id,
    wt.name_fa as workflow_template_name,
    coalesce(sc.total_stages, 0) as total_stages,
    coalesce(sc.done_stages, 0) as done_stages,
    case when coalesce(sc.total_stages, 0) > 0
         then round(((coalesce(sc.done_stages, 0) + coalesce(sc.current_stage_count, 0))::numeric / sc.total_stages) * 100, 1)
         else 0 end as progress_percent,
    lo.registered_at,
    lo.expected_delivery_date,
    (lo.expected_delivery_date - current_date)::integer as days_to_delivery,
    case
      when lo.is_cancelled then 'cancelled'
      when lo.current_stage = 'closed' or coalesce(tpl_step.is_terminal, osd.is_terminal, false) then 'closed'
      when lo.expected_delivery_date < current_date then 'late'
      when lo.expected_delivery_date <= current_date + 3 then 'due_soon'
      else 'on_track'
    end as delivery_status,
    coalesce(ss.short_items, 0) as stock_short_items,
    coalesce(ss.unknown_items, 0) as stock_unknown_items,
    case
      when coalesce(ss.short_items, 0) > 0 then 'short'
      when coalesce(ss.unknown_items, 0) > 0 then 'unknown'
      else 'available'
    end as stock_status,
    coalesce(fs.proforma_count, 0) as proforma_count,
    coalesce(fs.invoice_count, 0) as invoice_count,
    coalesce(fs.invoiced_amount, 0) as invoiced_amount,
    coalesce(fs.paid_amount, 0) as paid_amount,
    coalesce(fs.balance_amount, 0) as balance_amount,
    case
      when coalesce(fs.invoice_count, 0) = 0 and coalesce(fs.proforma_count, 0) = 0 then 'none'
      when coalesce(fs.balance_amount, 0) <= 0 and coalesce(fs.invoice_count, 0) > 0 then 'paid'
      when coalesce(fs.paid_amount, 0) > 0 then 'partial'
      when coalesce(fs.invoice_count, 0) > 0 then 'invoiced'
      else 'proforma'
    end as financial_status,
    lo.created_at,
    lo.updated_at
  from limited_orders lo
  left join public.order_workflow_templates wt on wt.id = lo.workflow_template_id
  left join stage_counts sc on sc.order_id = lo.id
  left join stock_summary ss on ss.order_id = lo.id
  left join finance_summary fs on fs.order_id = lo.id
  left join public.order_stage_instances osi on osi.order_id = lo.id and osi.stage_key = lo.current_stage
  left join public.order_workflow_template_steps tpl_step on tpl_step.id = osi.template_step_id
  left join public.order_status_definitions osd on osd.sales_path = lo.sales_path and osd.stage_key = lo.current_stage
  order by lo.registered_at desc, lo.created_at desc;
end;
$$;

create or replace function public.fn_orders_sales_overview_2000(
  p_date_from date default null,
  p_date_to date default null,
  p_sales_path text default null,
  p_limit integer default 200
)
returns table (
  id uuid,
  order_code text,
  customer_id uuid,
  customer_name text,
  contact_phone text,
  customer_city text,
  preferred_contact_channel text,
  acquisition_source text,
  sales_path text,
  current_stage text,
  current_stage_name_fa text,
  workflow_template_id uuid,
  workflow_template_name text,
  total_stages bigint,
  done_stages bigint,
  progress_percent numeric,
  registered_at date,
  expected_delivery_date date,
  days_to_delivery integer,
  delivery_status text,
  stock_short_items bigint,
  stock_unknown_items bigint,
  stock_status text,
  proforma_count bigint,
  invoice_count bigint,
  invoiced_amount numeric,
  paid_amount numeric,
  balance_amount numeric,
  financial_status text,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.fn_has_full_orders_module_access() then
    raise exception 'Access denied';
  end if;

  return query
  with limited_orders as (
    select
      o.id,
      o.order_code,
      o.customer_id,
      o.sales_path,
      o.current_stage,
      o.workflow_template_id,
      o.registered_at,
      o.expected_delivery_date,
      o.is_cancelled,
      o.customer_phone_snapshot,
      o.customer_city_snapshot,
      o.contact_channel,
      o.created_at,
      o.updated_at,
      c.company_name,
      c.contact_phone,
      c.city,
      c.preferred_contact_channel,
      c.acquisition_source
    from public.orders o
    join public.customers c on c.id = o.customer_id
    where (p_date_from is null or o.registered_at >= p_date_from)
      and (p_date_to is null or o.registered_at <= p_date_to)
      and (p_sales_path is null or p_sales_path = '' or o.sales_path::text = p_sales_path)
    order by o.registered_at desc, o.created_at desc
    limit greatest(1, least(coalesce(p_limit, 2000), 2000))
  ), stage_counts as (
    select
      osi.order_id,
      count(*) as total_stages,
      count(*) filter (where osi.status = 'done') as done_stages,
      count(*) filter (where osi.status = 'current') as current_stage_count
    from public.order_stage_instances osi
    join limited_orders lo on lo.id = osi.order_id
    group by osi.order_id
  ), stock_summary as (
    select
      v.order_id,
      count(*) filter (where v.stock_status in ('short','reserved_by_others')) as short_items,
      count(*) filter (where v.stock_status in ('no_code','invalid_code')) as unknown_items
    from public.v_order_stock_status v
    join limited_orders lo on lo.id = v.order_id
    group by v.order_id
  ), finance_summary as (
    select
      d.related_order_id as order_id,
      coalesce(sum(d.total_amount) filter (where d.document_type in ('sales_invoice','debit_note') and d.status <> 'void'), 0) as invoiced_amount,
      coalesce(sum(d.paid_amount) filter (where d.document_type in ('sales_invoice','debit_note') and d.status <> 'void'), 0) as paid_amount,
      coalesce(sum(d.balance_amount) filter (where d.document_type in ('sales_invoice','debit_note') and d.status <> 'void'), 0) as balance_amount,
      count(*) filter (where d.document_type = 'sales_proforma' and d.status <> 'void') as proforma_count,
      count(*) filter (where d.document_type = 'sales_invoice' and d.status <> 'void') as invoice_count
    from public.finance_documents d
    join limited_orders lo on lo.id = d.related_order_id
    group by d.related_order_id
  )
  select
    lo.id,
    lo.order_code,
    lo.customer_id,
    lo.company_name as customer_name,
    coalesce(lo.customer_phone_snapshot, lo.contact_phone) as contact_phone,
    coalesce(lo.customer_city_snapshot, lo.city) as customer_city,
    coalesce(lo.contact_channel::text, lo.preferred_contact_channel::text) as preferred_contact_channel,
    lo.acquisition_source,
    lo.sales_path::text as sales_path,
    lo.current_stage,
    coalesce(osi.stage_name_fa, osd.stage_name_fa, lo.current_stage) as current_stage_name_fa,
    lo.workflow_template_id,
    wt.name_fa as workflow_template_name,
    coalesce(sc.total_stages, 0) as total_stages,
    coalesce(sc.done_stages, 0) as done_stages,
    case when coalesce(sc.total_stages, 0) > 0
         then round(((coalesce(sc.done_stages, 0) + coalesce(sc.current_stage_count, 0))::numeric / sc.total_stages) * 100, 1)
         else 0 end as progress_percent,
    lo.registered_at,
    lo.expected_delivery_date,
    (lo.expected_delivery_date - current_date)::integer as days_to_delivery,
    case
      when lo.is_cancelled then 'cancelled'
      when lo.current_stage = 'closed' or coalesce(tpl_step.is_terminal, osd.is_terminal, false) then 'closed'
      when lo.expected_delivery_date < current_date then 'late'
      when lo.expected_delivery_date <= current_date + 3 then 'due_soon'
      else 'on_track'
    end as delivery_status,
    coalesce(ss.short_items, 0) as stock_short_items,
    coalesce(ss.unknown_items, 0) as stock_unknown_items,
    case
      when coalesce(ss.short_items, 0) > 0 then 'short'
      when coalesce(ss.unknown_items, 0) > 0 then 'unknown'
      else 'available'
    end as stock_status,
    coalesce(fs.proforma_count, 0) as proforma_count,
    coalesce(fs.invoice_count, 0) as invoice_count,
    coalesce(fs.invoiced_amount, 0) as invoiced_amount,
    coalesce(fs.paid_amount, 0) as paid_amount,
    coalesce(fs.balance_amount, 0) as balance_amount,
    case
      when coalesce(fs.invoice_count, 0) = 0 and coalesce(fs.proforma_count, 0) = 0 then 'none'
      when coalesce(fs.balance_amount, 0) <= 0 and coalesce(fs.invoice_count, 0) > 0 then 'paid'
      when coalesce(fs.paid_amount, 0) > 0 then 'partial'
      when coalesce(fs.invoice_count, 0) > 0 then 'invoiced'
      else 'proforma'
    end as financial_status,
    lo.created_at,
    lo.updated_at
  from limited_orders lo
  left join public.order_workflow_templates wt on wt.id = lo.workflow_template_id
  left join stage_counts sc on sc.order_id = lo.id
  left join stock_summary ss on ss.order_id = lo.id
  left join finance_summary fs on fs.order_id = lo.id
  left join public.order_stage_instances osi on osi.order_id = lo.id and osi.stage_key = lo.current_stage
  left join public.order_workflow_template_steps tpl_step on tpl_step.id = osi.template_step_id
  left join public.order_status_definitions osd on osd.sales_path = lo.sales_path and osd.stage_key = lo.current_stage
  order by lo.registered_at desc, lo.created_at desc;
end;
$$;

notify pgrst, 'reload schema';


-- ========== 181_order_protect_final_proforma.sql ==========
-- Do not rewrite finalized proforma items; serialize against changes to existing linked documents.
create or replace function public.fn_update_order_stage_safe(
  p_order_id uuid,
  p_order jsonb,
  p_items jsonb,
  p_reason text,
  p_expected_revision integer default null
) returns jsonb
language plpgsql
security definer
set search_path=public
as $$
declare
  v_old public.orders%rowtype;
  v_reason text:=nullif(trim(coalesce(p_reason,'')),'');
  v_actor uuid:=auth.uid();
  v_old_items jsonb;
  v_dependencies jsonb;
  v_revision integer;
  v_removed_ids uuid[]:='{}'::uuid[];
  v_item jsonb;
  v_item_id uuid;
  v_existing public.order_items%rowtype;
  v_sent numeric;
  v_new_qty numeric;
  v_new_code text;
  v_new_unit text;
  v_new_count integer;
  v_existing_count integer;
  v_shipment_count integer;
  v_production_count integer;
  v_production_started boolean;
  v_production_id uuid;
  v_produced numeric;
  v_finance_confirmed boolean;
  v_can_repost_finance boolean;
  v_doc record;
  v_fin_items jsonb;
  v_doc_sync jsonb;
  v_finance_sync jsonb:='[]'::jsonb;
  v_warnings jsonb:='[]'::jsonb;
  v_reservations integer:=0;
  v_current_item_count integer;
  v_single_quantity numeric;
  v_has_quantity_change boolean:=false;
  v_customer_id uuid;
  v_sales_path text;
  v_expected_date date;
  v_title text;
begin
  if coalesce(auth.role(),'') <> 'service_role'
     and not public.has_role(array['admin','sales','sales_manager','accountant']) then
    raise exception 'دسترسی ویرایش سفارش را ندارید';
  end if;
  if v_reason is null then raise exception 'ثبت دلیل ویرایش سفارش الزامی است'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then
    raise exception 'سفارش باید حداقل یک قلم معتبر داشته باشد';
  end if;

  select * into v_old from public.orders where id=p_order_id for update;
  if not found then raise exception 'سفارش یافت نشد'; end if;
  if v_old.is_cancelled then raise exception 'سفارش لغوشده قابل ویرایش نیست'; end if;
  -- Use one stable lock order: order first, then existing linked documents.
  -- This protects checks and synchronization against concurrent document updates.
  perform 1 from public.finance_documents where related_order_id=p_order_id order by id for update;
  if exists (select 1 from public.finance_documents d
      where d.related_order_id=p_order_id and d.document_type::text='sales_proforma'
        and d.status::text not in ('draft','pending_approval','void','cancelled')) then
    raise exception 'پیش‌فاکتور قطعی قابل بازنویسی از مسیر ویرایش سفارش نیست؛ ابتدا از مسیر مالی بررسی شود';
  end if;

  if p_expected_revision is not null and p_expected_revision<>v_old.edit_revision then
    raise exception 'این سفارش هم‌زمان توسط کاربر دیگری تغییر کرده است؛ صفحه را به‌روزرسانی کنید';
  end if;

  select count(*),coalesce(jsonb_agg(to_jsonb(oi) order by oi.line_no),'[]'::jsonb)
  into v_existing_count,v_old_items
  from public.order_items oi where oi.order_id=p_order_id;

  if (select count(*) from jsonb_array_elements(p_items)) <>
     (select count(*) from (
       select distinct nullif(e->>'id','') as id_key,
         coalesce(nullif(e->>'id',''),'new-'||ordinality::text) as unique_key
       from jsonb_array_elements(p_items) with ordinality rows(e,ordinality)
     ) q) then
    raise exception 'یک ردیف سفارش بیش از یک بار ارسال شده است';
  end if;

  select coalesce(array_agg(oi.id),'{}'::uuid[]) into v_removed_ids
  from public.order_items oi
  where oi.order_id=p_order_id
    and not exists (
      select 1 from jsonb_array_elements(p_items) e
      where nullif(e->>'id','')::uuid=oi.id
    );

  select count(*) into v_new_count
  from jsonb_array_elements(p_items) e where nullif(e->>'id','') is null;

  select count(*) into v_shipment_count
  from public.warehouse_shipments s
  where s.related_order_id=p_order_id and s.status in ('sent','delivered') and s.cancelled_at is null;

  select count(*),
         bool_or(status::text not in ('draft','planned','cancelled') or coalesce(quantity_produced,0)>0),
         (array_agg(id order by created_at,id))[1],max(coalesce(quantity_produced,0))
  into v_production_count,v_production_started,v_production_id,v_produced
  from public.production_orders
  where source_order_id=p_order_id and status::text<>'cancelled';
  v_production_started:=coalesce(v_production_started,false);
  v_produced:=coalesce(v_produced,0);

  select exists(
    select 1 from public.finance_documents d
    where d.related_order_id=p_order_id and d.document_type::text='sales_invoice'
      and d.status::text in ('approved','sent','partially_paid','paid')
  ) into v_finance_confirmed;
  v_can_repost_finance:=coalesce(auth.role(),'')='service_role' or public.has_role(array['admin','accountant']);

  if p_order ? 'invoice_print_note' and nullif(trim(coalesce(p_order->>'invoice_print_note','')),'') is distinct from v_old.invoice_print_note
     and exists (select 1 from public.finance_documents d where d.related_order_id=p_order_id and d.document_type::text in ('sales_proforma','sales_invoice') and d.status::text not in ('void','cancelled','draft','pending_approval')) then
     raise exception 'تغییر جزئیات چاپ پس از تأیید سند مالی باید از مسیر مالی انجام شود';
  end if;

  v_customer_id:=case when p_order?'customer_id' then nullif(p_order->>'customer_id','')::uuid else v_old.customer_id end;
  v_sales_path:=case when p_order?'sales_path' then nullif(p_order->>'sales_path','') else v_old.sales_path::text end;
  if v_customer_id is distinct from v_old.customer_id then
    if v_customer_id is null or not exists(select 1 from public.customers where id=v_customer_id and coalesce(is_active,true)) then raise exception 'مشتری انتخاب‌شده معتبر یا فعال نیست'; end if;
    -- Serialize with changes to existing linked documents before evaluating their state.
    perform 1 from public.finance_documents where related_order_id=p_order_id order by id for update;
    if v_shipment_count>0 or v_production_count>0
       or exists(select 1 from public.rnd_projects where source_order_id=p_order_id)
       or exists(select 1 from public.finance_payments where related_order_id=p_order_id and status::text not in ('cancelled','void'))
       or exists(select 1 from public.finance_documents d where d.related_order_id=p_order_id and d.status::text not in ('void','cancelled')
          and (d.document_type::text <> 'sales_proforma' or d.status::text not in ('draft','pending_approval')
            or exists(select 1 from public.finance_payment_allocations a where a.document_id=d.id)
            or exists(select 1 from public.finance_journal_entries j where j.related_document_id=d.id)))
    then raise exception 'تغییر مشتری به دلیل اسناد قطعی یا وابستگی مالی، ارسال، تولید یا تحقیق مجاز نیست'; end if;
  end if;
  if v_sales_path is distinct from v_old.sales_path::text and (
    v_shipment_count>0 or v_production_count>0 or exists(select 1 from public.rnd_projects where source_order_id=p_order_id)
  ) then raise exception 'پس از ایجاد وابستگی اجرایی، مسیر سفارش قابل تغییر نیست'; end if;
  if v_sales_path not in ('trading','rnd','production','repair_install') then raise exception 'مسیر سفارش نامعتبر است'; end if;

  if v_production_started and (cardinality(v_removed_ids)>0 or v_new_count>0) then
    raise exception 'پس از شروع تولید، افزودن یا حذف ردیف سفارش مجاز نیست؛ فقط مقادیر با رعایت مقدار تولید/ارسال‌شده قابل اصلاح‌اند';
  end if;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    if nullif(trim(coalesce(v_item->>'item_name_fa','')),'') is null then raise exception 'شرح همه اقلام سفارش الزامی است'; end if;
    v_new_qty:=coalesce(nullif(v_item->>'quantity','')::numeric,0);
    if v_new_qty<=0 then raise exception 'مقدار همه اقلام باید بیشتر از صفر باشد'; end if;
    if coalesce(nullif(v_item->>'unit_price','')::numeric,0)<0 then raise exception 'قیمت قلم سفارش نمی‌تواند منفی باشد'; end if;
    if coalesce(nullif(v_item->>'discount_percent','')::numeric,0) not between 0 and 100 then raise exception 'درصد تخفیف نامعتبر است'; end if;

    v_item_id:=nullif(v_item->>'id','')::uuid;
    if v_item_id is not null then
      select * into v_existing from public.order_items where id=v_item_id and order_id=p_order_id for update;
      if not found then raise exception 'یکی از اقلام متعلق به این سفارش نیست یا حذف شده است'; end if;
      select coalesce(sum(sl.quantity),0) into v_sent
      from public.warehouse_shipment_lines sl
      join public.warehouse_shipments s on s.id=sl.shipment_id
      where sl.order_item_id=v_item_id and s.status in ('sent','delivered') and s.cancelled_at is null;
      if v_new_qty<v_sent then
        raise exception 'مقدار قلم «%» نمی‌تواند از مقدار ارسال‌شده (%) کمتر باشد',v_existing.item_name_fa,v_sent;
      end if;
      v_new_code:=nullif(trim(coalesce(v_item->>'warehouse_item_code','')),'');
      v_new_unit:=coalesce(nullif(trim(v_item->>'unit'),''),'عدد');
      if (v_sent>0 or v_production_started) and (
        v_new_code is distinct from v_existing.warehouse_item_code or v_new_unit is distinct from v_existing.unit
      ) then raise exception 'پس از تولید/ارسال، اتصال انبار و واحد قلم «%» قابل تغییر نیست',v_existing.item_name_fa; end if;
      if v_new_qty is distinct from v_existing.quantity then v_has_quantity_change:=true; end if;
    end if;
  end loop;

  if cardinality(v_removed_ids)>0 then
    for v_item_id in select unnest(v_removed_ids)
    loop
      select coalesce(sum(sl.quantity),0) into v_sent
      from public.warehouse_shipment_lines sl
      join public.warehouse_shipments s on s.id=sl.shipment_id
      where sl.order_item_id=v_item_id and s.status in ('sent','delivered') and s.cancelled_at is null;
      if v_sent>0 then raise exception 'قلم دارای ارسال فیزیکی را نمی‌توان از سفارش حذف کرد'; end if;
    end loop;
  end if;

  if v_production_started and v_has_quantity_change then
    if v_production_count<>1 or v_existing_count<>1 or jsonb_array_length(p_items)<>1 then
      raise exception 'این سفارش چندقلمی/چندبرنامه‌ای پس از شروع تولید است؛ تغییر مقدار نیازمند اصلاح برنامه تولید توسط مدیر تولید است';
    end if;
    v_new_qty:=coalesce(nullif((p_items->0)->>'quantity','')::numeric,0);
    if v_new_qty<v_produced then raise exception 'مقدار سفارش نمی‌تواند از مقدار تولیدشده (%) کمتر باشد',v_produced; end if;
  end if;

  if v_finance_confirmed and not v_can_repost_finance then
    raise exception 'سفارش دارای فاکتور تأییدشده است؛ ویرایش مرحله‌ای آن باید توسط مدیر یا حسابدار انجام شود تا سند مالی اتمیک بازثبت شود';
  end if;

  v_revision:=v_old.edit_revision+1;
  select jsonb_build_object(
    'shipment_count',v_shipment_count,'production_count',v_production_count,
    'production_started',v_production_started,'maximum_produced_quantity',v_produced,
    'has_confirmed_invoice',v_finance_confirmed,
    'finance_documents',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'doc_number',doc_number,'type',document_type,'status',status,'party_id',party_id,'print_note',print_note)),'[]'::jsonb) from public.finance_documents where related_order_id=p_order_id and status::text<>'void'),
    'reservations',(select count(*) from public.order_inventory_reservations where order_id=p_order_id and status='reserved')
  ) into v_dependencies;

  insert into public.order_revision_snapshots(
    order_id,revision_no,reason,order_snapshot,items_snapshot,dependency_snapshot,created_by
  ) values(p_order_id,v_revision,v_reason,to_jsonb(v_old),v_old_items,v_dependencies,v_actor);

  update public.orders
  set customer_id=v_customer_id,
      sales_path=v_sales_path::public.order_sales_path,
      registered_at=case when p_order?'registered_at' then coalesce(nullif(p_order->>'registered_at','')::date,registered_at) else registered_at end,
      expected_delivery_date=case when p_order?'expected_delivery_date' then nullif(p_order->>'expected_delivery_date','')::date else expected_delivery_date end,
      title_fa=case when p_order?'title_fa' then coalesce(nullif(trim(p_order->>'title_fa'),''),title_fa) else title_fa end,
      title_en=case when p_order?'title_en' then nullif(trim(p_order->>'title_en'),'') else title_en end,
      description_fa=case when p_order?'description_fa' then nullif(trim(p_order->>'description_fa'),'') else description_fa end,
      invoice_print_note=case when p_order?'invoice_print_note' then nullif(trim(coalesce(p_order->>'invoice_print_note','')),'') else invoice_print_note end,
      description_en=case when p_order?'description_en' then nullif(trim(p_order->>'description_en'),'') else description_en end,
      priority=case when p_order?'priority' then greatest(1,least(3,coalesce(nullif(p_order->>'priority','')::integer,priority))) else priority end,
      contact_channel=case when p_order?'contact_channel' then nullif(p_order->>'contact_channel','')::public.crm_contact_channel else contact_channel end,
      customer_phone_snapshot=case when p_order?'customer_phone_snapshot' then nullif(trim(p_order->>'customer_phone_snapshot'),'') else customer_phone_snapshot end,
      customer_city_snapshot=case when p_order?'customer_city_snapshot' then nullif(trim(p_order->>'customer_city_snapshot'),'') else customer_city_snapshot end,
      edit_revision=v_revision,last_edited_at=now(),last_edited_by=v_actor,last_edit_reason=v_reason,updated_at=now()
  where id=p_order_id;

  if v_customer_id is distinct from v_old.customer_id then
    update public.finance_documents set party_id=public.fn_finance_party_for_customer(v_customer_id),updated_at=now()
      where related_order_id=p_order_id and document_type::text='sales_proforma' and status::text in ('draft','pending_approval');
  end if;

  -- Move current line numbers out of the way so arbitrary reordering remains
  -- compatible with the unique(order_id,line_no) constraint.
  update public.order_items set line_no=line_no+100000 where order_id=p_order_id;

  for v_item in select value||jsonb_build_object('_line_no',ordinality) from jsonb_array_elements(p_items) with ordinality rows(value,ordinality)
  loop
    v_item_id:=nullif(v_item->>'id','')::uuid;
    if v_item_id is null then
      insert into public.order_items(
        order_id,line_no,item_name_fa,item_name_en,warehouse_item_code,quantity,unit,
        unit_price,discount_percent,discount_amount,notes
      ) values(
        p_order_id,(v_item->>'_line_no')::integer,trim(v_item->>'item_name_fa'),nullif(trim(v_item->>'item_name_en'),''),
        nullif(trim(v_item->>'warehouse_item_code'),''),nullif(v_item->>'quantity','')::numeric,
        coalesce(nullif(trim(v_item->>'unit'),''),'عدد'),coalesce(nullif(v_item->>'unit_price','')::numeric,0),
        greatest(0,least(100,coalesce(nullif(v_item->>'discount_percent','')::numeric,0))),
        greatest(0,coalesce(nullif(v_item->>'discount_amount','')::numeric,0)),nullif(trim(v_item->>'notes'),'')
      );
    else
      update public.order_items
      set line_no=(v_item->>'_line_no')::integer,item_name_fa=trim(v_item->>'item_name_fa'),
          item_name_en=nullif(trim(v_item->>'item_name_en'),''),warehouse_item_code=nullif(trim(v_item->>'warehouse_item_code'),''),
          quantity=nullif(v_item->>'quantity','')::numeric,unit=coalesce(nullif(trim(v_item->>'unit'),''),'عدد'),
          unit_price=coalesce(nullif(v_item->>'unit_price','')::numeric,0),
          discount_percent=greatest(0,least(100,coalesce(nullif(v_item->>'discount_percent','')::numeric,0))),
          discount_amount=greatest(0,coalesce(nullif(v_item->>'discount_amount','')::numeric,0)),
          notes=nullif(trim(v_item->>'notes'),'')
      where id=v_item_id and order_id=p_order_id;
    end if;
  end loop;

  -- Synchronize every active order-derived sales document from the edited order.
  for v_doc in
    select d.* from public.finance_documents d
    where d.related_order_id=p_order_id
      and d.document_type::text in ('sales_proforma','sales_invoice')
      and d.status::text not in ('void','cancelled')
    order by d.created_at,d.id
    for update
  loop
    select coalesce(jsonb_agg(jsonb_build_object(
      'item_type','goods','description_fa',oi.item_name_fa,'description_en',oi.item_name_en,
      'quantity',oi.quantity,'unit',oi.unit,'unit_price',oi.unit_price,
      'discount_amount',oi.discount_amount,'tax_rate',coalesce(oldfi.tax_rate,0),
      'warehouse_item_id',wi.id,'order_item_id',oi.id,
      'price_currency_snapshot',oldfi.price_currency_snapshot,
      'base_cost_price_snapshot',oldfi.base_cost_price_snapshot,
      'base_sale_price_snapshot',oldfi.base_sale_price_snapshot,
      'exchange_rate_rial_snapshot',oldfi.exchange_rate_rial_snapshot,
      'catalog_cost_rial_snapshot',oldfi.catalog_cost_rial_snapshot,
      'catalog_sale_rial_snapshot',oldfi.catalog_sale_rial_snapshot,
      'price_snapshot_at',oldfi.price_snapshot_at
    ) order by oi.line_no),'[]'::jsonb)
    into v_fin_items
    from public.order_items oi
    left join public.warehouse_items wi on wi.item_code=oi.warehouse_item_code
    left join lateral(
      select fi.* from public.finance_document_items fi
      where fi.document_id=v_doc.id and fi.order_item_id=oi.id
      order by fi.line_no limit 1
    ) oldfi on true
    where oi.order_id=p_order_id and not (oi.id=any(v_removed_ids));

    if v_doc.document_type::text='sales_invoice' and v_doc.status::text in ('approved','sent','partially_paid','paid') then
      v_doc_sync:=public.fn_update_confirmed_finance_document(
        v_doc.id,
        jsonb_build_object('party_id',v_doc.party_id,'related_order_id',p_order_id,'issue_date',v_doc.issue_date,
          'due_date',v_doc.due_date,'is_official',v_doc.is_official,'description',v_doc.description,
          'print_note',v_doc.print_note,'discount_amount',v_doc.discount_amount),
        v_fin_items,'ویرایش مرحله‌ای سفارش '||v_old.order_code||': '||v_reason
      );
    else
      -- Proformas and unposted invoices have no immutable journal/physical effect.
      if p_order ? 'invoice_print_note' then update public.finance_documents set print_note=nullif(trim(coalesce(p_order->>'invoice_print_note','')),'') where id=v_doc.id; end if;
      delete from public.finance_document_items where document_id=v_doc.id;
      insert into public.finance_document_items(
        document_id,line_no,item_type,description_fa,description_en,quantity,unit,unit_price,
        discount_amount,tax_rate,warehouse_item_id,order_item_id,
        price_currency_snapshot,base_cost_price_snapshot,base_sale_price_snapshot,
        exchange_rate_rial_snapshot,catalog_cost_rial_snapshot,catalog_sale_rial_snapshot,price_snapshot_at
      )
      select v_doc.id,ordinality,'goods',trim(e->>'description_fa'),nullif(e->>'description_en',''),
        (e->>'quantity')::numeric,coalesce(nullif(e->>'unit',''),'عدد'),coalesce(nullif(e->>'unit_price','')::numeric,0),
        coalesce(nullif(e->>'discount_amount','')::numeric,0),coalesce(nullif(e->>'tax_rate','')::numeric,0),
        nullif(e->>'warehouse_item_id','')::uuid,nullif(e->>'order_item_id','')::uuid,
        nullif(e->>'price_currency_snapshot',''),nullif(e->>'base_cost_price_snapshot','')::numeric,
        nullif(e->>'base_sale_price_snapshot','')::numeric,nullif(e->>'exchange_rate_rial_snapshot','')::numeric,
        nullif(e->>'catalog_cost_rial_snapshot','')::numeric,nullif(e->>'catalog_sale_rial_snapshot','')::numeric,
        nullif(e->>'price_snapshot_at','')::timestamptz
      from jsonb_array_elements(v_fin_items) with ordinality rows(e,ordinality);
      perform public.fn_finance_recalculate_document_totals(v_doc.id);
      perform public.fn_log_finance_document_event(v_doc.id,'note',
        'اقلام سند با نسخه '||v_revision::text||' سفارش همگام شد: '||v_reason,
        v_doc.status,v_doc.status,jsonb_build_object('order_revision',v_revision));
      v_doc_sync:=jsonb_build_object('id',v_doc.id,'mode','draft_or_proforma_sync');
    end if;
    v_finance_sync:=v_finance_sync||jsonb_build_array(v_doc_sync);
  end loop;

  -- Preserve reservation history before removing an unexecuted line.
  if cardinality(v_removed_ids)>0 then
    update public.order_inventory_reservations
    set status='released',released_at=coalesce(released_at,now()),
        notes=concat_ws(E'\n',notes,'آزادسازی به دلیل حذف امن قلم در نسخه '||v_revision::text),
        order_item_id=null
    where order_item_id=any(v_removed_ids);
    delete from public.order_items where order_id=p_order_id and id=any(v_removed_ids);
  end if;

  select count(*),max(quantity) into v_current_item_count,v_single_quantity
  from public.order_items where order_id=p_order_id;
  v_expected_date:=case when p_order?'expected_delivery_date' then nullif(p_order->>'expected_delivery_date','')::date else v_old.expected_delivery_date end;
  v_title:=case when p_order?'title_fa' then coalesce(nullif(trim(p_order->>'title_fa'),''),v_old.title_fa) else v_old.title_fa end;

  if v_production_count=1 and v_current_item_count=1 then
    if v_single_quantity<v_produced then raise exception 'مقدار جدید از مقدار تولیدشده کمتر است'; end if;
    update public.production_orders
    set quantity_planned=v_single_quantity,planned_end=coalesce(v_expected_date,planned_end),
        notes=concat_ws(E'\n',notes,'همگام‌سازی با نسخه '||v_revision::text||' سفارش: '||v_reason),updated_at=now()
    where id=v_production_id and status::text<>'cancelled';
  elsif v_production_count>0 and (v_has_quantity_change or cardinality(v_removed_ids)>0 or v_new_count>0) then
    v_warnings:=v_warnings||jsonb_build_array('برنامه تولید چندقلمی به‌صورت مخرب تغییر نکرد؛ برای بازبینی به تولید اعلان شد.');
    perform public.fn_log_order_event(p_order_id,'production','بازبینی برنامه تولید پس از ویرایش سفارش',v_reason);
  end if;

  update public.rnd_projects
  set title_fa=v_title,planned_end=coalesce(v_expected_date,planned_end),
      technical_notes=concat_ws(E'\n',technical_notes,'همگام‌سازی نسخه '||v_revision::text||' سفارش: '||v_reason),updated_at=now()
  where source_order_id=p_order_id and status::text not in ('rejected','archived','sent_to_production');

  if v_finance_confirmed or exists(select 1 from public.order_inventory_reservations where order_id=p_order_id and status='reserved') then
    v_reservations:=public.fn_sync_order_inventory_reservations(p_order_id,false);
  end if;

  perform public.fn_log_order_event(
    p_order_id,'note','نسخه '||v_revision::text||' سفارش ثبت شد',
    v_reason||' — اسناد فیزیکی قبلی بدون بازنویسی حفظ شدند.'
  );

  update public.order_revision_snapshots
  set sync_result=jsonb_build_object(
    'finance_documents',v_finance_sync,'reservations_synced',v_reservations,
    'production_count',v_production_count,'warnings',v_warnings
  )
  where order_id=p_order_id and revision_no=v_revision;

  return jsonb_build_object(
    'order_id',p_order_id,'revision_no',v_revision,'finance_documents',v_finance_sync,
    'reservations_synced',v_reservations,'warnings',v_warnings
  );
end;
$$;

notify pgrst, 'reload schema';


-- ========== 183_order_confirmed_invoice_role_guard.sql ==========
-- Keep sales wrapper elevation from bypassing the confirmed-document role guard.
create or replace function public.fn_orders_full_update_stage_safe(
  p_order_id uuid,
  p_order jsonb,
  p_items jsonb,
  p_reason text,
  p_expected_revision integer default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_original_role text := coalesce(current_setting('request.jwt.claim.role', true), '');
  v_result jsonb;
begin
  if not public.fn_has_full_orders_module_access() then
    raise exception 'دسترسی کامل ویرایش سفارش را ندارید';
  end if;
  -- Lock before deciding on finalized finance documents; preserve the caller's
  -- real authorization before the legacy wrapper elevates its internal calls.
  perform 1 from public.orders where id=p_order_id for update;
  if not found then raise exception 'سفارش یافت نشد'; end if;
  perform 1 from public.finance_documents where related_order_id=p_order_id order by id for update;
  if v_original_role <> 'service_role' and not public.has_role(array['admin','accountant'])
     and exists (select 1 from public.finance_documents d where d.related_order_id=p_order_id
       and d.document_type::text='sales_invoice' and d.status::text in ('approved','sent','partially_paid','paid')) then
    raise exception 'سفارش دارای فاکتور تأییدشده است؛ ویرایش باید توسط مدیر یا حسابدار انجام شود';
  end if;
  perform set_config('request.jwt.claim.role', 'service_role', true);
  v_result := public.fn_update_order_stage_safe(
    p_order_id, p_order, p_items, p_reason, p_expected_revision
  );
  perform public.fn_log_order_module_audit(
    'order.stage_safe_updated', p_order_id,
    (select customer_id from public.orders where id = p_order_id),
    jsonb_build_object('reason', p_reason, 'revision_no', v_result->'revision_no')
  );
  perform set_config('request.jwt.claim.role', v_original_role, true);
  return v_result;
exception when others then
  perform set_config('request.jwt.claim.role', v_original_role, true);
  raise;
end;
$$;
notify pgrst, 'reload schema';


-- ========== 184_order_customer_proforma_count.sql ==========
-- Customer change is permitted only with at most one editable proforma.
create or replace function public.fn_update_order_stage_safe(
  p_order_id uuid,
  p_order jsonb,
  p_items jsonb,
  p_reason text,
  p_expected_revision integer default null
) returns jsonb
language plpgsql
security definer
set search_path=public
as $$
declare
  v_old public.orders%rowtype;
  v_reason text:=nullif(trim(coalesce(p_reason,'')),'');
  v_actor uuid:=auth.uid();
  v_old_items jsonb;
  v_dependencies jsonb;
  v_revision integer;
  v_removed_ids uuid[]:='{}'::uuid[];
  v_item jsonb;
  v_item_id uuid;
  v_existing public.order_items%rowtype;
  v_sent numeric;
  v_new_qty numeric;
  v_new_code text;
  v_new_unit text;
  v_new_count integer;
  v_existing_count integer;
  v_shipment_count integer;
  v_production_count integer;
  v_production_started boolean;
  v_production_id uuid;
  v_produced numeric;
  v_finance_confirmed boolean;
  v_can_repost_finance boolean;
  v_doc record;
  v_fin_items jsonb;
  v_doc_sync jsonb;
  v_finance_sync jsonb:='[]'::jsonb;
  v_warnings jsonb:='[]'::jsonb;
  v_reservations integer:=0;
  v_current_item_count integer;
  v_single_quantity numeric;
  v_has_quantity_change boolean:=false;
  v_customer_id uuid;
  v_sales_path text;
  v_expected_date date;
  v_title text;
begin
  if coalesce(auth.role(),'') <> 'service_role'
     and not public.has_role(array['admin','sales','sales_manager','accountant']) then
    raise exception 'دسترسی ویرایش سفارش را ندارید';
  end if;
  if v_reason is null then raise exception 'ثبت دلیل ویرایش سفارش الزامی است'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then
    raise exception 'سفارش باید حداقل یک قلم معتبر داشته باشد';
  end if;

  select * into v_old from public.orders where id=p_order_id for update;
  if not found then raise exception 'سفارش یافت نشد'; end if;
  if v_old.is_cancelled then raise exception 'سفارش لغوشده قابل ویرایش نیست'; end if;
  -- Use one stable lock order: order first, then existing linked documents.
  -- This protects checks and synchronization against concurrent document updates.
  perform 1 from public.finance_documents where related_order_id=p_order_id order by id for update;
  if exists (select 1 from public.finance_documents d
      where d.related_order_id=p_order_id and d.document_type::text='sales_proforma'
        and d.status::text not in ('draft','pending_approval','void','cancelled')) then
    raise exception 'پیش‌فاکتور قطعی قابل بازنویسی از مسیر ویرایش سفارش نیست؛ ابتدا از مسیر مالی بررسی شود';
  end if;

  if p_expected_revision is not null and p_expected_revision<>v_old.edit_revision then
    raise exception 'این سفارش هم‌زمان توسط کاربر دیگری تغییر کرده است؛ صفحه را به‌روزرسانی کنید';
  end if;

  select count(*),coalesce(jsonb_agg(to_jsonb(oi) order by oi.line_no),'[]'::jsonb)
  into v_existing_count,v_old_items
  from public.order_items oi where oi.order_id=p_order_id;

  if (select count(*) from jsonb_array_elements(p_items)) <>
     (select count(*) from (
       select distinct nullif(e->>'id','') as id_key,
         coalesce(nullif(e->>'id',''),'new-'||ordinality::text) as unique_key
       from jsonb_array_elements(p_items) with ordinality rows(e,ordinality)
     ) q) then
    raise exception 'یک ردیف سفارش بیش از یک بار ارسال شده است';
  end if;

  select coalesce(array_agg(oi.id),'{}'::uuid[]) into v_removed_ids
  from public.order_items oi
  where oi.order_id=p_order_id
    and not exists (
      select 1 from jsonb_array_elements(p_items) e
      where nullif(e->>'id','')::uuid=oi.id
    );

  select count(*) into v_new_count
  from jsonb_array_elements(p_items) e where nullif(e->>'id','') is null;

  select count(*) into v_shipment_count
  from public.warehouse_shipments s
  where s.related_order_id=p_order_id and s.status in ('sent','delivered') and s.cancelled_at is null;

  select count(*),
         bool_or(status::text not in ('draft','planned','cancelled') or coalesce(quantity_produced,0)>0),
         (array_agg(id order by created_at,id))[1],max(coalesce(quantity_produced,0))
  into v_production_count,v_production_started,v_production_id,v_produced
  from public.production_orders
  where source_order_id=p_order_id and status::text<>'cancelled';
  v_production_started:=coalesce(v_production_started,false);
  v_produced:=coalesce(v_produced,0);

  select exists(
    select 1 from public.finance_documents d
    where d.related_order_id=p_order_id and d.document_type::text='sales_invoice'
      and d.status::text in ('approved','sent','partially_paid','paid')
  ) into v_finance_confirmed;
  v_can_repost_finance:=coalesce(auth.role(),'')='service_role' or public.has_role(array['admin','accountant']);

  if p_order ? 'invoice_print_note' and nullif(trim(coalesce(p_order->>'invoice_print_note','')),'') is distinct from v_old.invoice_print_note
     and exists (select 1 from public.finance_documents d where d.related_order_id=p_order_id and d.document_type::text in ('sales_proforma','sales_invoice') and d.status::text not in ('void','cancelled','draft','pending_approval')) then
     raise exception 'تغییر جزئیات چاپ پس از تأیید سند مالی باید از مسیر مالی انجام شود';
  end if;

  v_customer_id:=case when p_order?'customer_id' then nullif(p_order->>'customer_id','')::uuid else v_old.customer_id end;
  v_sales_path:=case when p_order?'sales_path' then nullif(p_order->>'sales_path','') else v_old.sales_path::text end;
  if v_customer_id is distinct from v_old.customer_id then
    if (select count(*) from public.finance_documents d where d.related_order_id=p_order_id
        and d.document_type::text='sales_proforma' and d.status::text not in ('void','cancelled')) > 1 then
      raise exception 'تغییر مشتری با بیش از یک پیش‌فاکتور فعال مجاز نیست؛ ابتدا اسناد در مالی بررسی شوند';
    end if;
    if v_customer_id is null or not exists(select 1 from public.customers where id=v_customer_id and coalesce(is_active,true)) then raise exception 'مشتری انتخاب‌شده معتبر یا فعال نیست'; end if;
    -- Serialize with changes to existing linked documents before evaluating their state.
    perform 1 from public.finance_documents where related_order_id=p_order_id order by id for update;
    if v_shipment_count>0 or v_production_count>0
       or exists(select 1 from public.rnd_projects where source_order_id=p_order_id)
       or exists(select 1 from public.finance_payments where related_order_id=p_order_id and status::text not in ('cancelled','void'))
       or exists(select 1 from public.finance_documents d where d.related_order_id=p_order_id and d.status::text not in ('void','cancelled')
          and (d.document_type::text <> 'sales_proforma' or d.status::text not in ('draft','pending_approval')
            or exists(select 1 from public.finance_payment_allocations a where a.document_id=d.id)
            or exists(select 1 from public.finance_journal_entries j where j.related_document_id=d.id)))
    then raise exception 'تغییر مشتری به دلیل اسناد قطعی یا وابستگی مالی، ارسال، تولید یا تحقیق مجاز نیست'; end if;
  end if;
  if v_sales_path is distinct from v_old.sales_path::text and (
    v_shipment_count>0 or v_production_count>0 or exists(select 1 from public.rnd_projects where source_order_id=p_order_id)
  ) then raise exception 'پس از ایجاد وابستگی اجرایی، مسیر سفارش قابل تغییر نیست'; end if;
  if v_sales_path not in ('trading','rnd','production','repair_install') then raise exception 'مسیر سفارش نامعتبر است'; end if;

  if v_production_started and (cardinality(v_removed_ids)>0 or v_new_count>0) then
    raise exception 'پس از شروع تولید، افزودن یا حذف ردیف سفارش مجاز نیست؛ فقط مقادیر با رعایت مقدار تولید/ارسال‌شده قابل اصلاح‌اند';
  end if;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    if nullif(trim(coalesce(v_item->>'item_name_fa','')),'') is null then raise exception 'شرح همه اقلام سفارش الزامی است'; end if;
    v_new_qty:=coalesce(nullif(v_item->>'quantity','')::numeric,0);
    if v_new_qty<=0 then raise exception 'مقدار همه اقلام باید بیشتر از صفر باشد'; end if;
    if coalesce(nullif(v_item->>'unit_price','')::numeric,0)<0 then raise exception 'قیمت قلم سفارش نمی‌تواند منفی باشد'; end if;
    if coalesce(nullif(v_item->>'discount_percent','')::numeric,0) not between 0 and 100 then raise exception 'درصد تخفیف نامعتبر است'; end if;

    v_item_id:=nullif(v_item->>'id','')::uuid;
    if v_item_id is not null then
      select * into v_existing from public.order_items where id=v_item_id and order_id=p_order_id for update;
      if not found then raise exception 'یکی از اقلام متعلق به این سفارش نیست یا حذف شده است'; end if;
      select coalesce(sum(sl.quantity),0) into v_sent
      from public.warehouse_shipment_lines sl
      join public.warehouse_shipments s on s.id=sl.shipment_id
      where sl.order_item_id=v_item_id and s.status in ('sent','delivered') and s.cancelled_at is null;
      if v_new_qty<v_sent then
        raise exception 'مقدار قلم «%» نمی‌تواند از مقدار ارسال‌شده (%) کمتر باشد',v_existing.item_name_fa,v_sent;
      end if;
      v_new_code:=nullif(trim(coalesce(v_item->>'warehouse_item_code','')),'');
      v_new_unit:=coalesce(nullif(trim(v_item->>'unit'),''),'عدد');
      if (v_sent>0 or v_production_started) and (
        v_new_code is distinct from v_existing.warehouse_item_code or v_new_unit is distinct from v_existing.unit
      ) then raise exception 'پس از تولید/ارسال، اتصال انبار و واحد قلم «%» قابل تغییر نیست',v_existing.item_name_fa; end if;
      if v_new_qty is distinct from v_existing.quantity then v_has_quantity_change:=true; end if;
    end if;
  end loop;

  if cardinality(v_removed_ids)>0 then
    for v_item_id in select unnest(v_removed_ids)
    loop
      select coalesce(sum(sl.quantity),0) into v_sent
      from public.warehouse_shipment_lines sl
      join public.warehouse_shipments s on s.id=sl.shipment_id
      where sl.order_item_id=v_item_id and s.status in ('sent','delivered') and s.cancelled_at is null;
      if v_sent>0 then raise exception 'قلم دارای ارسال فیزیکی را نمی‌توان از سفارش حذف کرد'; end if;
    end loop;
  end if;

  if v_production_started and v_has_quantity_change then
    if v_production_count<>1 or v_existing_count<>1 or jsonb_array_length(p_items)<>1 then
      raise exception 'این سفارش چندقلمی/چندبرنامه‌ای پس از شروع تولید است؛ تغییر مقدار نیازمند اصلاح برنامه تولید توسط مدیر تولید است';
    end if;
    v_new_qty:=coalesce(nullif((p_items->0)->>'quantity','')::numeric,0);
    if v_new_qty<v_produced then raise exception 'مقدار سفارش نمی‌تواند از مقدار تولیدشده (%) کمتر باشد',v_produced; end if;
  end if;

  if v_finance_confirmed and not v_can_repost_finance then
    raise exception 'سفارش دارای فاکتور تأییدشده است؛ ویرایش مرحله‌ای آن باید توسط مدیر یا حسابدار انجام شود تا سند مالی اتمیک بازثبت شود';
  end if;

  v_revision:=v_old.edit_revision+1;
  select jsonb_build_object(
    'shipment_count',v_shipment_count,'production_count',v_production_count,
    'production_started',v_production_started,'maximum_produced_quantity',v_produced,
    'has_confirmed_invoice',v_finance_confirmed,
    'finance_documents',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'doc_number',doc_number,'type',document_type,'status',status,'party_id',party_id,'print_note',print_note)),'[]'::jsonb) from public.finance_documents where related_order_id=p_order_id and status::text<>'void'),
    'reservations',(select count(*) from public.order_inventory_reservations where order_id=p_order_id and status='reserved')
  ) into v_dependencies;

  insert into public.order_revision_snapshots(
    order_id,revision_no,reason,order_snapshot,items_snapshot,dependency_snapshot,created_by
  ) values(p_order_id,v_revision,v_reason,to_jsonb(v_old),v_old_items,v_dependencies,v_actor);

  update public.orders
  set customer_id=v_customer_id,
      sales_path=v_sales_path::public.order_sales_path,
      registered_at=case when p_order?'registered_at' then coalesce(nullif(p_order->>'registered_at','')::date,registered_at) else registered_at end,
      expected_delivery_date=case when p_order?'expected_delivery_date' then nullif(p_order->>'expected_delivery_date','')::date else expected_delivery_date end,
      title_fa=case when p_order?'title_fa' then coalesce(nullif(trim(p_order->>'title_fa'),''),title_fa) else title_fa end,
      title_en=case when p_order?'title_en' then nullif(trim(p_order->>'title_en'),'') else title_en end,
      description_fa=case when p_order?'description_fa' then nullif(trim(p_order->>'description_fa'),'') else description_fa end,
      invoice_print_note=case when p_order?'invoice_print_note' then nullif(trim(coalesce(p_order->>'invoice_print_note','')),'') else invoice_print_note end,
      description_en=case when p_order?'description_en' then nullif(trim(p_order->>'description_en'),'') else description_en end,
      priority=case when p_order?'priority' then greatest(1,least(3,coalesce(nullif(p_order->>'priority','')::integer,priority))) else priority end,
      contact_channel=case when p_order?'contact_channel' then nullif(p_order->>'contact_channel','')::public.crm_contact_channel else contact_channel end,
      customer_phone_snapshot=case when p_order?'customer_phone_snapshot' then nullif(trim(p_order->>'customer_phone_snapshot'),'') else customer_phone_snapshot end,
      customer_city_snapshot=case when p_order?'customer_city_snapshot' then nullif(trim(p_order->>'customer_city_snapshot'),'') else customer_city_snapshot end,
      edit_revision=v_revision,last_edited_at=now(),last_edited_by=v_actor,last_edit_reason=v_reason,updated_at=now()
  where id=p_order_id;

  if v_customer_id is distinct from v_old.customer_id then
    update public.finance_documents set party_id=public.fn_finance_party_for_customer(v_customer_id),updated_at=now()
      where related_order_id=p_order_id and document_type::text='sales_proforma' and status::text in ('draft','pending_approval');
  end if;

  -- Move current line numbers out of the way so arbitrary reordering remains
  -- compatible with the unique(order_id,line_no) constraint.
  update public.order_items set line_no=line_no+100000 where order_id=p_order_id;

  for v_item in select value||jsonb_build_object('_line_no',ordinality) from jsonb_array_elements(p_items) with ordinality rows(value,ordinality)
  loop
    v_item_id:=nullif(v_item->>'id','')::uuid;
    if v_item_id is null then
      insert into public.order_items(
        order_id,line_no,item_name_fa,item_name_en,warehouse_item_code,quantity,unit,
        unit_price,discount_percent,discount_amount,notes
      ) values(
        p_order_id,(v_item->>'_line_no')::integer,trim(v_item->>'item_name_fa'),nullif(trim(v_item->>'item_name_en'),''),
        nullif(trim(v_item->>'warehouse_item_code'),''),nullif(v_item->>'quantity','')::numeric,
        coalesce(nullif(trim(v_item->>'unit'),''),'عدد'),coalesce(nullif(v_item->>'unit_price','')::numeric,0),
        greatest(0,least(100,coalesce(nullif(v_item->>'discount_percent','')::numeric,0))),
        greatest(0,coalesce(nullif(v_item->>'discount_amount','')::numeric,0)),nullif(trim(v_item->>'notes'),'')
      );
    else
      update public.order_items
      set line_no=(v_item->>'_line_no')::integer,item_name_fa=trim(v_item->>'item_name_fa'),
          item_name_en=nullif(trim(v_item->>'item_name_en'),''),warehouse_item_code=nullif(trim(v_item->>'warehouse_item_code'),''),
          quantity=nullif(v_item->>'quantity','')::numeric,unit=coalesce(nullif(trim(v_item->>'unit'),''),'عدد'),
          unit_price=coalesce(nullif(v_item->>'unit_price','')::numeric,0),
          discount_percent=greatest(0,least(100,coalesce(nullif(v_item->>'discount_percent','')::numeric,0))),
          discount_amount=greatest(0,coalesce(nullif(v_item->>'discount_amount','')::numeric,0)),
          notes=nullif(trim(v_item->>'notes'),'')
      where id=v_item_id and order_id=p_order_id;
    end if;
  end loop;

  -- Synchronize every active order-derived sales document from the edited order.
  for v_doc in
    select d.* from public.finance_documents d
    where d.related_order_id=p_order_id
      and d.document_type::text in ('sales_proforma','sales_invoice')
      and d.status::text not in ('void','cancelled')
    order by d.created_at,d.id
    for update
  loop
    select coalesce(jsonb_agg(jsonb_build_object(
      'item_type','goods','description_fa',oi.item_name_fa,'description_en',oi.item_name_en,
      'quantity',oi.quantity,'unit',oi.unit,'unit_price',oi.unit_price,
      'discount_amount',oi.discount_amount,'tax_rate',coalesce(oldfi.tax_rate,0),
      'warehouse_item_id',wi.id,'order_item_id',oi.id,
      'price_currency_snapshot',oldfi.price_currency_snapshot,
      'base_cost_price_snapshot',oldfi.base_cost_price_snapshot,
      'base_sale_price_snapshot',oldfi.base_sale_price_snapshot,
      'exchange_rate_rial_snapshot',oldfi.exchange_rate_rial_snapshot,
      'catalog_cost_rial_snapshot',oldfi.catalog_cost_rial_snapshot,
      'catalog_sale_rial_snapshot',oldfi.catalog_sale_rial_snapshot,
      'price_snapshot_at',oldfi.price_snapshot_at
    ) order by oi.line_no),'[]'::jsonb)
    into v_fin_items
    from public.order_items oi
    left join public.warehouse_items wi on wi.item_code=oi.warehouse_item_code
    left join lateral(
      select fi.* from public.finance_document_items fi
      where fi.document_id=v_doc.id and fi.order_item_id=oi.id
      order by fi.line_no limit 1
    ) oldfi on true
    where oi.order_id=p_order_id and not (oi.id=any(v_removed_ids));

    if v_doc.document_type::text='sales_invoice' and v_doc.status::text in ('approved','sent','partially_paid','paid') then
      v_doc_sync:=public.fn_update_confirmed_finance_document(
        v_doc.id,
        jsonb_build_object('party_id',v_doc.party_id,'related_order_id',p_order_id,'issue_date',v_doc.issue_date,
          'due_date',v_doc.due_date,'is_official',v_doc.is_official,'description',v_doc.description,
          'print_note',v_doc.print_note,'discount_amount',v_doc.discount_amount),
        v_fin_items,'ویرایش مرحله‌ای سفارش '||v_old.order_code||': '||v_reason
      );
    else
      -- Proformas and unposted invoices have no immutable journal/physical effect.
      if p_order ? 'invoice_print_note' then update public.finance_documents set print_note=nullif(trim(coalesce(p_order->>'invoice_print_note','')),'') where id=v_doc.id; end if;
      delete from public.finance_document_items where document_id=v_doc.id;
      insert into public.finance_document_items(
        document_id,line_no,item_type,description_fa,description_en,quantity,unit,unit_price,
        discount_amount,tax_rate,warehouse_item_id,order_item_id,
        price_currency_snapshot,base_cost_price_snapshot,base_sale_price_snapshot,
        exchange_rate_rial_snapshot,catalog_cost_rial_snapshot,catalog_sale_rial_snapshot,price_snapshot_at
      )
      select v_doc.id,ordinality,'goods',trim(e->>'description_fa'),nullif(e->>'description_en',''),
        (e->>'quantity')::numeric,coalesce(nullif(e->>'unit',''),'عدد'),coalesce(nullif(e->>'unit_price','')::numeric,0),
        coalesce(nullif(e->>'discount_amount','')::numeric,0),coalesce(nullif(e->>'tax_rate','')::numeric,0),
        nullif(e->>'warehouse_item_id','')::uuid,nullif(e->>'order_item_id','')::uuid,
        nullif(e->>'price_currency_snapshot',''),nullif(e->>'base_cost_price_snapshot','')::numeric,
        nullif(e->>'base_sale_price_snapshot','')::numeric,nullif(e->>'exchange_rate_rial_snapshot','')::numeric,
        nullif(e->>'catalog_cost_rial_snapshot','')::numeric,nullif(e->>'catalog_sale_rial_snapshot','')::numeric,
        nullif(e->>'price_snapshot_at','')::timestamptz
      from jsonb_array_elements(v_fin_items) with ordinality rows(e,ordinality);
      perform public.fn_finance_recalculate_document_totals(v_doc.id);
      perform public.fn_log_finance_document_event(v_doc.id,'note',
        'اقلام سند با نسخه '||v_revision::text||' سفارش همگام شد: '||v_reason,
        v_doc.status,v_doc.status,jsonb_build_object('order_revision',v_revision));
      v_doc_sync:=jsonb_build_object('id',v_doc.id,'mode','draft_or_proforma_sync');
    end if;
    v_finance_sync:=v_finance_sync||jsonb_build_array(v_doc_sync);
  end loop;

  -- Preserve reservation history before removing an unexecuted line.
  if cardinality(v_removed_ids)>0 then
    update public.order_inventory_reservations
    set status='released',released_at=coalesce(released_at,now()),
        notes=concat_ws(E'\n',notes,'آزادسازی به دلیل حذف امن قلم در نسخه '||v_revision::text),
        order_item_id=null
    where order_item_id=any(v_removed_ids);
    delete from public.order_items where order_id=p_order_id and id=any(v_removed_ids);
  end if;

  select count(*),max(quantity) into v_current_item_count,v_single_quantity
  from public.order_items where order_id=p_order_id;
  v_expected_date:=case when p_order?'expected_delivery_date' then nullif(p_order->>'expected_delivery_date','')::date else v_old.expected_delivery_date end;
  v_title:=case when p_order?'title_fa' then coalesce(nullif(trim(p_order->>'title_fa'),''),v_old.title_fa) else v_old.title_fa end;

  if v_production_count=1 and v_current_item_count=1 then
    if v_single_quantity<v_produced then raise exception 'مقدار جدید از مقدار تولیدشده کمتر است'; end if;
    update public.production_orders
    set quantity_planned=v_single_quantity,planned_end=coalesce(v_expected_date,planned_end),
        notes=concat_ws(E'\n',notes,'همگام‌سازی با نسخه '||v_revision::text||' سفارش: '||v_reason),updated_at=now()
    where id=v_production_id and status::text<>'cancelled';
  elsif v_production_count>0 and (v_has_quantity_change or cardinality(v_removed_ids)>0 or v_new_count>0) then
    v_warnings:=v_warnings||jsonb_build_array('برنامه تولید چندقلمی به‌صورت مخرب تغییر نکرد؛ برای بازبینی به تولید اعلان شد.');
    perform public.fn_log_order_event(p_order_id,'production','بازبینی برنامه تولید پس از ویرایش سفارش',v_reason);
  end if;

  update public.rnd_projects
  set title_fa=v_title,planned_end=coalesce(v_expected_date,planned_end),
      technical_notes=concat_ws(E'\n',technical_notes,'همگام‌سازی نسخه '||v_revision::text||' سفارش: '||v_reason),updated_at=now()
  where source_order_id=p_order_id and status::text not in ('rejected','archived','sent_to_production');

  if v_finance_confirmed or exists(select 1 from public.order_inventory_reservations where order_id=p_order_id and status='reserved') then
    v_reservations:=public.fn_sync_order_inventory_reservations(p_order_id,false);
  end if;

  perform public.fn_log_order_event(
    p_order_id,'note','نسخه '||v_revision::text||' سفارش ثبت شد',
    v_reason||' — اسناد فیزیکی قبلی بدون بازنویسی حفظ شدند.'
  );

  update public.order_revision_snapshots
  set sync_result=jsonb_build_object(
    'finance_documents',v_finance_sync,'reservations_synced',v_reservations,
    'production_count',v_production_count,'warnings',v_warnings
  )
  where order_id=p_order_id and revision_no=v_revision;

  return jsonb_build_object(
    'order_id',p_order_id,'revision_no',v_revision,'finance_documents',v_finance_sync,
    'reservations_synced',v_reservations,'warnings',v_warnings
  );
end;
$$;
notify pgrst, 'reload schema';


-- ========== 185_proforma_conversion_lock_order.sql ==========
-- Serialize conversion with order editing using a consistent lock order.
create or replace function public.fn_convert_finance_proforma_to_invoice(p_proforma_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_src public.finance_documents%rowtype;
  v_invoice_id uuid;
  v_order_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and not public.has_role(array['admin','accountant','sales']) then
    raise exception 'Only sales/accountant/admin can convert proformas';
  end if;

  -- Match order-edit lock order to prevent a conversion/edit lock inversion.
  -- Recheck the relation after the document lock in case it changed concurrently.
  select related_order_id into v_order_id from public.finance_documents where id=p_proforma_id;
  if not found then raise exception 'Proforma not found'; end if;
  if v_order_id is not null then
    perform 1 from public.orders where id=v_order_id for update;
    if not found then raise exception 'Related order not found'; end if;
  end if;
  select * into v_src from public.finance_documents where id=p_proforma_id for update;
  if not found then raise exception 'Proforma not found'; end if;
  if v_src.related_order_id is distinct from v_order_id then
    raise exception 'Proforma order changed concurrently; retry the operation';
  end if;

  if v_src.document_type <> 'sales_proforma' then
    raise exception 'Only sales proforma can be converted';
  end if;

  if v_src.status in ('cancelled','void') then
    raise exception 'Cancelled/void proforma cannot be converted';
  end if;

  select id into v_invoice_id
  from public.finance_documents
  where converted_from_document_id = p_proforma_id
    and document_type = 'sales_invoice'
    and status <> 'void'
  limit 1;

  if v_invoice_id is not null then
    return v_invoice_id;
  end if;

  insert into public.finance_documents (
    doc_number,
    document_type,
    status,
    party_id,
    related_order_id,
    related_quotation_id,
    related_rnd_project_id,
    related_production_order_id,
    source_module,
    source_record_id,
    issue_date,
    due_date,
    currency,
    exchange_rate,
    description,
    discount_amount,
    is_official,
    converted_from_document_id,
    created_by
  ) values (
    null,
    'sales_invoice',
    'draft',
    v_src.party_id,
    v_src.related_order_id,
    v_src.related_quotation_id,
    v_src.related_rnd_project_id,
    v_src.related_production_order_id,
    v_src.source_module,
    v_src.source_record_id,
    current_date,
    v_src.due_date,
    v_src.currency,
    v_src.exchange_rate,
    'تبدیل‌شده از پیش‌فاکتور ' || v_src.doc_number,
    v_src.discount_amount,
    v_src.is_official,
    p_proforma_id,
    auth.uid()
  ) returning id into v_invoice_id;

  update public.finance_documents set print_note=v_src.print_note where id=v_invoice_id;

  insert into public.finance_document_items (
    document_id, line_no, item_type, description_fa, description_en,
    quantity, unit, unit_price, discount_amount, tax_rate,
    warehouse_item_id, order_item_id, expense_category_id, cost_center_id
  )
  select
    v_invoice_id, line_no, item_type, description_fa, description_en,
    quantity, unit, unit_price, discount_amount, tax_rate,
    warehouse_item_id, order_item_id, expense_category_id, cost_center_id
  from public.finance_document_items
  where document_id = p_proforma_id
  order by line_no;

  perform public.fn_finance_recalculate_document_totals(v_invoice_id);

  perform public.fn_log_finance_document_event(
    p_proforma_id,
    'converted_to_invoice',
    'پیش‌فاکتور به فاکتور فروش تبدیل شد',
    v_src.status,
    v_src.status,
    jsonb_build_object('invoice_id', v_invoice_id)
  );

  perform public.fn_log_finance_document_event(
    v_invoice_id,
    'converted_to_invoice',
    'فاکتور از پیش‌فاکتور ' || v_src.doc_number || ' ساخته شد',
    null,
    'draft',
    jsonb_build_object('proforma_id', p_proforma_id)
  );

  return v_invoice_id;
end;
$$;
notify pgrst, 'reload schema';


-- ========== 186_calculator_sale_context.sql ==========
-- Transformer warehouse sale prices: applied with the matching engine release.
create or replace function public.fn_calculator_get_context(p_core_id uuid,p_bobbin_id uuid,p_wire_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path=public,calculator as $$
declare v_formula calculator.formula_versions%rowtype; v_tape uuid;
begin
  if coalesce(auth.role(),'') <> 'service_role' then raise exception 'این تابع فقط در موتور امن سرور قابل اجرا است'; end if;
  select * into v_formula from calculator.formula_versions where calculator_type='transformer' and status='internal_active' limit 1;
  if not found then raise exception 'نسخه فعال فرمول ترانس یافت نشد'; end if;
  select coalesce(tp.warehouse_item_id, b.mylar_tape_warehouse_item_id) into v_tape
    from calculator.transformer_bobbins b
    left join calculator.mylar_tapes tp on tp.id=b.tape_id
    where b.id=p_bobbin_id;
  v_tape:=coalesce(v_tape, nullif(trim(coalesce(v_formula.config->>'mylar_tape_warehouse_item_id','')),'')::uuid);
  return jsonb_build_object(
    'formula',jsonb_build_object('id',v_formula.id,'version_code',v_formula.version_code,'engine_version',v_formula.engine_version,'config',v_formula.config),
    'core',(select jsonb_build_object(
      'id',c.id,'model_code',c.model_code,'family',c.family,'material',c.material,
      'effective_area_mm2',c.effective_area_mm2,'center_leg_mm',c.center_leg_mm,'weight_g',c.weight_g,
      'assembly_time_seconds',c.assembly_time_seconds,'assembly_method',c.assembly_method,
      'warehouse_item_id',c.warehouse_item_id,'warehouse_code',wi.item_code,'warehouse_name',wi.item_name_fa,'unit',wi.unit,
      'current_cost_rial',p.current_cost_rial,'current_sale_rial',p.current_sale_rial,
      'current_qty',coalesce(s.current_qty,0),'available_qty',coalesce(s.available_for_sale_qty,0),'pricing_updated_at',p.pricing_updated_at
    ) from calculator.transformer_cores c
      left join public.warehouse_items wi on wi.id=c.warehouse_item_id
      left join public.v_warehouse_currency_prices p on p.item_id=c.warehouse_item_id
      left join public.v_sales_stock_overview s on s.item_id=c.warehouse_item_id
      where c.id=p_core_id and c.is_active and c.warehouse_item_id is not null and coalesce(wi.is_active,false)
        and lower(trim(wi.unit)) in ('عدد','piece','pieces','pcs','pc')),
    'bobbin',(select jsonb_build_object(
      'id',b.id,'core_id',b.core_id,'mount_orientation',b.mount_orientation,'pins_left',b.pins_left,'pins_right',b.pins_right,
      'window_width_mm',b.window_width_mm,'window_height_mm',b.window_height_mm,'mean_turn_length_mm',b.mean_turn_length_mm,
      'flange_length_mm',b.flange_length_mm,'flange_width_mm',b.flange_width_mm,'weight_g',b.weight_g,
      'tape_id',b.tape_id,'mylar_tape_warehouse_item_id',b.mylar_tape_warehouse_item_id,
      'warehouse_item_id',b.warehouse_item_id,'warehouse_code',wi.item_code,'warehouse_name',wi.item_name_fa,'unit',wi.unit,
      'current_cost_rial',p.current_cost_rial,'current_sale_rial',p.current_sale_rial,
      'current_qty',coalesce(s.current_qty,0),'available_qty',coalesce(s.available_for_sale_qty,0),'pricing_updated_at',p.pricing_updated_at
    ) from calculator.transformer_bobbins b
      left join public.warehouse_items wi on wi.id=b.warehouse_item_id
      left join public.v_warehouse_currency_prices p on p.item_id=b.warehouse_item_id
      left join public.v_sales_stock_overview s on s.item_id=b.warehouse_item_id
      where b.id=p_bobbin_id and b.core_id=p_core_id and b.is_active and b.warehouse_item_id is not null and coalesce(wi.is_active,false)
        and lower(trim(wi.unit)) in ('عدد','piece','pieces','pcs','pc')),
    'wires',coalesce((select jsonb_agg(jsonb_build_object(
      'id',w.id,'diameter_mm',w.diameter_mm,'awg',w.awg,'wire_type',w.wire_type,
      'warehouse_item_id',w.warehouse_item_id,'warehouse_code',wi.item_code,'warehouse_name',wi.item_name_fa,'unit',wi.unit,
      'current_cost_rial',p.current_cost_rial,'current_sale_rial',p.current_sale_rial,
      'current_qty',coalesce(s.current_qty,0),'available_qty',coalesce(s.available_for_sale_qty,0),'pricing_updated_at',p.pricing_updated_at
    ) order by w.diameter_mm) from calculator.enamel_wires w
      left join public.warehouse_items wi on wi.id=w.warehouse_item_id
      left join public.v_warehouse_currency_prices p on p.item_id=w.warehouse_item_id
      left join public.v_sales_stock_overview s on s.item_id=w.warehouse_item_id
      where w.id=any(p_wire_ids) and w.is_active and w.warehouse_item_id is not null and coalesce(wi.is_active,false)
        and lower(trim(wi.unit)) in ('گرم','g','gr','gram','grams')),'[]'::jsonb),
    'tape_item',case when v_tape is null then null::jsonb else (
      select jsonb_build_object(
        'id',wi.id,'warehouse_item_id',wi.id,'model_code',wi.item_name_fa,'warehouse_code',wi.item_code,'warehouse_name',wi.item_name_fa,'unit',wi.unit,
        'current_cost_rial',p.current_cost_rial,'current_sale_rial',p.current_sale_rial,
        'current_qty',coalesce(s.current_qty,0),'available_qty',coalesce(s.available_for_sale_qty,0),'pricing_updated_at',p.pricing_updated_at
      ) from public.warehouse_items wi
        left join public.v_warehouse_currency_prices p on p.item_id=wi.id
        left join public.v_sales_stock_overview s on s.item_id=wi.id
      where wi.id=v_tape and wi.is_active
    ) end
  );
end $$;


-- ========== 187_calculator_formula_version.sql ==========
-- Formula publication is pinned to the matching released engine.
create or replace function public.fn_calculator_publish_transformer_formula(p_version_code text,p_config jsonb,p_calibration_notes text default null)
returns jsonb language plpgsql security definer set search_path=public,calculator as $$
declare v_id uuid; v_config jsonb;
begin
  if not public.is_admin() then raise exception 'فقط مدیر می‌تواند نسخه فرمول را منتشر کند'; end if;
  if nullif(trim(p_version_code),'') is null then raise exception 'کد نسخه فرمول الزامی است'; end if;
  v_config:=jsonb_build_object(
    'packing_factor',coalesce((p_config->>'packing_factor')::numeric,0.40),
    'inter_winding_insulation_mm',coalesce((p_config->>'inter_winding_insulation_mm')::numeric,0.05),
    'profit_percent',coalesce((p_config->>'profit_percent')::numeric,30),
    'sample_multiplier',coalesce((p_config->>'sample_multiplier')::numeric,2),
    'sample_setup_rial',coalesce((p_config->>'sample_setup_rial')::numeric,0),
    'winding_speed_turns_per_minute',coalesce((p_config->>'winding_speed_turns_per_minute')::numeric,120),
    'setup_minutes_per_winding',coalesce((p_config->>'setup_minutes_per_winding')::numeric,0),
    'labor_hour_rial',coalesce((p_config->>'labor_hour_rial')::numeric,0),
    'overhead_percent',coalesce((p_config->>'overhead_percent')::numeric,0),
    'solder_cost_rial',coalesce((p_config->>'solder_cost_rial')::numeric,0),
    'varnish_cost_rial',coalesce((p_config->>'varnish_cost_rial')::numeric,0),
    'test_cost_rial',coalesce((p_config->>'test_cost_rial')::numeric,0),
    'packaging_cost_rial',coalesce((p_config->>'packaging_cost_rial')::numeric,0),
    'gap_cost_rial',coalesce((p_config->>'gap_cost_rial')::numeric,0),
    'copper_density_g_cm3',coalesce((p_config->>'copper_density_g_cm3')::numeric,8.96),
    'mylar_tape_warehouse_item_id',nullif(trim(coalesce(p_config->>'mylar_tape_warehouse_item_id','')),'')::uuid,
    'mylar_tape_roll_length_m',coalesce((p_config->>'mylar_tape_roll_length_m')::numeric,66),
    'insulation_wraps_per_layer',coalesce((p_config->>'insulation_wraps_per_layer')::numeric,3),
    'finishing_tape_wraps',coalesce((p_config->>'finishing_tape_wraps')::numeric,3),
     'core_tape_wraps',coalesce((p_config->>'core_tape_wraps')::numeric,2),
    'copper_price_per_g_rial',coalesce((p_config->>'copper_price_per_g_rial')::numeric,0),
    'tin_grams_per_transformer',coalesce((p_config->>'tin_grams_per_transformer')::numeric,0),
    'tin_price_per_g_rial',coalesce((p_config->>'tin_price_per_g_rial')::numeric,0),
    'minimum_production_quantity',100,
    'maximum_sample_quantity',99,
    'price_rounding_rial',coalesce((p_config->>'price_rounding_rial')::numeric,10000),
    'show_internal_pricing_breakdown',coalesce((p_config->>'show_internal_pricing_breakdown')::boolean,false),
    'board_base_design_rial',coalesce((p_config->>'board_base_design_rial')::numeric,300000000),
    'board_area_cost_1_rial',coalesce((p_config->>'board_area_cost_1_rial')::numeric,30000000),
    'board_area_cost_2_rial',coalesce((p_config->>'board_area_cost_2_rial')::numeric,70000000),
    'board_area_cost_3_rial',coalesce((p_config->>'board_area_cost_3_rial')::numeric,120000000),
    'board_power_cost_1_rial',coalesce((p_config->>'board_power_cost_1_rial')::numeric,50000000),
    'board_power_cost_2_rial',coalesce((p_config->>'board_power_cost_2_rial')::numeric,100000000),
    'board_power_cost_3_rial',coalesce((p_config->>'board_power_cost_3_rial')::numeric,180000000),
    'board_extra_layer_rial',coalesce((p_config->>'board_extra_layer_rial')::numeric,0),
    'board_complexity_medium_rial',coalesce((p_config->>'board_complexity_medium_rial')::numeric,80000000),
    'board_complexity_advanced_rial',coalesce((p_config->>'board_complexity_advanced_rial')::numeric,180000000),
    'board_feature_isolation_rial',coalesce((p_config->>'board_feature_isolation_rial')::numeric,30000000),
    'board_feature_pfc_rial',coalesce((p_config->>'board_feature_pfc_rial')::numeric,70000000),
    'board_feature_digital_rial',coalesce((p_config->>'board_feature_digital_rial')::numeric,80000000),
    'board_feature_communication_rial',coalesce((p_config->>'board_feature_communication_rial')::numeric,50000000),
    'board_feature_protection_rial',coalesce((p_config->>'board_feature_protection_rial')::numeric,40000000),
    'board_feature_emi_rial',coalesce((p_config->>'board_feature_emi_rial')::numeric,50000000),
    'board_feature_thermal_rial',coalesce((p_config->>'board_feature_thermal_rial')::numeric,40000000),
    'board_profit_percent',coalesce((p_config->>'board_profit_percent')::numeric,30),
    'board_price_rounding_rial',coalesce((p_config->>'board_price_rounding_rial')::numeric,10000)
  );
  if (v_config->>'packing_factor')::numeric<=0 or (v_config->>'packing_factor')::numeric>1 then raise exception 'ضریب پرشدگی باید بین صفر و یک باشد'; end if;
  if (v_config->>'inter_winding_insulation_mm')::numeric<0 then raise exception 'ضخامت عایق نمی‌تواند منفی باشد'; end if;
  if (v_config->>'profit_percent')::numeric<0 or (v_config->>'sample_multiplier')::numeric<1 then raise exception 'سود یا ضریب نمونه معتبر نیست'; end if;
  if (v_config->>'winding_speed_turns_per_minute')::numeric<=0 or (v_config->>'copper_density_g_cm3')::numeric<=0 then raise exception 'سرعت سیم‌پیچی یا چگالی مس معتبر نیست'; end if;
  if (v_config->>'mylar_tape_roll_length_m')::numeric<=0 then raise exception 'طول هر رول چسب باید بیشتر از صفر باشد'; end if;
  if (v_config->>'insulation_wraps_per_layer')::numeric<0 or (v_config->>'finishing_tape_wraps')::numeric<0 then raise exception 'تعداد دور عایق نمی‌تواند منفی باشد'; end if;
  if (v_config->>'board_profit_percent')::numeric<0 then raise exception 'سود برد نمی‌تواند منفی باشد'; end if;
  if (v_config->>'board_price_rounding_rial')::numeric<1000 then raise exception 'گرد کردن قیمت برد باید حداقل ۱۰۰۰ ریال باشد'; end if;
  if exists(select 1 from jsonb_each_text(v_config-'show_internal_pricing_breakdown'-'mylar_tape_warehouse_item_id') x where x.value is not null and x.value::numeric<0) then raise exception 'مقادیر تنظیمات نمی‌توانند منفی باشند'; end if;
  update calculator.formula_versions set status='retired' where calculator_type='transformer' and status='internal_active';
  insert into calculator.formula_versions(calculator_type,version_code,status,engine_version,config,calibration_notes,created_by,published_by,published_at)
  values('transformer',trim(p_version_code),'internal_active','calculator-engine-1.4.2',v_config,nullif(trim(p_calibration_notes),''),auth.uid(),auth.uid(),now()) returning id into v_id;
  update calculator.settings set value='false'::jsonb,updated_by=auth.uid(),updated_at=now() where key in ('public_quote_enabled','public_quote_calibrated');
  perform calculator.log_event('formula_published','formula',v_id::text,jsonb_build_object('version_code',trim(p_version_code),'public_quote_disabled',true));
  return jsonb_build_object('id',v_id,'version_code',trim(p_version_code),'config',v_config);
end $$;

-- Create a new active version rather than changing the metadata of historical quotes.
do $$
declare v_old calculator.formula_versions%rowtype;
begin
  select * into v_old from calculator.formula_versions where calculator_type='transformer' and status='internal_active' for update;
  if not found then raise exception 'فرمول فعال ترانس یافت نشد؛ ارتقا متوقف شد'; end if;
  if v_old.engine_version <> 'calculator-engine-1.4.2' then
    update calculator.formula_versions set status='retired' where id=v_old.id;
    insert into calculator.formula_versions(calculator_type,version_code,status,engine_version,config,calibration_notes,created_by,published_by,published_at)
    values ('transformer',v_old.version_code||'-upgrade-'||substring(gen_random_uuid()::text,1,8),'internal_active','calculator-engine-1.4.2',v_old.config,v_old.calibration_notes,v_old.created_by,v_old.published_by,now());
  end if;
end $$;
notify pgrst,'reload schema';


-- ========== 188_calculator_catalog_sale.sql ==========
-- Catalog readiness uses the same live sale price basis as the engine.
create or replace function public.fn_calculator_get_catalog()
returns jsonb language plpgsql stable security definer set search_path=public,calculator as $$
declare v_transformer_enabled boolean; v_transformer_calibrated boolean;
        v_board_enabled boolean; v_board_calibrated boolean;
begin
  perform public.fn_calculator_assert_role(array['admin','sales','sales_manager','production','warehouse']);
  select coalesce((value#>>'{}')::boolean,false) into v_transformer_enabled from calculator.settings where key='public_quote_enabled';
  select coalesce((value#>>'{}')::boolean,false) into v_transformer_calibrated from calculator.settings where key='public_quote_calibrated';
  select coalesce((value#>>'{}')::boolean,false) into v_board_enabled from calculator.settings where key='public_board_enabled';
  select coalesce((value#>>'{}')::boolean,false) into v_board_calibrated from calculator.settings where key='public_board_calibrated';
  return jsonb_build_object(
    'cores',coalesce((select jsonb_agg(jsonb_build_object(
      'id',c.id,'model_code',c.model_code,'family',c.family,'material',c.material,'effective_area_mm2',c.effective_area_mm2,
      'center_leg_mm',c.center_leg_mm,'weight_g',c.weight_g,'assembly_time_seconds',c.assembly_time_seconds,'assembly_method',c.assembly_method,
      'warehouse_item_id',c.warehouse_item_id,'warehouse_code',wi.item_code,'warehouse_name',wi.item_name_fa,'unit',wi.unit,
      'current_qty',coalesce(s.current_qty,0),'available_qty',coalesce(s.available_for_sale_qty,0),
      'mapped',c.warehouse_item_id is not null,'unit_valid',(c.warehouse_item_id is not null and coalesce(wi.is_active,false) and lower(trim(wi.unit)) in ('عدد','piece','pieces','pcs','pc')),
      'priced',coalesce(p.current_sale_rial,0)>0,'technical_complete',(c.effective_area_mm2 is not null and c.center_leg_mm is not null),
      'calculable',(c.warehouse_item_id is not null and coalesce(wi.is_active,false) and lower(trim(wi.unit)) in ('عدد','piece','pieces','pcs','pc') and coalesce(p.current_sale_rial,0)>0 and c.effective_area_mm2 is not null and c.center_leg_mm is not null),
      'bobbin_count',(select count(*) from calculator.transformer_bobbins b where b.core_id=c.id and b.is_active)
    ) order by c.model_code) from calculator.transformer_cores c left join public.warehouse_items wi on wi.id=c.warehouse_item_id left join public.v_warehouse_currency_prices p on p.item_id=c.warehouse_item_id left join public.v_sales_stock_overview s on s.item_id=c.warehouse_item_id where c.is_active),'[]'::jsonb),
    'bobbins',coalesce((select jsonb_agg(jsonb_build_object(
      'id',b.id,'core_id',b.core_id,'core_code',c.model_code,'mount_orientation',b.mount_orientation,'pins_left',b.pins_left,'pins_right',b.pins_right,
      'window_width_mm',b.window_width_mm,'window_height_mm',b.window_height_mm,'mean_turn_length_mm',b.mean_turn_length_mm,
      'flange_length_mm',b.flange_length_mm,'flange_width_mm',b.flange_width_mm,'weight_g',b.weight_g,
      'warehouse_item_id',b.warehouse_item_id,'warehouse_code',wi.item_code,'warehouse_name',wi.item_name_fa,'unit',wi.unit,
      'tape_id',b.tape_id,'tape_width_mm',tp.width_mm,
      'mylar_tape_warehouse_item_id',b.mylar_tape_warehouse_item_id,'mylar_tape_code',coalesce(tpw.item_code,tw.item_code),'mylar_tape_name',coalesce(tpw.item_name_fa,tw.item_name_fa),
      'current_qty',coalesce(s.current_qty,0),'available_qty',coalesce(s.available_for_sale_qty,0),'mapped',b.warehouse_item_id is not null,
      'unit_valid',(b.warehouse_item_id is not null and coalesce(wi.is_active,false) and lower(trim(wi.unit)) in ('عدد','piece','pieces','pcs','pc')),
      'priced',coalesce(p.current_sale_rial,0)>0,
      'calculable',(b.warehouse_item_id is not null and coalesce(wi.is_active,false) and lower(trim(wi.unit)) in ('عدد','piece','pieces','pcs','pc') and coalesce(p.current_sale_rial,0)>0)
    ) order by c.model_code,b.mount_orientation,b.pins_left) from calculator.transformer_bobbins b join calculator.transformer_cores c on c.id=b.core_id left join calculator.mylar_tapes tp on tp.id=b.tape_id left join public.warehouse_items tpw on tpw.id=tp.warehouse_item_id left join public.warehouse_items wi on wi.id=b.warehouse_item_id left join public.warehouse_items tw on tw.id=b.mylar_tape_warehouse_item_id left join public.v_warehouse_currency_prices p on p.item_id=b.warehouse_item_id left join public.v_sales_stock_overview s on s.item_id=b.warehouse_item_id where b.is_active),'[]'::jsonb),
    'tapes',coalesce((select jsonb_agg(jsonb_build_object(
      'id',t.id,'width_mm',t.width_mm,'warehouse_item_id',t.warehouse_item_id,
      'warehouse_code',wi.item_code,'warehouse_name',wi.item_name_fa,'unit',wi.unit,
      'current_qty',coalesce(s.current_qty,0),'available_qty',coalesce(s.available_for_sale_qty,0),
      'mapped',t.warehouse_item_id is not null,
      'unit_valid',(t.warehouse_item_id is not null and coalesce(wi.is_active,false)),
      'priced',coalesce(p.current_sale_rial,0)>0,
      'calculable',(t.warehouse_item_id is not null and coalesce(wi.is_active,false) and coalesce(p.current_sale_rial,0)>0),
      'bobbin_count',(select count(*) from calculator.transformer_bobbins b where b.tape_id=t.id and b.is_active)
    ) order by t.width_mm) from calculator.mylar_tapes t left join public.warehouse_items wi on wi.id=t.warehouse_item_id left join public.v_warehouse_currency_prices p on p.item_id=t.warehouse_item_id left join public.v_sales_stock_overview s on s.item_id=t.warehouse_item_id where t.is_active),'[]'::jsonb),
    'wires',coalesce((select jsonb_agg(jsonb_build_object(
      'id',w.id,'diameter_mm',w.diameter_mm,'awg',w.awg,'wire_type',w.wire_type,'warehouse_item_id',w.warehouse_item_id,
      'warehouse_code',wi.item_code,'warehouse_name',wi.item_name_fa,'unit',wi.unit,'current_qty',coalesce(s.current_qty,0),
      'available_qty',coalesce(s.available_for_sale_qty,0),'mapped',w.warehouse_item_id is not null,
      'unit_valid',(w.warehouse_item_id is not null and coalesce(wi.is_active,false) and lower(trim(wi.unit)) in ('گرم','g','gr','gram','grams')),
      'priced',coalesce(p.current_sale_rial,0)>0,
      'calculable',(w.warehouse_item_id is not null and coalesce(wi.is_active,false) and lower(trim(wi.unit)) in ('گرم','g','gr','gram','grams') and coalesce(p.current_sale_rial,0)>0)
    ) order by w.diameter_mm) from calculator.enamel_wires w left join public.warehouse_items wi on wi.id=w.warehouse_item_id left join public.v_warehouse_currency_prices p on p.item_id=w.warehouse_item_id left join public.v_sales_stock_overview s on s.item_id=w.warehouse_item_id where w.is_active),'[]'::jsonb),
    'warehouse_items',coalesce((select jsonb_agg(jsonb_build_object('id',v.item_id,'item_code',v.item_code,'item_name_fa',v.item_name_fa,'unit',v.unit,'category',v.category,'current_qty',v.current_qty,'available_qty',v.available_for_sale_qty) order by v.item_code) from public.v_app_inventory_catalog v),'[]'::jsonb),
    'public_quote_enabled',coalesce(v_transformer_enabled,false),
    'public_quote_calibrated',coalesce(v_transformer_calibrated,false),
    'public_transformer_visible',(coalesce(v_transformer_enabled,false) and coalesce(v_transformer_calibrated,false)),
    'public_board_enabled',coalesce(v_board_enabled,false),
    'public_board_calibrated',coalesce(v_board_calibrated,false),
    'public_board_visible',(coalesce(v_board_enabled,false) and coalesce(v_board_calibrated,false))
  );
end $$;

-- A scalar JSON array is not clipped by PostgREST's per-response row limit.
-- The underlying invoker checks and role grants continue to apply.
create or replace function public.fn_orders_sales_overview_json_2000(
 p_date_from date default null,p_date_to date default null,p_sales_path text default null,p_limit integer default 2000
) returns jsonb language sql stable security invoker set search_path=public as $$
 select coalesce(jsonb_agg(to_jsonb(x) order by x.registered_at desc,x.created_at desc,x.id desc),'[]'::jsonb)
 from public.fn_orders_sales_overview_2000(p_date_from,p_date_to,p_sales_path,least(greatest(coalesce(p_limit,2000),1),2000)) x;
$$;
create or replace function public.fn_orders_dashboard_overview_json_2000(
 p_date_from date default null,p_date_to date default null,p_sales_path text default null,p_limit integer default 2000
) returns jsonb language sql stable security invoker set search_path=public as $$
 select coalesce(jsonb_agg(to_jsonb(x) order by x.registered_at desc,x.created_at desc,x.id desc),'[]'::jsonb)
 from public.fn_orders_fast_overview(p_date_from,p_date_to,p_sales_path,least(greatest(coalesce(p_limit,2000),1),2000)) x;
$$;
revoke all on function public.fn_orders_sales_overview_json_2000(date,date,text,integer) from public,anon;
revoke all on function public.fn_orders_dashboard_overview_json_2000(date,date,text,integer) from public,anon;
grant execute on function public.fn_orders_sales_overview_json_2000(date,date,text,integer) to authenticated,service_role;
grant execute on function public.fn_orders_dashboard_overview_json_2000(date,date,text,integer) to authenticated,service_role;
notify pgrst,'reload schema';

