-- Migration 167 — محاسبه‌گر طراحی برد نسخهٔ ۲
-- ۱) کلیدهای تنظیمات جدید (نرخ ساعت، ضریب ارزش طراحی، تحویل کامل دیتا، ساعت ویژگی‌ها، هندسه، BOM/مونتاژ)
-- ۲) حذف پله‌های قدیمی مساحت/توان/پیچیدگی از فرمول فعال (با فرمول جدید پوشش داده می‌شوند)
-- ۳) هم‌خوان‌سازی نسخهٔ موتور فرمول برد با calculator-engine-1.4.1
-- ۴) تابع عمومی دسته‌بندی سفارش‌های برد برای لیست اختصاصی اتوماسیون

begin;

-- ۱) فرمول فعال برد: نسخه موتور + حذف کلیدهای منسوخ + کلیدهای جدید
update calculator.formula_versions
set engine_version='calculator-engine-1.4.1',
    config = (config
      - 'board_base_design_rial' - 'board_area_cost_1_rial' - 'board_area_cost_2_rial' - 'board_area_cost_3_rial'
      - 'board_power_cost_1_rial' - 'board_power_cost_2_rial' - 'board_power_cost_3_rial'
      - 'board_extra_layer_rial' - 'board_complexity_medium_rial' - 'board_complexity_advanced_rial'
      - 'board_feature_isolation_rial' - 'board_feature_pfc_rial' - 'board_feature_digital_rial'
      - 'board_feature_communication_rial' - 'board_feature_protection_rial' - 'board_feature_emi_rial'
      - 'board_feature_thermal_rial')
      || jsonb_build_object(
        'board_rate_hour_rial',3500000,
        'board_value_factor',6,
        'board_light_design_factor',4,
        'board_full_data_multiplier',1.5,
        'board_prod_profit_percent',30,
        'board_base_hours',12,
        'board_power_hours_base',6,
        'board_power_hours_per_watt',0.05,
        'board_power_hours_max',90,
        'board_topo_non_isolated',0.8,
        'board_topo_isolated_small',1,
        'board_topo_isolated_medium',1.2,
        'board_topo_isolated_large',1.35,
        'board_input_hours_ac',14,
        'board_input_hours_dc',2,
        'board_input_hours_wide',4,
        'board_output_hours_per_extra',6,
        'board_output_hours_per_isolated',6,
        'board_output_hours_high_current',4,
        'board_high_current_a',10)
      || jsonb_build_object(
        'board_layout_area_divisor',50,
        'board_layout_multiplier',4,
        'board_layer_factors',jsonb_build_object('2',1,'4',1.6,'6',2.1,'8',2.6),
        'board_validation_factor',1.3,
        'board_risk_factor',1.15,
        'board_fixture_base_rial',30000000,
        'board_fixture_per_output_rial',4000000,
        'board_samples_count',3,
        'board_sample_bom_multiplier',1.15,
        'board_bom_fixed_rial',3000000,
        'board_bom_per_watt_rial',120000,
        'board_bom_non_isolated_factor',0.85,
        'board_bom_per_output',0.12,
        'board_assembly_fixed_rial',4000000,
        'board_assembly_per_component_rial',60000,
        'board_components_base',30,
        'board_components_per_watt',0.18,
        'board_components_per_output',12)
      || jsonb_build_object(
        'board_eta',jsonb_build_object('non_isolated',0.92,'isolated_le_100',0.85,'isolated_le_300',0.88,'isolated_gt_300',0.90),
        'board_area_iso_a',10,
        'board_area_iso_b',4.2,
        'board_area_noniso_a',7,
        'board_area_noniso_b',3.2,
        'board_area_power_exponent',0.62,
        'board_area_dc_factor',0.92,
        'board_area_pfc_factor',1.15,
        'board_area_per_output',0.08)
      || jsonb_build_object(
        'board_qty_tiers',jsonb_build_array(
          jsonb_build_object('min',1,'factor',1),
          jsonb_build_object('min',10,'factor',0.96),
          jsonb_build_object('min',50,'factor',0.9),
          jsonb_build_object('min',200,'factor',0.84),
          jsonb_build_object('min',1000,'factor',0.78)),
        'board_feature_hours',jsonb_build_object(
          'pfc',16,'sync',10,'digital',24,'comm',18,'protect',8,'input_ovp',6,'emi',12,
          'thermal',10,'cc_ctrl',10,'lownoise',14,'adj_vout',8,'multi_out',10,'battery',14,'display',8),
        'board_feature_components',jsonb_build_object(
          'pfc',25,'sync',12,'digital',18,'comm',14,'protect',10,'input_ovp',8,'emi',12,
          'thermal',8,'cc_ctrl',8,'lownoise',14,'adj_vout',8,'multi_out',12,'battery',16,'display',10),
        'board_unit_rounding_rial',500000
      )
where calculator_type='board' and status='internal_active';

-- اگر ردیف فعالی نبود، یک نسخه بساز (پس از Migration 142 معمولاً وجود دارد)
insert into calculator.formula_versions(calculator_type,version_code,status,engine_version,config,calibration_notes)
select 'board','board-v2-2026-09','internal_active','calculator-engine-1.4.1',
  jsonb_build_object('board_rate_hour_rial',3500000,'board_value_factor',6,'board_full_data_multiplier',1.5,'board_profit_percent',30,'board_prod_profit_percent',30,'board_price_rounding_rial',10000000,'board_unit_rounding_rial',500000),
  'نسخه دوم محاسبه‌گر برد (ساعت مهندسی + ضریب ارزش طراحی)'
where not exists (select 1 from calculator.formula_versions where calculator_type='board' and status='internal_active');

