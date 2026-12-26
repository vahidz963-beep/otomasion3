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
