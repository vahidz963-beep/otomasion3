-- Migration 157: R&D warehouse — same warehouse, separate identity (user-approved plan).
-- (1) v_rnd_warehouse_overview — every warehouse item tagged as R&D (category='R&D'
--     or RD- code prefix) with live stock, reserved, rial pricing and R&D consumption.
-- (2) fn_rnd_save_warehouse_item — R&D (plus admin/warehouse) can create/edit R&D
--     items and post receipts; intake stays the SAME warehouse documents (no separate
--     flow) — the tag is the only thing that routes the item into the R&D store view.
-- (3) RLS: role 'rnd' may manage only R&D-tagged items directly.
-- (4) fn_set_warehouse_item_currency_price — role 'rnd' may price R&D-tagged items.

-- ---------- (1) R&D store view ----------
create or replace view public.v_rnd_warehouse_overview
with (security_invoker = true)
as
select
  s.item_id,
  s.item_code,
  s.item_name_fa,
  s.unit,
  s.category,
  s.location,
  s.current_qty,
  s.reserved_qty,
  (s.current_qty - s.reserved_qty) as available_qty,
  s.min_stock_threshold,
  s.is_low_stock,
  s.last_movement_at,
  p.current_cost_rial,
  p.current_sale_rial,
  coalesce(u.rnd_consumed_qty, 0) as rnd_consumed_qty
from public.v_warehouse_current_stock s
left join public.v_warehouse_currency_prices p on p.item_id = s.item_id
left join (
  select wt.item_id, sum(wt.quantity) as rnd_consumed_qty
  from public.warehouse_transactions wt
  where wt.transaction_type = 'issue' and wt.reference_type = 'rnd_project'
  group by wt.item_id
) u on u.item_id = s.item_id
where s.category = 'R&D' or s.item_code like 'RD-%';

grant select on public.v_rnd_warehouse_overview to authenticated;

create sequence if not exists public.rnd_item_code_seq;

