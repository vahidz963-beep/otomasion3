-- Migration 158: transfer-integrity ledger views + copper/tin formula pricing + engine 1.3.0
-- (1) v_finance_payment_ledger — restore the destination-side receipt row of
--     every confirmed account_transfer (dropped by migrations 133/153 rewrites;
--     root cause of "only the withdrawal side sits in the cashflow ledger").
--     Column contract of migration 153 is preserved; running balance is
--     recomputed over the combined rows.
-- (2) v_finance_account_turnover — destination accounts receive transfer
--     receipts; source accounts keep counting them as payments (fixes
--     "the deposit never lands in the destination account balance").
-- (3) v_finance_dashboard — internal transfers no longer inflate monthly costs.
-- (4) calculator formula: copper_price_per_g_rial (overrides every wire's
--     warehouse gram price), tin_grams_per_transformer x tin_price_per_g_rial
--     (falls back to flat solder_cost_rial when grams are zero), engine 1.3.0.
-- (5) engine fix shipped with 1.3.0: window occupancy now compares the real
--     build against the FULL window (packing factor no longer multiplies the
--     displayed fill by ~2.5x) and a missing tape item is a hard error.

drop view if exists public.v_finance_payment_ledger;
create or replace view public.v_finance_payment_ledger
with (security_invoker = true)
as
with base as (
select
  p.id,
  p.payment_number,
  p.payment_date,
  p.direction,
  p.method,
  p.status,
  p.party_id,
  fp.display_name as party_name,
  p.amount,
  p.currency,
  p.bank_account_id,
  ba.account_name as bank_account_name,
  p.cashbox_id,
  cb.name as cashbox_name,
  p.transfer_to_bank_account_id,
  dest.account_name as transfer_to_account_name,
  p.related_order_id,
  o.order_code,
  p.description,
  p.source_module,
  p.source_record_id,
  p.created_at,
  case when p.bank_account_id is not null then 'bank'
       when p.cashbox_id is not null then 'cashbox'
       else 'unassigned' end as account_kind,
  coalesce(p.bank_account_id, p.cashbox_id) as account_id,
  case when p.bank_account_id is not null then ba.account_name
       when p.cashbox_id is not null then cb.name
       else 'بدون حساب' end as account_name,
  case when p.direction = 'receipt' and p.status = 'confirmed' then p.amount else 0 end as receipt_amount,
  case when p.direction = 'payment' and p.status = 'confirmed' then p.amount else 0 end as payment_amount,
  case when p.status <> 'confirmed' then 0
       when p.direction = 'receipt' then p.amount
       when p.direction = 'payment' then -p.amount
       else 0 end as signed_amount,
  case when p.bank_account_id is not null then coalesce(ba.bank_name, 'بانک')
       when p.cashbox_id is not null then 'صندوق'
       else 'بدون حساب' end as bank_name,
  je.journal_entry_id,
  je.journal_entry_number
from public.finance_payments p
left join public.finance_parties fp on fp.id = p.party_id
left join public.finance_bank_accounts ba on ba.id = p.bank_account_id
left join public.finance_cashboxes cb on cb.id = p.cashbox_id
left join public.finance_bank_accounts dest on dest.id = p.transfer_to_bank_account_id
left join public.orders o on o.id = p.related_order_id
left join lateral (
  select e.id as journal_entry_id, e.entry_number as journal_entry_number
  from public.finance_journal_entries e
  where e.related_payment_id = p.id and e.status = 'posted'
  order by e.created_at desc
  limit 1
) je on true
  where p.method <> 'direct_expense_offset'
), combined as (
  select * from base
union all
select
  gen_random_uuid() as id,
  ('TR-DEST-' || right(replace(p.id::text, '-', ''), 8)) as payment_number,
  p.payment_date,
  'receipt'::public.finance_payment_direction as direction,
  'bank_transfer'::public.finance_payment_method as method,
  'confirmed'::public.finance_payment_status as status,
  null::uuid as party_id,
  null::text as party_name,
  p.amount,
  p.currency,
  null::uuid as bank_account_id,
  null::text as bank_account_name,
  null::uuid as cashbox_id,
  null::text as cashbox_name,
  dest.id as transfer_to_bank_account_id,
  dest.account_name as transfer_to_account_name,
  null::uuid as related_order_id,
  null::text as order_code,
  ('واریز انتقال بین بانکی از ' || coalesce(src.account_name, 'حساب مبدأ')) as description,
  'accounting'::text as source_module,
  p.id as source_record_id,
  p.created_at,
  'bank'::text as account_kind,
  dest.id as account_id,
  dest.account_name as account_name,
  p.amount as receipt_amount,
  0::numeric as payment_amount,
  p.amount as signed_amount,
  coalesce(dest.bank_name, 'بانک') as bank_name,
  null::uuid as journal_entry_id,
  null::text as journal_entry_number
from public.finance_payments p
join public.finance_bank_accounts dest on dest.id = p.transfer_to_bank_account_id
left join public.finance_bank_accounts src on src.id = p.bank_account_id
where p.method = 'account_transfer' and p.status = 'confirmed'
)
select
  c.id, c.payment_number, c.payment_date, c.direction, c.method, c.status, c.party_id, c.party_name,
  c.amount, c.currency, c.bank_account_id, c.bank_account_name, c.cashbox_id, c.cashbox_name,
  c.transfer_to_bank_account_id, c.transfer_to_account_name, c.related_order_id, c.order_code,
  c.description, c.source_module, c.source_record_id, c.created_at, c.account_kind, c.account_id, c.account_name,
  c.receipt_amount, c.payment_amount, c.signed_amount,
  sum(c.signed_amount) over(
    partition by c.account_id
    order by c.payment_date, c.created_at, c.id
    rows unbounded preceding
  ) as running_balance,
  c.bank_name, c.journal_entry_id, c.journal_entry_number