-- ۲) نشر فرمول برد: تعریف تابع اختصاصی (جدا از ترانس، تا تنظیمات ترانس دست نخورد)
create or replace function public.fn_calculator_publish_board_formula(p_version_code text, p_config jsonb, p_calibration_notes text default null)
returns jsonb language plpgsql security definer set search_path=public,calculator as $$
declare v_id uuid; v_config jsonb;
begin
  if not public.is_admin() then raise exception 'فقط مدیر می‌تواند نسخه فرمول برد را منتشر کند'; end if;
  if nullif(trim(p_version_code),'') is null then raise exception 'کد نسخه فرمول الزامی است'; end if;
  if (p_config->>'board_rate_hour_rial')::numeric < 0 then raise exception 'نرخ ساعت مهندسی نمی‌تواند منفی باشد'; end if;
  if (p_config->>'board_value_factor')::numeric < 1 then raise exception 'ضریب ارزش طراحی باید حداقل ۱ باشد'; end if;
  if (p_config->>'board_full_data_multiplier')::numeric < 1 then raise exception 'ضریب تحویل کامل دیتا باید حداقل ۱ باشد'; end if;
  if (p_config->>'board_price_rounding_rial')::numeric < 100000 then raise exception 'گرد کردن قیمت طراحی باید حداقل ۱۰۰٬۰۰۰ ریال باشد'; end if;
  if (p_config ? 'board_qty_tiers') then
    if jsonb_typeof(p_config->'board_qty_tiers') <> 'array' then raise exception 'پلهٔ تعداد باید آرایه باشد'; end if;
    if exists(select 1 from jsonb_array_elements(p_config->'board_qty_tiers') t
              where (t->>'min')::numeric < 1 or (t->>'factor')::numeric <= 0 or (t->>'factor')::numeric > 1) then
      raise exception 'پلهٔ تعداد نامعتبر است (min ≥ ۱ و ۰ < ضریب ≤ ۱)';
    end if;
  end if;
  v_config := p_config || jsonb_build_object('board_profit_percent',coalesce((p_config->>'board_profit_percent')::numeric,30));
  update calculator.formula_versions set status='retired' where calculator_type='board' and status='internal_active';
  insert into calculator.formula_versions(calculator_type,version_code,status,engine_version,config,calibration_notes,created_by,published_by,published_at)
  values('board',trim(p_version_code),'internal_active','calculator-engine-1.4.1',v_config,nullif(trim(p_calibration_notes),''),auth.uid(),auth.uid(),now())
  returning id into v_id;
  perform calculator.log_event('formula_published','formula',v_id::text,jsonb_build_object('calculator_type','board','version_code',trim(p_version_code)));
  return jsonb_build_object('id',v_id,'version_code',trim(p_version_code),'config',v_config);
end $$;

revoke all on function public.fn_calculator_publish_board_formula(text,jsonb,text) from public,anon;
grant execute on function public.fn_calculator_publish_board_formula(text,jsonb,text) to authenticated;

-- ۳) لیست اختصاصی سفارش‌های برد برای اتوماسیون
create or replace function public.fn_calculator_list_board_quotes(p_limit integer default 200)
returns jsonb language plpgsql stable security definer set search_path=public,calculator as $$
declare v_rows jsonb;
begin
  if not public.has_role(array['admin','sales','production','finance']) then
    raise exception 'دسترسی به سفارش‌های برد مجاز نیست';
  end if;
  select coalesce(jsonb_agg(row_to_json(t) order by t.created_at desc),'[]'::jsonb) into v_rows from (
    select q.id, q.public_code, q.ams_code, q.status, q.source, q.project_title,
           q.customer_name, q.customer_phone, q.order_id, q.created_at, q.expires_at,
           q.input_snapshot->>'delivery' as delivery,
           q.input_snapshot as inputs,
           q.engineering_snapshot->'hours' as hours,
           q.engineering_snapshot->'geometry' as geometry,
           q.pricing_snapshot->'design' as design,
           q.pricing_snapshot->'unit' as unit,
           q.public_result_snapshot->>'total_sale_rial' as total_sale_rial
    from calculator.quotes q
    where q.calculator_type='board'
    order by q.created_at desc
    limit greatest(1, least(coalesce(p_limit,200),1000))
  ) t;
  return jsonb_build_object('rows',v_rows,'count',jsonb_array_length(v_rows));
end $$;

revoke all on function public.fn_calculator_list_board_quotes(integer) from public,anon;
grant execute on function public.fn_calculator_list_board_quotes(integer) to authenticated;

commit;

-- ۴) تنظیمات محرمانه: نسخهٔ فعال فرمول برد هم در پاسخ داشبورد بیاید
create or replace function public.fn_calculator_get_admin_settings()
returns jsonb language plpgsql stable security definer set search_path=public,calculator as $$
declare v_result jsonb;
begin
  if not public.is_admin() then raise exception 'دسترسی به تنظیمات محرمانه فقط برای مدیر مجاز است'; end if;
  select jsonb_build_object(
    'transformer_formula',(select jsonb_build_object('id',id,'version_code',version_code,'engine_version',engine_version,'config',config,'calibration_notes',calibration_notes,'published_at',published_at) from calculator.formula_versions where calculator_type='transformer' and status='internal_active' limit 1),
    'board_formula',(select jsonb_build_object('id',id,'version_code',version_code,'engine_version',engine_version,'config',config,'calibration_notes',calibration_notes,'published_at',published_at) from calculator.formula_versions where calculator_type='board' and status='internal_active' limit 1),
    'settings',(select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) from calculator.settings)
  ) into v_result;
  return v_result;
end $$;

revoke all on function public.fn_calculator_get_admin_settings() from public,anon;
grant execute on function public.fn_calculator_get_admin_settings() to authenticated;