-- ---------- (2) R&D item save / receipt ----------
create or replace function public.fn_rnd_save_warehouse_item(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_code text;
  v_name text;
  v_unit text;
  v_qty numeric;
begin
  if not public.has_role(array['admin', 'warehouse', 'rnd']) then
    raise exception 'دسترسی مدیریت کالاهای R&D ندارید';
  end if;

  v_id := nullif(p_payload->>'id', '')::uuid;
  v_name := nullif(trim(coalesce(p_payload->>'item_name_fa', '')), '');
  v_unit := nullif(trim(coalesce(p_payload->>'unit', '')), '');
  if v_unit is null then v_unit := 'عدد'; end if;
  if v_name is null then raise exception 'نام کالا الزامی است'; end if;

  if v_id is not null then
    if not exists (
      select 1 from public.warehouse_items
      where id = v_id and (category = 'R&D' or item_code like 'RD-%')
    ) then
      raise exception 'این کالا جزو کالاهای R&D نیست؛ از بخش انبار عمومی اقدام کنید';
    end if;
    update public.warehouse_items
    set item_name_fa = v_name,
        unit = v_unit,
        location = nullif(trim(coalesce(p_payload->>'location', '')), ''),
        min_stock_threshold = greatest(coalesce((p_payload->>'min_stock_threshold')::numeric, 0), 0)
    where id = v_id;
  else
    v_code := nullif(trim(coalesce(p_payload->>'item_code', '')), '');
    if v_code is null then
      loop
        v_code := 'RD-' || lpad(nextval('public.rnd_item_code_seq')::text, 4, '0');
        exit when not exists (select 1 from public.warehouse_items where item_code = v_code);
      end loop;
    elsif upper(left(v_code, 3)) <> 'RD-' then
      v_code := 'RD-' || v_code;
    end if;
    if exists (select 1 from public.warehouse_items where item_code = v_code) then
      raise exception 'کد کالا «%» قبلاً استفاده شده است', v_code;
    end if;
    insert into public.warehouse_items(
      item_code, item_name_fa, unit, category, location, min_stock_threshold,
      is_active, unit_price_estimate, price_currency
    ) values (
      v_code, v_name, v_unit, 'R&D',
      nullif(trim(coalesce(p_payload->>'location', '')), ''),
      greatest(coalesce((p_payload->>'min_stock_threshold')::numeric, 0), 0),
      true, 0, 'IRR'
    ) returning id into v_id;
  end if;

  -- قیمت ارزی اختیاری (یوان/دلار) — گارد داخل تابع قیمت، نقش rnd را فقط برای کالای R&D می‌پذیرد
  if upper(coalesce(p_payload->>'price_currency', '')) in ('USD', 'CNY')
     and coalesce((p_payload->>'base_cost_price')::numeric, -1) >= 0
     and coalesce((p_payload->>'base_sale_price')::numeric, -1) >= 0 then
    perform public.fn_set_warehouse_item_currency_price(
      v_id,
      upper(p_payload->>'price_currency'),
      (p_payload->>'base_cost_price')::numeric,
      (p_payload->>'base_sale_price')::numeric
    );
  end if;

  -- ورود موجودی: کالای جدید = موجودی اولیه؛ کالای موجود = رسید ورود (همان گردش رسمی انبار)
  v_qty := coalesce((p_payload->>'receive_qty')::numeric, 0);
  if v_id is not null and v_qty > 0 then
    insert into public.warehouse_transactions(
      item_id, transaction_type, quantity, reference_type, created_by, note
    ) values (
      v_id,
      'receipt'::public.warehouse_transaction_type,
      v_qty,
      'rnd_store',
      auth.uid(),
      'ورود کالای R&D' || coalesce(' — ' || nullif(trim(p_payload->>'receive_note'), ''), '')
    );
  end if;

  return jsonb_build_object('id', v_id, 'item_code', v_code);
end;
$$;

revoke all on function public.fn_rnd_save_warehouse_item(jsonb) from public, anon;
grant execute on function public.fn_rnd_save_warehouse_item(jsonb) to authenticated;

-- ---------- (3) RLS: نقش rnd فقط کالاهای R&D را مدیریت می‌کند ----------
drop policy if exists warehouse_items_rnd_write on public.warehouse_items;
create policy warehouse_items_rnd_write on public.warehouse_items
for all using (public.has_role(array['rnd']) and (category = 'R&D' or item_code like 'RD-%'))
with check (public.has_role(array['rnd']) and (category = 'R&D' or item_code like 'RD-%'));

-- ---------- (4) قیمت‌گذاری: نقش rnd فقط برای کالای R&D ----------

create or replace function public.fn_set_warehouse_item_currency_price(
  p_item_id uuid,
  p_currency text,
  p_base_cost numeric,
  p_base_sale numeric
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.warehouse_items%rowtype;
  v_rates public.warehouse_exchange_rates%rowtype;
  v_currency text := upper(trim(coalesce(p_currency, '')));
  v_rate numeric;
  v_cost_rial numeric;
  v_sale_rial numeric;
  v_effective_base_cost numeric;
  v_effective_base_sale numeric;
  v_margin_pct numeric;
  v_bom_cost_rial numeric;
  v_is_produced boolean := false;
  v_item_category text;
  v_item_code text;
begin
  select coalesce(category, ''), item_code
  into v_item_category, v_item_code
  from public.warehouse_items
  where id = p_item_id;

  if not public.has_role(array['admin','warehouse'])
     and not (public.has_role(array['rnd']) and (v_item_category = 'R&D' or v_item_code like 'RD-%')) then
    raise exception 'دسترسی تغییر قیمت ارزی کالا ندارید';
  end if;

  if v_currency not in ('USD', 'CNY') then
    raise exception 'ارز مبنا باید دلار یا یوان باشد';
  end if;

  if p_base_cost is null or p_base_sale is null or p_base_cost < 0 or p_base_sale < 0 then
    raise exception 'قیمت خرید و فروش باید عدد معتبر و نامنفی باشد';
  end if;

  select * into v_item
  from public.warehouse_items
  where id = p_item_id
  for update;

  if not found then raise exception 'کالا یافت نشد'; end if;

  select * into v_rates
  from public.warehouse_exchange_rates
  where id = true
  for update;

  if not found then raise exception 'نرخ ارز انبار تعریف نشده است'; end if;

  v_rate := case when v_currency = 'USD' then v_rates.usd_rial else v_rates.cny_rial end;
  if coalesce(v_rate, 0) <= 0 then raise exception 'نرخ ارز انتخاب‌شده معتبر نیست'; end if;

  v_is_produced := coalesce(v_item.category, '') = 'Finished';

  if v_is_produced then
    -- For produced goods the cost is authoritative from the latest usable BOM;
    -- users edit the profit percentage (represented by the submitted cost/sale
    -- ratio), not the manufacturing cost itself.
    select b.total_estimated_cost
    into v_bom_cost_rial
    from public.production_boms b
    where b.warehouse_item_id = p_item_id
      and b.status <> 'archived'
    order by (b.status = 'active') desc, b.updated_at desc, b.id desc
    limit 1;

    if not found or coalesce(v_bom_cost_rial, 0) <= 0 then
      raise exception 'برای قیمت‌گذاری محصول تولیدی ابتدا BOM معتبر و دارای هزینه ثبت کنید';
    end if;
    if coalesce(p_base_cost, 0) <= 0 or p_base_sale < p_base_cost then
      raise exception 'قیمت فروش محصول تولیدی باید برابر یا بیشتر از بهای BOM باشد';
    end if;

    v_margin_pct := round((p_base_sale / p_base_cost - 1) * 100, 6);
    v_cost_rial := public.fn_round_warehouse_price_rial(v_bom_cost_rial);
    v_sale_rial := public.fn_round_warehouse_price_rial(v_cost_rial * (1 + v_margin_pct / 100.0));
    v_effective_base_cost := round(v_cost_rial / v_rate, 6);
    v_effective_base_sale := round(v_sale_rial / v_rate, 6);
  else
    v_effective_base_cost := p_base_cost;
    v_effective_base_sale := p_base_sale;
    -- This column is authoritative only for BOM-priced produced goods. The
    -- regular-item margin remains derivable from its two base prices.
    v_margin_pct := null;
    v_cost_rial := public.fn_round_warehouse_price_rial(v_effective_base_cost * v_rate);
    v_sale_rial := public.fn_round_warehouse_price_rial(v_effective_base_sale * v_rate);
  end if;

  insert into public.warehouse_item_currency_price_history (
    item_id, action, old_currency, new_currency,
    old_base_cost, new_base_cost, old_base_sale, new_base_sale,
    old_cost_rial, new_cost_rial, old_sale_rial, new_sale_rial,
    usd_rial, cny_rial, changed_by
  ) values (
    p_item_id, case when v_is_produced then 'bom_profit_edit' else 'manual_edit' end,
    v_item.price_currency, v_currency,
    v_item.base_cost_price, v_effective_base_cost,
    v_item.base_sale_price, v_effective_base_sale,
    v_item.unit_price_estimate, v_cost_rial,
    v_item.unit_sale_price_estimate, v_sale_rial,
    v_rates.usd_rial, v_rates.cny_rial, auth.uid()
  );

  update public.warehouse_items
  set price_currency = v_currency,
      base_cost_price = v_effective_base_cost,
      base_sale_price = v_effective_base_sale,
      unit_price_estimate = v_cost_rial,
      unit_sale_price_estimate = v_sale_rial,
      pricing_margin_pct = v_margin_pct,
      pricing_updated_at = now(),
      pricing_updated_by = auth.uid(),
      updated_at = now()
  where id = p_item_id;

  perform public.fn_refresh_production_bom_currency_costs(p_item_id);

  return jsonb_build_object(
    'item_id', p_item_id,
    'price_currency', v_currency,
    'base_cost_price', v_effective_base_cost,
    'base_sale_price', v_effective_base_sale,
    'cost_rial', v_cost_rial,
    'sale_rial', v_sale_rial,
    'margin_pct', v_margin_pct,
    'pricing_source', case when v_is_produced then 'bom_plus_profit' else 'manual' end
  );
end;
$$;

notify pgrst, 'reload schema';
