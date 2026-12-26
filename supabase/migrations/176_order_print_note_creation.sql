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
