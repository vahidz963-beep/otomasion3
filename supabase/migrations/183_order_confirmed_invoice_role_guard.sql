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
