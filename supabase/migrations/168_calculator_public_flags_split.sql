-- Migration 168 — کلید مستقل «نمایش در سایت» برای برد (جدا از ترانس‌فرمر)
--
-- پیش از این فقط دو کلید وجود داشت:
--   public_quote_enabled    (نمایش ترانس‌فرمر در سایت)
--   public_quote_calibrated (تأیید کالیبراسیون)
-- تابع لبه هر دو را با هم می‌خواند (enabled AND calibrated) اما داشبورد فقط
-- public_quote_enabled را می‌دید؛ نتیجه: تیک «فعال» بود ولی سایت ۵۰۳ می‌گرفت.
--
-- این مهاجرت:
--   ۱) دو کلید مستقل برد می‌سازد: public_board_enabled / public_board_calibrated
--   ۲) تابع ست‌کردن وضعیت نمایش برد در سایت را اضافه می‌کند (فقط مدیر)
--   ۳) fn_calculator_public_status را به‌روز می‌کند تا وضعیت هر دو نوع را بدهد
--   ۴) fn_calculator_get_catalog را به‌روز می‌کند تا وضعیت واقعی هر دو نوع را
--      به داشبورد نشان دهد (enabled AND calibrated)
--   ۵) fn_calculator_get_admin_settings را کامل می‌کند
--
-- سازگاری: کلیدهای قبلی دست‌نخورده می‌مانند؛ برد مستقل از ترانس روشن/خاموش می‌شود.

begin;

-- ۰) مقدار پیش‌فرض کلیدهای برد (اگر نبود) — پیش‌فرض خاموش
insert into calculator.settings(key,value,is_secret) values
  ('public_board_enabled','false'::jsonb,false),
  ('public_board_calibrated','false'::jsonb,false)
on conflict(key) do nothing;

