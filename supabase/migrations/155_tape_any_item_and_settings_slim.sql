-- Migration 155: tape items definable like wires + slim tape settings.
-- (1) fn_calculator_save_tape — when the linked warehouse item has the wrong unit
--     (e.g. tapes registered as «عدد» before migration 149), auto-fix the unit to
--     «متر» as long as the item has never been issued (no 'issue' transactions);
--     otherwise raise a precise, actionable error. Defining a tape is now possible
--     against ANY warehouse item, exactly like wires.
-- (2) fn_calculator_publish_transformer_formula — drop secondary tape knobs from
--     the whitelist (mylar_tape_roll_length_m + legacy core_glue_* keys). The
--     engine keeps its built-in defaults (66m rolls); the settings UI exposes only
--     the important numbers and pricing stays a simple sum.

-- ---------- (1) tape save with safe unit auto-fix ----------
create or replace function public.fn_calculator_save_tape(p_payload jsonb,p_new_warehouse_item jsonb default null)
returns jsonb language plpgsql security definer set search_path=public,calculator as $$
declare v_id uuid; v_wh uuid; v_existing uuid;
begin
  perform public.fn_calculator_assert_role(array['admin','warehouse','production']);
  v_existing:=nullif(p_payload->>'id','')::uuid;
  if coalesce((p_payload->>'width_mm')::numeric,0)<=0 then raise exception 'عرض چسب (میلی‌متر) الزامی است'; end if;
  v_wh:=calculator.resolve_warehouse_item(nullif(p_payload->>'warehouse_item_id','')::uuid,p_new_warehouse_item,'نوار مایلار عرض '||(p_payload->>'width_mm')||' میلی‌متر','متر','Tape');
  if v_wh is not null then
    -- اصلاح خودکار واحد قلم‌های قدیمی که با واحد اشتباه (مثلاً «عدد») ثبت شده‌اند؛
    -- فقط تا وقتی هیچ مصرف (issue) نداشته‌اند تا تاریخچهٔ انبار معنای خود را از دست ندهد.
    update public.warehouse_items wi set unit='متر'
    where wi.id=v_wh
      and lower(trim(wi.unit)) not in ('متر','m','meter','meters')
      and not exists (select 1 from public.warehouse_transactions t where t.item_id=wi.id and t.transaction_type='issue');
    if exists(select 1 from public.warehouse_items where id=v_wh and lower(trim(unit)) not in ('متر','m','meter','meters')) then
      raise exception 'واحد قلم انبار چسب باید «متر» باشد؛ این قلم قبلاً مصرف (خروج) داشته است. ابتدا واحد قلم را در انبار اصلاح یا یک قلم تازه با واحد «متر» بسازید';
    end if;
  end if;
  insert into calculator.mylar_tapes(id,width_mm,warehouse_item_id,created_by,updated_by)
  values(coalesce(v_existing,gen_random_uuid()),(p_payload->>'width_mm')::numeric,v_wh,auth.uid(),auth.uid())
  on conflict(id) do update set width_mm=excluded.width_mm,warehouse_item_id=excluded.warehouse_item_id,updated_by=auth.uid()
  returning id into v_id;
  perform calculator.log_event(case when v_existing is null then 'component_created' else 'component_updated' end,'tape',v_id::text,jsonb_build_object('warehouse_item_id',v_wh,'width_mm',p_payload->>'width_mm'));
  return jsonb_build_object('id',v_id,'warehouse_item_id',v_wh);
end $$;

revoke all on function public.fn_calculator_save_tape(jsonb,jsonb) from public, anon;
grant execute on function public.fn_calculator_save_tape(jsonb,jsonb) to authenticated;

-- ---------- (2) slim formula whitelist ----------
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
    'insulation_wraps_per_layer',coalesce((p_config->>'insulation_wraps_per_layer')::numeric,3),
    'finishing_tape_wraps',coalesce((p_config->>'finishing_tape_wraps')::numeric,3),
    'core_tape_wraps',coalesce((p_config->>'core_tape_wraps')::numeric,2),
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
  if (v_config->>'insulation_wraps_per_layer')::numeric<0 or (v_config->>'finishing_tape_wraps')::numeric<0 then raise exception 'تعداد دور عایق نمی‌تواند منفی باشد'; end if;
  if (v_config->>'board_profit_percent')::numeric<0 then raise exception 'سود برد نمی‌تواند منفی باشد'; end if;
  if (v_config->>'board_price_rounding_rial')::numeric<1000 then raise exception 'گرد کردن قیمت برد باید حداقل ۱۰۰۰ ریال باشد'; end if;
  if exists(select 1 from jsonb_each_text(v_config-'show_internal_pricing_breakdown'-'mylar_tape_warehouse_item_id') x where x.value is not null and x.value::numeric<0) then raise exception 'مقادیر تنظیمات نمی‌توانند منفی باشند'; end if;
  update calculator.formula_versions set status='retired' where calculator_type='transformer' and status='internal_active';
  insert into calculator.formula_versions(calculator_type,version_code,status,engine_version,config,calibration_notes,created_by,published_by,published_at)
  values('transformer',trim(p_version_code),'internal_active','calculator-engine-1.2.0',v_config,nullif(trim(p_calibration_notes),''),auth.uid(),auth.uid(),now()) returning id into v_id;
  update calculator.settings set value='false'::jsonb,updated_by=auth.uid(),updated_at=now() where key in ('public_quote_enabled','public_quote_calibrated');
  perform calculator.log_event('formula_published','formula',v_id::text,jsonb_build_object('version_code',trim(p_version_code),'public_quote_disabled',true));
  return jsonb_build_object('id',v_id,'version_code',trim(p_version_code),'config',v_config);
end $$;

revoke all on function public.fn_calculator_publish_transformer_formula(text,jsonb,text) from public,anon;
grant execute on function public.fn_calculator_publish_transformer_formula(text,jsonb,text) to authenticated;