from combined c;

grant select on public.v_finance_payment_ledger to authenticated;

drop view if exists public.v_finance_account_turnover;
create or replace view public.v_finance_account_turnover
with (security_invoker = true)
as
select
  'bank'::text as account_kind,
  ba.id as account_id,
  ba.account_name,
  ba.bank_name,
  ba.account_number,
  ba.iban,
  ba.currency,
  ba.account_usage::text as account_usage,
  ba.opening_balance,
  coalesce(sum(case when p.direction = 'receipt' and p.status = 'confirmed' then p.amount when p.method = 'account_transfer' and p.status = 'confirmed' and p.transfer_to_bank_account_id = ba.id then p.amount else 0 end), 0) as total_receipts,
  coalesce(sum(case when p.direction = 'payment' and p.status = 'confirmed' and not (p.method = 'account_transfer' and p.transfer_to_bank_account_id = ba.id) then p.amount else 0 end), 0) as total_payments,
  ba.opening_balance
    + coalesce(sum(case when p.direction = 'receipt' and p.status = 'confirmed' then p.amount else 0 end), 0)
    - coalesce(sum(case when p.direction = 'payment' and p.status = 'confirmed' then p.amount else 0 end), 0) as current_balance,
  max(p.payment_date) as last_movement_date,
  ba.card_number,
  ba.branch_name,
  ba.account_holder_name,
  ba.notes,
  ba.is_active
from public.finance_bank_accounts ba
left join public.finance_payments p
  on (p.bank_account_id = ba.id or (p.method = 'account_transfer' and p.transfer_to_bank_account_id = ba.id))
 and p.method <> 'direct_expense_offset'
where ba.is_active is true
group by ba.id

union all

select
  'cashbox'::text as account_kind,
  cb.id as account_id,
  cb.name as account_name,
  'صندوق'::text as bank_name,
  null::text as account_number,
  null::text as iban,
  cb.currency,
  'cash'::text as account_usage,
  cb.opening_balance,
  coalesce(sum(case when p.direction = 'receipt' and p.status = 'confirmed' then p.amount else 0 end), 0) as total_receipts,
  coalesce(sum(case when p.direction = 'payment' and p.status = 'confirmed' then p.amount else 0 end), 0) as total_payments,
  cb.opening_balance
    + coalesce(sum(case when p.direction = 'receipt' and p.status = 'confirmed' then p.amount else 0 end), 0)
    - coalesce(sum(case when p.direction = 'payment' and p.status = 'confirmed' then p.amount else 0 end), 0) as current_balance,
  max(p.payment_date) as last_movement_date,
  null::text as card_number,
  null::text as branch_name,
  null::text as account_holder_name,
  null::text as notes,
  cb.is_active
from public.finance_cashboxes cb
left join public.finance_payments p
  on p.cashbox_id = cb.id
 and p.method <> 'direct_expense_offset'
where cb.is_active is true
group by cb.id;

grant select on public.v_finance_account_turnover to authenticated;


