-- فقط در صورت تأیید نبودن 171 و وجود پیش‌نیازهای آن اجرا شود.
-- Separate transformer list before LIMIT; preserve original RPC and records.
create or replace function public.fn_calculator_list_transformer_quotes(p_limit integer default 200)
returns jsonb language plpgsql stable security definer set search_path=public,calculator as $$
begin
  perform public.fn_calculator_assert_role(array['admin','sales','sales_manager','production','warehouse']);
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
    select q.id,q.public_code,q.ams_code,q.am_code,q.calculator_type::text,q.source,q.status::text,
      q.order_type::text,q.quantity,q.customer_name,q.customer_phone,q.project_title,q.site_order_id,
      q.order_id,q.production_order_id,q.public_result_snapshot,q.inventory_snapshot,q.created_at,q.reserved_at,q.consumed_at
    from calculator.quotes q where q.calculator_type = 'transformer'
    order by q.created_at desc limit least(greatest(coalesce(p_limit,200),1),300)
  ) x),'[]'::jsonb);
end $$;
revoke all on function public.fn_calculator_list_transformer_quotes(integer) from public,anon;
grant execute on function public.fn_calculator_list_transformer_quotes(integer) to authenticated;
notify pgrst, 'reload schema';
