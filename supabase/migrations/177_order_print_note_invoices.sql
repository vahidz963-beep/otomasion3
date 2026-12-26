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