-- ۱) وضعیت واقعی هر دو نوع (فقط برای service_role)
create or replace function public.fn_calculator_public_status()
returns jsonb language plpgsql stable security definer set search_path=public,calculator as $$
begin
  if coalesce(auth.role(),'')<>'service_role' then raise exception 'تابع داخلی API'; end if;
  return jsonb_build_object(
    'enabled',coalesce((select (value#>>'{}')::boolean from calculator.settings where key='public_quote_enabled'),false),
    'calibrated',coalesce((select (value#>>'{}')::boolean from calculator.settings where key='public_quote_calibrated'),false),
    'board_enabled',coalesce((select (value#>>'{}')::boolean from calculator.settings where key='public_board_enabled'),false),
    'board_calibrated',coalesce((select (value#>>'{}')::boolean from calculator.settings where key='public_board_calibrated'),false)
  );
end $$;

-- ۲) تابع ست‌کردن وضعیت نمایش برد در سایت (مجزا از ترانس)
create or replace function public.fn_calculator_set_public_board_flag(p_enabled boolean, p_calibrated boolean default false)
returns jsonb language plpgsql security definer set search_path=public,calculator as $$
begin
  if not public.is_admin() then raise exception 'فقط مدیر می‌تواند انتشار عمومی برد را تغییر دهد'; end if;
  if p_enabled and not p_calibrated then raise exception 'فعال‌سازی عمومی برد بدون تأیید کالیبراسیون مجاز نیست'; end if;
  insert into calculator.settings(key,value,updated_by) values('public_board_calibrated',to_jsonb(p_calibrated),auth.uid()) on conflict(key) do update set value=excluded.value,updated_by=auth.uid(),updated_at=now();
  insert into calculator.settings(key,value,updated_by) values('public_board_enabled',to_jsonb(p_enabled),auth.uid()) on conflict(key) do update set value=excluded.value,updated_by=auth.uid(),updated_at=now();
  perform calculator.log_event('public_board_flag_changed','setting','public_board_enabled',jsonb_build_object('enabled',p_enabled,'calibrated',p_calibrated));
  return jsonb_build_object('enabled',p_enabled,'calibrated',p_calibrated);
end $$;

revoke all on function public.fn_calculator_set_public_board_flag(boolean,boolean) from public,anon;
grant execute on function public.fn_calculator_set_public_board_flag(boolean,boolean) to authenticated;

-- ۳) کاتالوگ داشبورد: وضعیت واقعی «نمایش در سایت» برای هر دو نوع
--    (بدنهٔ فعلی از Migration 152 دست‌نخورده است؛ فقط کلیدهای وضعیت اضافه شد)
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
      'priced',coalesce(p.current_cost_rial,0)>0,'technical_complete',(c.effective_area_mm2 is not null and c.center_leg_mm is not null),
      'calculable',(c.warehouse_item_id is not null and coalesce(wi.is_active,false) and lower(trim(wi.unit)) in ('عدد','piece','pieces','pcs','pc') and coalesce(p.current_cost_rial,0)>0 and c.effective_area_mm2 is not null and c.center_leg_mm is not null),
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
      'priced',coalesce(p.current_cost_rial,0)>0,
      'calculable',(b.warehouse_item_id is not null and coalesce(wi.is_active,false) and lower(trim(wi.unit)) in ('عدد','piece','pieces','pcs','pc') and coalesce(p.current_cost_rial,0)>0)
    ) order by c.model_code,b.mount_orientation,b.pins_left) from calculator.transformer_bobbins b join calculator.transformer_cores c on c.id=b.core_id left join calculator.mylar_tapes tp on tp.id=b.tape_id left join public.warehouse_items tpw on tpw.id=tp.warehouse_item_id left join public.warehouse_items wi on wi.id=b.warehouse_item_id left join public.warehouse_items tw on tw.id=b.mylar_tape_warehouse_item_id left join public.v_warehouse_currency_prices p on p.item_id=b.warehouse_item_id left join public.v_sales_stock_overview s on s.item_id=b.warehouse_item_id where b.is_active),'[]'::jsonb),
    'tapes',coalesce((select jsonb_agg(jsonb_build_object(
      'id',t.id,'width_mm',t.width_mm,'warehouse_item_id',t.warehouse_item_id,
      'warehouse_code',wi.item_code,'warehouse_name',wi.item_name_fa,'unit',wi.unit,
      'current_qty',coalesce(s.current_qty,0),'available_qty',coalesce(s.available_for_sale_qty,0),
      'mapped',t.warehouse_item_id is not null,
      'unit_valid',(t.warehouse_item_id is not null and coalesce(wi.is_active,false)),
      'priced',coalesce(p.current_cost_rial,0)>0,
      'calculable',(t.warehouse_item_id is not null and coalesce(wi.is_active,false) and coalesce(p.current_cost_rial,0)>0),
      'bobbin_count',(select count(*) from calculator.transformer_bobbins b where b.tape_id=t.id and b.is_active)
    ) order by t.width_mm) from calculator.mylar_tapes t left join public.warehouse_items wi on wi.id=t.warehouse_item_id left join public.v_warehouse_currency_prices p on p.item_id=t.warehouse_item_id left join public.v_sales_stock_overview s on s.item_id=t.warehouse_item_id where t.is_active),'[]'::jsonb),
    'wires',coalesce((select jsonb_agg(jsonb_build_object(
      'id',w.id,'diameter_mm',w.diameter_mm,'awg',w.awg,'wire_type',w.wire_type,'warehouse_item_id',w.warehouse_item_id,
      'warehouse_code',wi.item_code,'warehouse_name',wi.item_name_fa,'unit',wi.unit,'current_qty',coalesce(s.current_qty,0),
      'available_qty',coalesce(s.available_for_sale_qty,0),'mapped',w.warehouse_item_id is not null,
      'unit_valid',(w.warehouse_item_id is not null and coalesce(wi.is_active,false) and lower(trim(wi.unit)) in ('گرم','g','gr','gram','grams')),
      'priced',coalesce(p.current_cost_rial,0)>0,
      'calculable',(w.warehouse_item_id is not null and coalesce(wi.is_active,false) and lower(trim(wi.unit)) in ('گرم','g','gr','gram','grams') and coalesce(p.current_cost_rial,0)>0)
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

revoke all on function public.fn_calculator_get_catalog() from public,anon;
grant execute on function public.fn_calculator_get_catalog() to authenticated;

-- ۴) تنظیمات محرمانهٔ مدیر: وضعیت هر دو نوع هم برگردد
create or replace function public.fn_calculator_get_admin_settings()
returns jsonb language plpgsql stable security definer set search_path=public,calculator as $$
begin
  if not public.is_admin() then raise exception 'دسترسی به تنظیمات محرمانه فقط برای مدیر مجاز است'; end if;
  return jsonb_build_object(
    'transformer_formula',(select jsonb_build_object('id',id,'version_code',version_code,'engine_version',engine_version,'config',config,'calibration_notes',calibration_notes,'published_at',published_at) from calculator.formula_versions where calculator_type='transformer' and status='internal_active' limit 1),
    'board_formula',(select jsonb_build_object('id',id,'version_code',version_code,'engine_version',engine_version,'config',config,'calibration_notes',calibration_notes,'published_at',published_at) from calculator.formula_versions where calculator_type='board' and status='internal_active' limit 1),
    'public_quote_enabled',coalesce((select (value#>>'{}')::boolean from calculator.settings where key='public_quote_enabled'),false),
    'public_quote_calibrated',coalesce((select (value#>>'{}')::boolean from calculator.settings where key='public_quote_calibrated'),false),
    'public_board_enabled',coalesce((select (value#>>'{}')::boolean from calculator.settings where key='public_board_enabled'),false),
    'public_board_calibrated',coalesce((select (value#>>'{}')::boolean from calculator.settings where key='public_board_calibrated'),false)
  );
end $$;

revoke all on function public.fn_calculator_get_admin_settings() from public,anon;
grant execute on function public.fn_calculator_get_admin_settings() to authenticated;

commit;
