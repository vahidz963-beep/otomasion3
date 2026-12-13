-- Migration 163: ماژول دارایی‌های ثابت (ماشین‌آلات، نقلیه، اثاثه)
-- استاندارد حسابداری ایران (شماره ۱۱):
--  * بهای تمام‌شده = خرید + حمل + نصب + تست (همهٔ مخارج تا بهره‌برداری)
--  * استهلاک خط مستقیم از تاریخ بهره‌برداری: (cost − salvage) ÷ عمر مفید
--  * سقف استهلاک انباشته = cost − salvage؛ استهلاک هزینهٔ غیرنقدی است
--  * اصلاح کلی (capex) به اصل دارایی اضافه و استهلاک آینده بازمحاسبه می‌شود
-- حساب‌های جدید با همان الگوی mig 129 (سرمایه‌گذاری‌ها) به کدینگ اضافه می‌شوند.

insert into public.finance_accounts (code, name_fa, name_en, account_type, is_system) values
  ('1500', 'دارایی ثابت — ماشین‌آلات و تجهیزات', 'Fixed Assets — Machinery', 'asset', true),
  ('1510', 'دارایی ثابت — وسایل نقلیه', 'Fixed Assets — Vehicles', 'asset', true),
  ('1520', 'دارایی ثابت — اثاثه و تجهیزات اداری', 'Fixed Assets — Office Equipment', 'asset', true),
  ('1550', 'استهلاک انباشته دارایی ثابت', 'Accumulated Depreciation', 'asset', true),
  ('4800', 'سود/زیان فروش دارایی ثابت', 'Gain/Loss on Asset Disposal', 'revenue', true),
  ('6400', 'هزینه استهلاک', 'Depreciation Expense', 'expense', true)
on conflict (code) do update set name_fa = excluded.name_fa, is_system = true;

create sequence if not exists public.finance_fixed_asset_code_seq;