drop view if exists public.v_finance_dashboard;
create or replace view public.v_finance_dashboard
with (security_invoker = true)
as
with payment_month as (
  select
    coalesce(sum(amount) filter (
      where direction = 'receipt'
        and status = 'confirmed'
        and method <> 'direct_expense_offset'
        and payment_date >= date_trunc('month', current_date)::date
    ), 0) as month_receipts,
    coalesce(sum(amount) filter (
      where direction = 'payment'
        and status = 'confirmed'
        and method not in ('direct_expense_offset', 'account_transfer')
        and payment_date >= date_trunc('month', current_date)::date
    ), 0) as month_payments
  from public.finance_payments
), document_month as (
  select
    coalesce(sum(total_amount) filter (where document_type = 'sales_invoice' and issue_date >= date_trunc('month', current_date)::date and status not in ('draft','cancelled','void')), 0) as month_sales,
    coalesce(sum(total_amount) filter (where document_type in ('purchase_invoice','expense_invoice') and issue_date >= date_trunc('month', current_date)::date and status not in ('draft','cancelled','void')), 0) as month_doc_costs,
    coalesce(sum(balance_amount) filter (where document_type in ('sales_invoice','debit_note') and status in ('approved','sent','partially_paid')), 0) as receivable_total,
    coalesce(sum(balance_amount) filter (where document_type in ('purchase_invoice','expense_invoice','credit_note') and status in ('approved','sent','partially_paid')), 0) as payable_total,
    coalesce(sum(balance_amount) filter (where due_date < current_date and status in ('approved','sent','partially_paid')), 0) as overdue_total
  from public.finance_documents
), direct_month as (
  select coalesce(sum(l.amount) filter (
    where s.status = 'posted'
      and l.line_type = 'expense'
      and s.settlement_date >= date_trunc('month', current_date)::date
  ), 0) as month_direct_costs
  from public.finance_direct_expense_offsets s
  join public.finance_direct_expense_offset_lines l on l.settlement_id = s.id
)
select
  dm.receivable_total,
  dm.payable_total,
  dm.overdue_total,
  dm.month_sales,
  (dm.month_doc_costs + pm.month_payments + dx.month_direct_costs) as month_costs,
  (dm.month_sales + pm.month_receipts)
    - (dm.month_doc_costs + pm.month_payments + dx.month_direct_costs) as month_profit,
  (select count(*) from public.automation_referrals r where r.target_module = 'accounting' and r.status in ('open','in_progress')) as open_accounting_referrals,
  pm.month_receipts,
  pm.month_payments,
  dm.month_doc_costs,
  dx.month_direct_costs
from document_month dm
cross join payment_month pm
cross join direct_month dx;

grant select on public.v_finance_dashboard to authenticated;


-- ---------- (4) calculator formula: copper/tin keys + engine 1.3.0 ----------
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
    'copper_price_per_g_rial',coalesce((p_config->>'copper_price_per_g_rial')::numeric,0),
    'tin_grams_per_transformer',coalesce((p_config->>'tin_grams_per_transformer')::numeric,0),
    'tin_price_per_g_rial',coalesce((p_config->>'tin_price_per_g_rial')::numeric,0),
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
  values('transformer',trim(p_version_code),'internal_active','calculator-engine-1.3.0',v_config,nullif(trim(p_calibration_notes),''),auth.uid(),auth.uid(),now()) returning id into v_id;
  update calculator.settings set value='false'::jsonb,updated_by=auth.uid(),updated_at=now() where key in ('public_quote_enabled','public_quote_calibrated');
  perform calculator.log_event('formula_published','formula',v_id::text,jsonb_build_object('version_code',trim(p_version_code),'public_quote_disabled',true));
  return jsonb_build_object('id',v_id,'version_code',trim(p_version_code),'config',v_config);
end $$;

revoke all on function public.fn_calculator_publish_transformer_formula(text,jsonb,text) from public,anon;
grant execute on function public.fn_calculator_publish_transformer_formula(text,jsonb,text) to authenticated;

-- ---------- (5) backfill active formulas: new keys + engine 1.3.0 ----------
update calculator.formula_versions
set config = config || jsonb_build_object(
      'copper_price_per_g_rial', coalesce((config->>'copper_price_per_g_rial')::numeric, 0),
      'tin_grams_per_transformer', coalesce((config->>'tin_grams_per_transformer')::numeric, 0),
      'tin_price_per_g_rial', coalesce((config->>'tin_price_per_g_rial')::numeric, 0)
    ),
    engine_version = 'calculator-engine-1.3.0'
where calculator_type in ('transformer', 'board') and status = 'internal_active';

-- voucher contract of migration 153 must keep holding
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'v_finance_payment_ledger'
      and column_name in ('bank_name','journal_entry_id','journal_entry_number','running_balance')
  ) or (select count(*) from information_schema.columns
        where table_schema = 'public' and table_name = 'v_finance_payment_ledger'
          and column_name in ('bank_name','journal_entry_id','journal_entry_number','running_balance')) <> 4
  then
    raise exception 'v_finance_payment_ledger voucher contract is missing';
  end if;
end;
$$;

notify pgrst, 'reload schema';
