-- =====================================================================
-- 165_CALCULATOR_REQUIREMENTS_DEDUP
-- ریشه‌یابی خطای «ثبت سفارش نهایی» سایت: [WP_FAILED] {save_quote: duplicate
-- key violates unique constraint quote_requirements_quote_id_warehouse_item_id_key}
-- علت: نگاشت انبار دو قطر سیم متفاوت را به یک قلم انبار واحد لینک می‌کند؛
-- موتور برای هر سیم‌پیچ یک ردیف requirement می‌سازد و درج دوم به قید یکتایی
-- (quote_id, warehouse_item_id) می‌خورد و ثبت می‌شکند.
-- Fix لایهٔ دیتابیس (تور ایمنی مستقل از موتور): درج requirements با تجمیع
-- ردیف‌های هم‌قلم — نقش/واحد از اولین ردیف، مقادیر جمع ردیف‌ها.
-- بی‌خطر برای داده‌های موجود: فقط تابع RPC بازنویسی می‌شود؛ هیچ ردیفی تغییر نمی‌کند.
-- =====================================================================

create or replace function public.fn_calculator_save_quote(p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=public,calculator as $$
declare v_id uuid; v_formula uuid; v_actor uuid; v_status text; v_line jsonb;
begin
  if coalesce(auth.role(),'')<>'service_role' then raise exception 'ثبت Snapshot فقط توسط موتور امن سرور مجاز است'; end if;
  v_id:=coalesce(nullif(p_payload->>'id','')::uuid,gen_random_uuid());
  v_formula:=(p_payload->>'formula_version_id')::uuid; v_actor:=nullif(p_payload->>'actor_id','')::uuid;
  select status into v_status from calculator.quotes where id=v_id for update;
  if found and v_status in ('reserved','in_production','produced','cancelled') then raise exception 'سند قطعی قابل بازنویسی نیست'; end if;
  insert into calculator.quotes(id,calculator_type,source,status,order_type,quantity,customer_name,customer_phone,customer_email,project_title,formula_version_id,input_snapshot,engineering_snapshot,pricing_snapshot,public_result_snapshot,inventory_snapshot,site_order_id,test_data,expires_at,created_by,updated_by)
  values(v_id,(p_payload->>'calculator_type')::calculator.calculator_kind,coalesce(p_payload->>'source','internal'),'calculated',nullif(p_payload->>'order_type','')::calculator.order_kind,(p_payload->>'quantity')::int,nullif(p_payload->>'customer_name',''),nullif(p_payload->>'customer_phone',''),nullif(p_payload->>'customer_email',''),nullif(p_payload->>'project_title',''),v_formula,p_payload->'input_snapshot',p_payload->'engineering_snapshot',p_payload->'pricing_snapshot',p_payload->'public_result_snapshot',p_payload->'inventory_snapshot',nullif(p_payload->>'site_order_id',''),coalesce(p_payload->'test_data','{}'::jsonb),nullif(p_payload->>'expires_at','')::timestamptz,v_actor,v_actor)
  on conflict(id) do update set calculator_type=excluded.calculator_type,source=excluded.source,status='calculated',order_type=excluded.order_type,quantity=excluded.quantity,customer_name=excluded.customer_name,customer_phone=excluded.customer_phone,customer_email=excluded.customer_email,project_title=excluded.project_title,formula_version_id=excluded.formula_version_id,input_snapshot=excluded.input_snapshot,engineering_snapshot=excluded.engineering_snapshot,pricing_snapshot=excluded.pricing_snapshot,public_result_snapshot=excluded.public_result_snapshot,inventory_snapshot=excluded.inventory_snapshot,site_order_id=coalesce(excluded.site_order_id,calculator.quotes.site_order_id),test_data=coalesce(p_payload->'test_data',calculator.quotes.test_data),expires_at=excluded.expires_at,updated_by=v_actor;
  delete from calculator.quote_windings where quote_id=v_id;
  for v_line in select * from jsonb_array_elements(coalesce(p_payload->'windings','[]'::jsonb)) loop
    insert into calculator.quote_windings(quote_id,line_no,name,start_pin,end_pin,turns,wire_id,strands,arrangement,layer_mode,requested_layers,calculated_layers,direction,length_m,weight_kg,window_share_percent)
    values(v_id,(v_line->>'line_no')::int,v_line->>'name',(v_line->>'start_pin')::int,(v_line->>'end_pin')::int,(v_line->>'turns')::int,(v_line->>'wire_id')::uuid,(v_line->>'strands')::int,v_line->>'arrangement',v_line->>'layer_mode',nullif(v_line->>'requested_layers','')::int,(v_line->>'calculated_layers')::int,v_line->>'direction',(v_line->>'length_m')::numeric,(v_line->>'weight_kg')::numeric,(v_line->>'window_share_percent')::numeric);
  end loop;
  delete from calculator.quote_requirements where quote_id=v_id;
  -- تجمیع ردیف‌های هم‌قلم (خطای نگاشت سیم‌های متعدد به یک قلم انبار) — تور ایمنی 23505
  insert into calculator.quote_requirements(quote_id,component_role,warehouse_item_id,quantity_per_unit,quantity_total,unit)
  select v_id,
         (array_agg(r.role order by r.ord))[1],
         r.item,
         sum(r.qpu),
         sum(r.qt),
         (array_agg(r.unit order by r.ord))[1]
  from (
    select (e.r->>'component_role') as role,
           (e.r->>'warehouse_item_id')::uuid as item,
           (e.r->>'quantity_per_unit')::numeric as qpu,
           (e.r->>'quantity_total')::numeric as qt,
           e.r->>'unit' as unit,
           e.ord
    from jsonb_array_elements(coalesce(p_payload->'requirements','[]'::jsonb)) with ordinality as e(r, ord)
    where (e.r->>'warehouse_item_id') is not null
      and coalesce((e.r->>'quantity_per_unit')::numeric, 0) > 0
      and coalesce((e.r->>'quantity_total')::numeric, 0) > 0
  ) r
  group by r.item;
  perform calculator.log_event('quote_calculated','quote',v_id::text,jsonb_build_object('formula_version_id',v_formula,'quantity',p_payload->>'quantity'),v_actor);
  return (select jsonb_build_object('id',q.id,'public_code',q.public_code,'ams_code',q.ams_code,'am_code',q.am_code,'status',q.status,'public_result',q.public_result_snapshot) from calculator.quotes q where q.id=v_id);
end $$;

revoke all on function public.fn_calculator_save_quote(jsonb) from public,anon;
grant execute on function public.fn_calculator_save_quote(jsonb) to service_role;

notify pgrst,'reload schema';
