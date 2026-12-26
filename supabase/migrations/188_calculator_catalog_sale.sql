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