create table if not exists public.finance_fixed_assets (
  id uuid primary key default gen_random_uuid(),
  asset_code text unique,
  title_fa text not null,
  category text not null default 'machinery' check (category in ('machinery','vehicle','office','other')),
  acquisition_mode text not null default 'paid_purchase' check (acquisition_mode in ('paid_purchase','existing_asset')),
  acquisition_date date not null,
  in_service_date date not null,
  cost_rial numeric(20,2) not null default 0 check (cost_rial >= 0),
  accumulated_opening_rial numeric(20,2) not null default 0 check (accumulated_opening_rial >= 0),
  salvage_rial numeric(20,2) not null default 0 check (salvage_rial >= 0),
  useful_life_months int not null check (useful_life_months > 0),
  status text not null default 'active' check (status in ('active','sold','scrapped')),
  location text,
  notes text,
  idempotency_key text unique,
  payment_id uuid,
  journal_entry_id uuid,
  sale_date date,
  sale_amount_rial numeric(20,2),
  sale_account_id uuid,
  sale_journal_entry_id uuid,
  gain_loss_rial numeric(20,2),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.finance_asset_depreciations (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid not null references public.finance_fixed_assets(id),
  period_month date not null,
  amount_rial numeric(20,2) not null check (amount_rial > 0),
  journal_entry_id uuid,
  run_at timestamptz not null default now(),
  created_by uuid,
  unique (asset_id, period_month)
);

create index if not exists idx_asset_depr_asset on public.finance_asset_depreciations(asset_id, period_month);

create or replace function public.fn_asset_assert_account(p_account_kind text, p_account_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  if p_account_kind not in ('bank','cashbox') or p_account_id is null then
    raise exception 'حساب بانک/صندوق انتخاب نشده است';
  end if;
  if p_account_kind = 'bank' then
    if not exists(select 1 from public.finance_bank_accounts where id = p_account_id) then
      raise exception 'حساب بانک معتبر نیست';
    end if;
    return public.fn_finance_account_id('1010');
  end if;
  if not exists(select 1 from public.finance_cashboxes where id = p_account_id) then
    raise exception 'صندوق معتبر نیست';
  end if;
  return public.fn_finance_account_id('1000');
end $$;

create or replace function public.fn_asset_category_account(p_category text)
returns uuid language sql stable as $$
  select public.fn_finance_account_id(case p_category
    when 'vehicle' then '1510'
    when 'office' then '1520'
    else '1500' end)
$$;

create or replace function public.fn_create_fixed_asset(
  p_title_fa text,
  p_category text,
  p_acquisition_mode text,
  p_acquisition_date date,
  p_in_service_date date,
  p_cost_rial numeric,
  p_useful_life_months int,
  p_accumulated_opening_rial numeric default 0,
  p_salvage_rial numeric default 0,
  p_account_kind text default null,
  p_account_id uuid default null,
  p_location text default null,
  p_notes text default null,
  p_idempotency_key text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid := auth.uid();
  v_mode text := coalesce(nullif(trim(coalesce(p_acquisition_mode,'')),''),'paid_purchase');
  v_cost numeric := round(coalesce(p_cost_rial,0),2);
  v_opening numeric := round(coalesce(p_accumulated_opening_rial,0),2);
  v_salvage numeric := round(coalesce(p_salvage_rial,0),2);
  v_journal uuid := gen_random_uuid();
  v_payment uuid;
  v_cash uuid;
  v_asset uuid;
  v_existing record;
begin
  if coalesce(auth.role(),'') <> 'service_role' and not public.has_role(array['admin','accountant']) then
    raise exception 'دسترسی ثبت دارایی ثابت را ندارید';
  end if;
  if nullif(trim(coalesce(p_title_fa,'')),'') is null then raise exception 'عنوان دارایی الزامی است'; end if;
  if p_category not in ('machinery','vehicle','office','other') then raise exception 'دستهٔ دارایی نامعتبر است'; end if;
  if v_mode not in ('paid_purchase','existing_asset') then raise exception 'روش ثبت دارایی نامعتبر است'; end if;
  if v_mode = 'paid_purchase' and v_cost <= 0 then raise exception 'بهای تمام‌شدهٔ دارایی باید بیشتر از صفر باشد'; end if;
  if v_cost < 0 or v_opening < 0 or v_salvage < 0 then raise exception 'مبالغ دارایی نمی‌توانند منفی باشند'; end if;
  if v_cost > 0 and v_salvage >= v_cost then raise exception 'ارزش اسقاط باید کمتر از بهای تمام‌شده باشد'; end if;
  if v_opening > v_cost then raise exception 'استهلاک انباشتهٔ افتتاحیه نمی‌تواند از بهای تمام‌شده بیشتر باشد'; end if;
  if coalesce(p_useful_life_months,0) <= 0 then raise exception 'عمر مفید باید بیشتر از صفر باشد'; end if;
  if v_mode = 'paid_purchase' then
    v_cash := public.fn_asset_assert_account(p_account_kind, p_account_id);
  end if;

  if nullif(trim(coalesce(p_idempotency_key,'')),'') is not null then
    select id, asset_code into v_existing from public.finance_fixed_assets where idempotency_key = trim(p_idempotency_key);
    if found then
      return jsonb_build_object('asset_id', v_existing.id, 'asset_code', v_existing.asset_code, 'idempotent', true);
    end if;
  end if;

  insert into public.finance_fixed_assets (
    asset_code, title_fa, category, acquisition_mode, acquisition_date, in_service_date,
    cost_rial, accumulated_opening_rial, salvage_rial, useful_life_months,
    location, notes, idempotency_key, payment_id, journal_entry_id, created_by
  ) values (
    'FA-' || lpad(nextval('public.finance_fixed_asset_code_seq')::text, 4, '0'),
    trim(p_title_fa), p_category, v_mode,
    coalesce(p_acquisition_date, current_date),
    coalesce(p_in_service_date, coalesce(p_acquisition_date, current_date)),
    v_cost, v_opening, v_salvage, p_useful_life_months,
    nullif(trim(coalesce(p_location,'')),''), nullif(trim(coalesce(p_notes,'')),''),
    nullif(trim(coalesce(p_idempotency_key,'')),''), null, null, v_actor
  ) returning id into v_asset;

  if v_mode = 'paid_purchase' then
    v_payment := gen_random_uuid();
    insert into public.finance_payments (
      id, payment_number, direction, method, status, payment_date, amount, currency,
      bank_account_id, cashbox_id, source_module, source_record_id, description, created_by
    ) values (
      v_payment, null, 'payment',
      case when p_account_kind = 'cashbox' then 'cash'::public.finance_payment_method else 'bank_transfer'::public.finance_payment_method end,
      'confirmed', coalesce(p_acquisition_date, current_date), v_cost, 'IRR',
      case when p_account_kind = 'bank' then p_account_id end,
      case when p_account_kind = 'cashbox' then p_account_id end,
      'accounting', v_asset, 'خرید دارایی ثابت: ' || trim(p_title_fa), v_actor
    );
    insert into public.finance_journal_entries (
      id, entry_number, status, entry_date, description, source_module, source_id,
      related_payment_id, created_by, posted_by, posted_at
    ) values (
      v_journal, null, 'posted', coalesce(p_acquisition_date, current_date),
      'خرید دارایی ثابت: ' || trim(p_title_fa), 'accounting', v_asset, v_payment, v_actor, v_actor, now()
    );
    insert into public.finance_journal_lines (entry_id, account_id, debit_amount, description)
    values (v_journal, public.fn_asset_category_account(p_category), v_cost, 'بهای تمام‌شدهٔ دارایی ثابت');
    insert into public.finance_journal_lines (entry_id, account_id, credit_amount, description)
    values (v_journal, v_cash, v_cost, 'پرداخت بهای دارایی ثابت');
  else
    insert into public.finance_journal_entries (
      id, entry_number, status, entry_date, description, source_module, source_id,
      related_payment_id, created_by, posted_by, posted_at
    ) values (
      v_journal, null, 'posted', coalesce(p_acquisition_date, current_date),
      'ثبت دارایی از قبل موجود: ' || trim(p_title_fa), 'accounting', v_asset, null, v_actor, v_actor, now()
    );
    if v_cost > 0 then
      insert into public.finance_journal_lines (entry_id, account_id, debit_amount, description)
      values (v_journal, public.fn_asset_category_account(p_category), v_cost, 'ارزش مبنای دارایی از قبل موجود');
      insert into public.finance_journal_lines (entry_id, account_id, credit_amount, description)
      values (v_journal, public.fn_finance_account_id('3000'), v_cost, 'تعدیل افتتاحیهٔ دارایی موجود؛ بدون گردش نقدی');
    else
      delete from public.finance_journal_entries where id = v_journal;
      v_journal := null;
    end if;
  end if;

  if v_journal is not null and not public.fn_finance_assert_journal_balanced(v_journal) then
    raise exception 'سند حسابداری ثبت دارایی ثابت تراز نیست';
  end if;

  update public.finance_fixed_assets set payment_id = v_payment, journal_entry_id = v_journal where id = v_asset;

  return jsonb_build_object('asset_id', v_asset, 'asset_code',
    (select asset_code from public.finance_fixed_assets where id = v_asset),
    'payment_id', v_payment, 'journal_entry_id', v_journal, 'idempotent', false);
end $$;

create or replace function public.fn_add_fixed_asset_capex(
  p_asset_id uuid,
  p_amount_rial numeric,
  p_spent_date date,
  p_account_kind text,
  p_account_id uuid,
  p_notes text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid := auth.uid();
  v_amount numeric := round(coalesce(p_amount_rial,0),2);
  v_cash uuid;
  v_journal uuid := gen_random_uuid();
  v_asset record;
begin
  if coalesce(auth.role(),'') <> 'service_role' and not public.has_role(array['admin','accountant']) then
    raise exception 'دسترسی اصلاح کلی دارایی را ندارید';
  end if;
  select * into v_asset from public.finance_fixed_assets where id = p_asset_id and status = 'active';
  if not found then raise exception 'دارایی فعال یافت نشد'; end if;
  if v_amount <= 0 then raise exception 'مبلغ اصلاح کلی باید بیشتر از صفر باشد'; end if;
  v_cash := public.fn_asset_assert_account(p_account_kind, p_account_id);

  insert into public.finance_payments (
    id, payment_number, direction, method, status, payment_date, amount, currency,
    bank_account_id, cashbox_id, source_module, source_record_id, description, created_by
  ) values (
    gen_random_uuid(), null, 'payment',
    case when p_account_kind = 'cashbox' then 'cash'::public.finance_payment_method else 'bank_transfer'::public.finance_payment_method end,
    'confirmed', coalesce(p_spent_date, current_date), v_amount, 'IRR',
    case when p_account_kind = 'bank' then p_account_id end,
    case when p_account_kind = 'cashbox' then p_account_id end,
    'accounting', p_asset_id, 'اصلاح کلی دارایی: ' || v_asset.title_fa, v_actor
  );
  insert into public.finance_journal_entries (
    id, entry_number, status, entry_date, description, source_module, source_id, created_by, posted_by, posted_at
  ) values (
    v_journal, null, 'posted', coalesce(p_spent_date, current_date),
    'اصلاح کلی دارایی: ' || v_asset.title_fa, 'accounting', p_asset_id, v_actor, v_actor, now()
  );
  insert into public.finance_journal_lines (entry_id, account_id, debit_amount, description)
  values (v_journal, public.fn_asset_category_account(v_asset.category), v_amount, 'مخارج سرمایه‌ای — افزایش بهای تمام‌شده');
  insert into public.finance_journal_lines (entry_id, account_id, credit_amount, description)
  values (v_journal, v_cash, v_amount, 'پرداخت مخارج اصلاح کلی');

  if not public.fn_finance_assert_journal_balanced(v_journal) then
    raise exception 'سند اصلاح کلی تراز نیست';
  end if;

  update public.finance_fixed_assets
  set cost_rial = cost_rial + v_amount, updated_at = now()
  where id = p_asset_id;

  return jsonb_build_object('asset_id', p_asset_id, 'new_cost', v_asset.cost_rial + v_amount, 'journal_entry_id', v_journal);
end $$;

create or replace function public.fn_run_asset_depreciation(p_period date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid := auth.uid();
  v_period date := date_trunc('month', coalesce(p_period, current_date))::date;
  v_entry_date date := (v_period + interval '1 month - 1 day')::date;
  v_entry uuid;
  v_total numeric := 0;
  v_created int := 0;
  v_skipped int := 0;
  v_row record;
  v_amount numeric;
begin
  if coalesce(auth.role(),'') <> 'service_role' and not public.has_role(array['admin','accountant']) then
    raise exception 'دسترسی اجرای استهلاک را ندارید';
  end if;
  if exists(
    select 1 from public.finance_fiscal_years fy
    where fy.is_closed and v_period >= fy.start_date and v_period <= fy.end_date
  ) then
    raise exception 'سال مالی این دوره بسته است؛ استهلاک قابل ثبت نیست';
  end if;

  for v_row in
    select a.*,
      (coalesce(a.accumulated_opening_rial,0) + coalesce((
        select sum(d.amount_rial) from public.finance_asset_depreciations d
        where d.asset_id = a.id and d.period_month < v_period
      ),0)) as accumulated_before
    from public.finance_fixed_assets a
    where a.status = 'active'
      and a.in_service_date <= v_entry_date
      and a.cost_rial > a.salvage_rial
      and coalesce(a.useful_life_months, 0) > 0
      and a.in_service_date < v_period + interval '1 month'
    order by a.asset_code
  loop
    if exists(select 1 from public.finance_asset_depreciations d where d.asset_id = v_row.id and d.period_month = v_period) then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    v_amount := least(
      round((v_row.cost_rial - v_row.salvage_rial) / v_row.useful_life_months, 2),
      v_row.cost_rial - v_row.salvage_rial - v_row.accumulated_before
    );
    if v_amount is null or v_amount <= 0 then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    insert into public.finance_asset_depreciations (asset_id, period_month, amount_rial, journal_entry_id, created_by)
    values (v_row.id, v_period, v_amount, null, v_actor);
    v_total := v_total + v_amount;
    v_created := v_created + 1;
  end loop;

  if v_created > 0 then
    v_entry := gen_random_uuid();
    insert into public.finance_journal_entries (
      id, entry_number, status, entry_date, description, source_module, source_id, created_by, posted_by, posted_at
    ) values (
      v_entry, null, 'posted', v_entry_date,
      'استهلاک دارایی‌های ثابت دورهٔ ' || to_char(v_period, 'YYYY-MM'), 'accounting', v_entry, v_actor, v_actor, now()
    );
    insert into public.finance_journal_lines (entry_id, account_id, debit_amount, description)
    values (v_entry, public.fn_finance_account_id('6400'), v_total, 'استهلاک دارایی‌های ثابت دورهٔ ' || to_char(v_period, 'YYYY-MM'));
    insert into public.finance_journal_lines (entry_id, account_id, credit_amount, description)
    values (v_entry, public.fn_finance_account_id('1550'), v_total, 'استهلاک انباشتهٔ دارایی‌های ثابت دورهٔ ' || to_char(v_period, 'YYYY-MM'));
    update public.finance_asset_depreciations
    set journal_entry_id = v_entry
    where period_month = v_period and journal_entry_id is null;
    if not public.fn_finance_assert_journal_balanced(v_entry) then
      raise exception 'سند استهلاک تراز نیست';
    end if;
  end if;

  return jsonb_build_object('period', to_char(v_period, 'YYYY-MM'), 'created_assets', v_created,
    'skipped_assets', v_skipped, 'total_amount', round(v_total,2), 'journal_entry_id', case when v_created>0 then v_entry end);
end $$;

create or replace function public.fn_sell_fixed_asset(
  p_asset_id uuid,
  p_sale_date date,
  p_sale_amount_rial numeric,
  p_account_kind text,
  p_account_id uuid,
  p_notes text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid := auth.uid();
  v_asset record;
  v_sale numeric := round(coalesce(p_sale_amount_rial,0),2);
  v_acc numeric;
  v_book numeric;
  v_gain numeric;
  v_cash uuid;
  v_journal uuid := gen_random_uuid();
begin
  if coalesce(auth.role(),'') <> 'service_role' and not public.has_role(array['admin','accountant']) then
    raise exception 'دسترسی فروش دارایی را ندارید';
  end if;
  select * into v_asset from public.finance_fixed_assets where id = p_asset_id and status = 'active';
  if not found then raise exception 'دارایی فعال یافت نشد'; end if;
  if v_sale < 0 then raise exception 'مبلغ فروش نمی‌تواند منفی باشد'; end if;
  if coalesce(p_sale_date, current_date) < v_asset.in_service_date then raise exception 'تاریخ فروش نمی‌تواند قبل از بهره‌برداری باشد'; end if;

  v_acc := coalesce(v_asset.accumulated_opening_rial,0) + coalesce((
    select sum(d.amount_rial) from public.finance_asset_depreciations d where d.asset_id = v_asset.id
  ),0);
  v_book := v_asset.cost_rial - v_acc;
  v_gain := round(v_sale - v_book, 2);
  v_cash := public.fn_asset_assert_account(p_account_kind, p_account_id);

  insert into public.finance_journal_entries (
    id, entry_number, status, entry_date, description, source_module, source_id, created_by, posted_by, posted_at
  ) values (
    v_journal, null, 'posted', coalesce(p_sale_date, current_date),
    'فروش دارایی ثابت: ' || v_asset.title_fa, 'accounting', p_asset_id, v_actor, v_actor, now()
  );
  if v_sale > 0 then
    insert into public.finance_journal_lines (entry_id, account_id, debit_amount, description)
    values (v_journal, v_cash, v_sale, 'وجه فروش دارایی');
  end if;
  if v_acc > 0 then
    insert into public.finance_journal_lines (entry_id, account_id, debit_amount, description)
    values (v_journal, public.fn_finance_account_id('1550'), v_acc, 'حذف استهلاک انباشته هنگام فروش');
  end if;
  if v_gain < 0 then
    insert into public.finance_journal_lines (entry_id, account_id, debit_amount, description)
    values (v_journal, public.fn_finance_account_id('4800'), -v_gain, 'زیان فروش دارایی ثابت');
  end if;
  insert into public.finance_journal_lines (entry_id, account_id, credit_amount, description)
  values (v_journal, public.fn_asset_category_account(v_asset.category), v_asset.cost_rial, 'حذف بهای تمام‌شدهٔ دارایی');
  if v_gain > 0 then
    insert into public.finance_journal_lines (entry_id, account_id, credit_amount, description)
    values (v_journal, public.fn_finance_account_id('4800'), v_gain, 'سود فروش دارایی ثابت');
  end if;

  if not public.fn_finance_assert_journal_balanced(v_journal) then
    raise exception 'سند فروش دارایی تراز نیست';
  end if;

  if v_sale > 0 then
    insert into public.finance_payments (
      id, payment_number, direction, method, status, payment_date, amount, currency,
      bank_account_id, cashbox_id, source_module, source_record_id, description, created_by
    ) values (
      gen_random_uuid(), null, 'receipt',
      case when p_account_kind = 'cashbox' then 'cash'::public.finance_payment_method else 'bank_transfer'::public.finance_payment_method end,
      'confirmed', coalesce(p_sale_date, current_date), v_sale, 'IRR',
      case when p_account_kind = 'bank' then p_account_id end,
      case when p_account_kind = 'cashbox' then p_account_id end,
      'accounting', p_asset_id, 'وجه فروش دارایی: ' || v_asset.title_fa, v_actor
    );
  end if;

  update public.finance_fixed_assets
  set status = 'sold', sale_date = coalesce(p_sale_date, current_date), sale_amount_rial = v_sale,
      sale_account_id = p_account_id, sale_journal_entry_id = v_journal, gain_loss_rial = v_gain,
      notes = coalesce(nullif(trim(coalesce(p_notes,'')),''), notes), updated_at = now()
  where id = p_asset_id;

  return jsonb_build_object('asset_id', p_asset_id, 'accumulated', round(v_acc,2), 'book_value', round(v_book,2),
    'sale_amount', v_sale, 'gain_loss', v_gain, 'journal_entry_id', v_journal);
end $$;

drop view if exists public.v_fixed_assets_overview;
create view public.v_fixed_assets_overview
with (security_invoker = true)
as
select
  a.id, a.asset_code, a.title_fa, a.category, a.acquisition_mode,
  a.acquisition_date, a.in_service_date, a.cost_rial,
  a.accumulated_opening_rial,
  coalesce((select sum(d.amount_rial) from public.finance_asset_depreciations d where d.asset_id = a.id),0) as accumulated_run_rial,
  a.salvage_rial, a.useful_life_months, a.status, a.location, a.notes,
  a.payment_id, a.journal_entry_id, a.sale_date, a.sale_amount_rial, a.gain_loss_rial,
  round(a.cost_rial - a.accumulated_opening_rial
    - coalesce((select sum(d.amount_rial) from public.finance_asset_depreciations d where d.asset_id = a.id),0), 2) as book_value_rial,
  round((a.cost_rial - a.salvage_rial) / nullif(a.useful_life_months, 0), 2) as monthly_depreciation_rial,
  (select max(d.period_month) from public.finance_asset_depreciations d where d.asset_id = a.id) as last_depreciation_period,
  a.created_at
from public.finance_fixed_assets a;

grant select on public.v_fixed_assets_overview to authenticated;
grant execute on function public.fn_create_fixed_asset(text,text,text,date,date,numeric,int,numeric,numeric,text,uuid,text,text,text) to authenticated;
grant execute on function public.fn_add_fixed_asset_capex(uuid,numeric,date,text,uuid,text) to authenticated;
grant execute on function public.fn_run_asset_depreciation(date) to authenticated;
grant execute on function public.fn_sell_fixed_asset(uuid,date,numeric,text,uuid,text) to authenticated;
grant usage on sequence public.finance_fixed_asset_code_seq to authenticated;
notify pgrst, 'reload schema';
