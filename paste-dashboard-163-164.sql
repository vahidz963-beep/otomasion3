-- ============ اجرای این فایل = اجرای mig163 و mig164 پشت سر هم (دو اجرای جدا هم دقیقاً همین نتیجه را دارد) ============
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
-- =====================================================================
-- 164_LOAN_DISBURSEMENT_AND_INTEREST_SPLIT
-- واریز وجه وام: اتصال ثبت وام به دریافت/پرداخت و سند حسابداری اتمیک
--   Dr بانک/صندوق / Cr 2010 «وام‌ها و تسهیلات پرداختنی»
-- تفکیک سود قسط: بخش سود/کارمزد اقساطِ دارای interest/fee → 5100 «هزینهٔ مالی»
--
-- سازگاری کامل با وام‌های قدیمی:
--   * هیچ ردیف موجودِ finance_loans / finance_loan_installments / finance_payments
--     تغییر نمی‌کند؛ همهٔ ستون‌های جدید nullable هستند (NULL = «بدون ثبت واریز»، همان رفتار قبل).
--   * وام‌های قدیمی هیچ واریزی/سند جدیدی برایشان ساخته نمی‌شود؛ ثبت واریز قدیمی‌ها
--     فقط با دکمهٔ دستی «ثبت واریز وام» و با تأیید کاربر انجام می‌شود.
--   * اقساط بدون interest/fee (همهٔ اقساط فعلی) مثل قبل کل مبلغ را در 2010 می‌زنند.
-- =====================================================================

alter type public.finance_payment_method add value if not exists 'loan_receipt';

insert into public.finance_accounts(code,name_fa,name_en,account_type,is_system)
values('5100','هزینهٔ مالی (سود و کارمزد وام)','Financial Expense (Loan interest & fees)','expense',true)
on conflict(code) do update set name_fa=excluded.name_fa,is_system=true;

alter table public.finance_loans
  add column if not exists disbursement_payment_id uuid references public.finance_payments(id) on delete set null,
  add column if not exists disbursement_account_kind text check (disbursement_account_kind is null or disbursement_account_kind in ('bank','cashbox')),
  add column if not exists disbursement_account_id uuid,
  add column if not exists disbursement_date date,
  add column if not exists disbursement_amount numeric check (disbursement_amount is null or disbursement_amount >= 0),
  add column if not exists idempotency_key text unique;

-- نمای وام‌ها: ستون‌های واریز به نمای موجود اضافه می‌شود (بدون تغییر فیلدهای قبلی)
drop view if exists public.v_finance_loan_overview;
create view public.v_finance_loan_overview
with (security_invoker = true)
as
select
  l.id,
  l.loan_number,
  l.title_fa,
  l.lender_name,
  l.lender_type,
  l.bank_name,
  l.principal_amount,
  l.total_payable_amount,
  l.installment_count,
  l.installment_interval_months,
  l.interest_rate,
  l.received_date,
  l.first_due_date,
  l.status,
  l.notes,
  l.created_by,
  l.created_at,
  l.updated_at,
  l.disbursement_payment_id,
  l.disbursement_account_kind,
  l.disbursement_account_id,
  l.disbursement_date,
  l.disbursement_amount,
  count(i.id) as installment_rows,
  count(i.id) filter (where i.status = 'paid') as paid_installments,
  count(i.id) filter (where i.status <> 'paid' and i.status <> 'cancelled') as remaining_installments,
  count(i.id) filter (where i.status <> 'paid' and i.status <> 'cancelled' and i.due_date < current_date) as overdue_installments,
  coalesce(sum(i.amount_due), 0) as scheduled_total,
  coalesce(sum(i.paid_amount), 0) as paid_total,
  coalesce(sum(i.amount_due - coalesce(i.paid_amount,0)) filter (where i.status <> 'paid' and i.status <> 'cancelled'), 0) as remaining_debt,
  min(i.due_date) filter (where i.status <> 'paid' and i.status <> 'cancelled') as next_due_date,
  coalesce(sum(i.amount_due) filter (where i.status <> 'paid' and i.status <> 'cancelled' and i.due_date < current_date), 0) as overdue_amount
from public.finance_loans l
left join public.finance_loan_installments i on i.loan_id = l.id
group by l.id;

grant select on public.v_finance_loan_overview to authenticated;

-- ---------- کمکی: اعتبارسنجی حساب بانک/صندوق ----------
create or replace function public.fn_loan_assert_cash_account(p_account_kind text, p_account_id uuid)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare
  v_row record;
begin
  if p_account_kind not in ('bank','cashbox') then
    raise exception 'نوع حساب باید بانک یا صندوق باشد';
  end if;
  if p_account_id is null then
    raise exception 'حساب بانک/صندوق واریز وام را انتخاب کنید';
  end if;
  if p_account_kind = 'bank' then
    select id into v_row from public.finance_bank_accounts where id = p_account_id;
  else
    select id into v_row from public.finance_cashboxes where id = p_account_id;
  end if;
  if v_row.id is null then
    raise exception 'حساب انتخابی یافت نشد';
  end if;
  return v_row.id;
end $$;

-- ---------- گارد سال مالی بسته برای تاریخ واریز ----------
create or replace function public.fn_loan_assert_fiscal_open(p_date date)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if exists(
    select 1 from public.finance_fiscal_years fy
    where fy.is_closed and p_date >= fy.start_date and p_date <= fy.end_date
  ) then
    raise exception 'سال مالی تاریخ واریز وام بسته است؛ ثبت امکان‌پذیر نیست';
  end if;
end $$;

-- ---------- ثبت وام + اقساط (+ واریز اختیاری) به‌صورت اتمیک ----------
-- p_loan: فیلدهای وام؛ p_installments: آرایهٔ اقساط (اختیاری — خودکار ساخته می‌شود)
-- p_disburse=false → دقیقاً مثل قبل فقط رکورد و اقساط (بدون هیچ گردش مالی)
create or replace function public.fn_create_loan_with_disbursement(
  p_loan jsonb,
  p_installments jsonb default null,
  p_disburse boolean default false,
  p_disbursement_amount numeric default null,
  p_disbursement_date date default null,
  p_account_kind text default null,
  p_account_id uuid default null,
  p_idempotency_key text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid := auth.uid();
  v_loan_id uuid;
  v_loan_number text;
  v_total numeric := round(coalesce(nullif(p_loan->>'total_payable_amount','')::numeric, nullif(p_loan->>'principal_amount','')::numeric, 0), 2);
  v_count int := coalesce(nullif(p_loan->>'installment_count','')::int, 1);
  v_interval int := coalesce(nullif(p_loan->>'installment_interval_months','')::int, 1);
  v_first_due date := coalesce(nullif(p_loan->>'first_due_date','')::date, current_date);
  v_monthly numeric;
  v_inst jsonb;
  v_payment_id uuid;
  v_entry uuid;
  v_cash uuid;
  v_amount numeric;
  v_disb_date date;
  v_existing record;
  v_i int;
begin
  if coalesce(auth.role(),'') <> 'service_role' and not public.has_role(array['admin','accountant']) then
    raise exception 'دسترسی ثبت وام را ندارید';
  end if;
  if v_count is null or v_count <= 0 then raise exception 'تعداد اقساط باید بزرگ‌تر از صفر باشد'; end if;
  if v_interval is null or v_interval <= 0 then raise exception 'فاصلهٔ اقساط باید بزرگ‌تر از صفر باشد'; end if;
  if coalesce(nullif(p_loan->>'title_fa',''),'') = '' then raise exception 'عنوان وام الزامی است'; end if;
  if coalesce(nullif(p_loan->>'lender_name',''),'') = '' then raise exception 'وام‌دهنده الزامی است'; end if;
  if v_total < 0 then raise exception 'مبلغ وام نمی‌تواند منفی باشد'; end if;

  if p_idempotency_key is not null then
    select id, loan_number into v_existing from public.finance_loans where idempotency_key = p_idempotency_key;
    if found then
      return jsonb_build_object('created', false, 'loan_id', v_existing.id, 'loan_number', v_existing.loan_number);
    end if;
  end if;

  if p_disburse then
    v_amount := round(coalesce(p_disbursement_amount, nullif(p_loan->>'principal_amount','')::numeric, 0), 2);
    v_disb_date := coalesce(p_disbursement_date, nullif(p_loan->>'received_date','')::date, current_date);
    if v_amount is null or v_amount <= 0 then raise exception 'مبلغ واریز وام باید بزرگ‌تر از صفر باشد'; end if;
    v_cash := public.fn_loan_assert_cash_account(p_account_kind, p_account_id);
    v_cash := public.fn_finance_account_id(case when p_account_kind = 'cashbox' then '1000' else '1010' end);
    perform public.fn_loan_assert_fiscal_open(v_disb_date);
  end if;

  insert into public.finance_loans (
    title_fa, lender_name, lender_type, bank_name, principal_amount, total_payable_amount,
    installment_count, installment_interval_months, interest_rate, received_date, first_due_date,
    status, notes, created_by, idempotency_key
  ) values (
    p_loan->>'title_fa', p_loan->>'lender_name', coalesce(p_loan->>'lender_type','bank'), nullif(p_loan->>'bank_name',''),
    round(coalesce(nullif(p_loan->>'principal_amount','')::numeric, 0), 2), v_total,
    v_count, v_interval, coalesce(nullif(p_loan->>'interest_rate','')::numeric, 0),
    coalesce(nullif(p_loan->>'received_date','')::date, current_date), v_first_due,
    'active', nullif(p_loan->>'notes',''), v_actor, p_idempotency_key
  ) returning id, loan_number into v_loan_id, v_loan_number;

  if p_installments is not null and jsonb_typeof(p_installments) = 'array' and jsonb_array_length(p_installments) > 0 then
    for v_i in 1 .. jsonb_array_length(p_installments) loop
      v_inst := p_installments -> v_i - 1;
      insert into public.finance_loan_installments (
        loan_id, installment_no, due_date, principal_amount, interest_amount, fee_amount,
        amount_due, status, notes
      ) values (
        v_loan_id,
        coalesce(nullif(v_inst->>'installment_no','')::int, v_i),
        coalesce(nullif(v_inst->>'due_date','')::date, v_first_due),
        round(coalesce(nullif(v_inst->>'principal_amount','')::numeric, 0), 2),
        round(coalesce(nullif(v_inst->>'interest_amount','')::numeric, 0), 2),
        round(coalesce(nullif(v_inst->>'fee_amount','')::numeric, 0), 2),
        round(coalesce(nullif(v_inst->>'amount_due','')::numeric, 0), 2),
        'pending', nullif(v_inst->>'notes','')
      );
    end loop;
  else
    v_monthly := round(v_total / v_count, 2);
    for v_i in 1 .. v_count loop
      insert into public.finance_loan_installments (
        loan_id, installment_no, due_date, principal_amount, amount_due
      ) values (
        v_loan_id, v_i,
        public.fn_finance_add_months(v_first_due, (v_i - 1) * v_interval),
        case when v_i = v_count then greatest(v_total - v_monthly * (v_count - 1), 0) else v_monthly end,
        case when v_i = v_count then greatest(v_total - v_monthly * (v_count - 1), 0) else v_monthly end
      );
    end loop;
  end if;

  if p_disburse then
    insert into public.finance_payments (
      direction, method, status, payment_date, amount, currency,
      bank_account_id, cashbox_id, source_module, source_record_id, description, created_by
    ) values (
      'receipt', 'loan_receipt', 'confirmed', v_disb_date, v_amount, 'IRR',
      case when p_account_kind = 'bank' then p_account_id end,
      case when p_account_kind = 'cashbox' then p_account_id end,
      'accounting', v_loan_id,
      'دریافت وجه وام: ' || (p_loan->>'title_fa') || ' (' || v_loan_number || ')', v_actor
    ) returning id into v_payment_id;

    v_entry := gen_random_uuid();
    insert into public.finance_journal_entries (
      id, entry_number, status, entry_date, description, source_module, source_id,
      related_payment_id, created_by, posted_by, posted_at
    ) values (
      v_entry, null, 'posted', v_disb_date,
      'دریافت وجه وام: ' || (p_loan->>'title_fa') || ' — بدهکار بانک/صندوق، بستانکار 2010',
      'accounting', v_loan_id, v_payment_id, v_actor, v_actor, now()
    );
    insert into public.finance_journal_lines (entry_id, account_id, debit_amount, description)
    values (v_entry, v_cash, v_amount, 'دریافت وجه وام ' || v_loan_number);
    insert into public.finance_journal_lines (entry_id, account_id, credit_amount, description)
    values (v_entry, public.fn_finance_account_id('2010'), v_amount, 'ثبت بدهی وام ' || v_loan_number);
    if not public.fn_finance_assert_journal_balanced(v_entry) then
      raise exception 'سند واریز وام تراز نیست';
    end if;

    update public.finance_loans
    set disbursement_payment_id = v_payment_id, disbursement_account_kind = p_account_kind,
        disbursement_account_id = p_account_id, disbursement_date = v_disb_date,
        disbursement_amount = v_amount, updated_at = now()
    where id = v_loan_id;
  end if;

  return jsonb_build_object('created', true, 'loan_id', v_loan_id, 'loan_number', v_loan_number,
    'payment_id', case when p_disburse then v_payment_id end,
    'journal_entry_id', case when p_disburse then v_entry end);
end $$;

-- ---------- واریز بعدی برای وام موجود (وام‌های قدیمی/بدون واریز) ----------
create or replace function public.fn_add_loan_disbursement(
  p_loan_id uuid,
  p_amount_rial numeric,
  p_disbursement_date date,
  p_account_kind text,
  p_account_id uuid,
  p_notes text default null,
  p_idempotency_key text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid := auth.uid();
  v_loan record;
  v_payment_id uuid;
  v_entry uuid;
  v_cash uuid;
  v_amount numeric := round(coalesce(p_amount_rial, 0), 2);
  v_date date := coalesce(p_disbursement_date, current_date);
begin
  if coalesce(auth.role(),'') <> 'service_role' and not public.has_role(array['admin','accountant']) then
    raise exception 'دسترسی ثبت واریز وام را ندارید';
  end if;
  select * into v_loan from public.finance_loans where id = p_loan_id;
  if not found then raise exception 'وام یافت نشد'; end if;
  if v_loan.status in ('cancelled','archived') then raise exception 'برای وام لغو/بایگانی‌شده واریز ثبت نمی‌شود'; end if;
  if v_loan.disbursement_payment_id is not null then raise exception 'برای این وام قبلاً واریز ثبت شده است'; end if;
  if v_amount <= 0 then raise exception 'مبلغ واریز وام باید بزرگ‌تر از صفر باشد'; end if;
  v_cash := public.fn_loan_assert_cash_account(p_account_kind, p_account_id);
  v_cash := public.fn_finance_account_id(case when p_account_kind = 'cashbox' then '1000' else '1010' end);
  perform public.fn_loan_assert_fiscal_open(v_date);

  insert into public.finance_payments (
    direction, method, status, payment_date, amount, currency,
    bank_account_id, cashbox_id, source_module, source_record_id, description, created_by
  ) values (
    'receipt', 'loan_receipt', 'confirmed', v_date, v_amount, 'IRR',
    case when p_account_kind = 'bank' then p_account_id end,
    case when p_account_kind = 'cashbox' then p_account_id end,
    'accounting', v_loan.id,
    'دریافت وجه وام: ' || v_loan.title_fa || ' (' || v_loan.loan_number || ')', v_actor
  ) returning id into v_payment_id;

  v_entry := gen_random_uuid();
  insert into public.finance_journal_entries (
    id, entry_number, status, entry_date, description, source_module, source_id,
    related_payment_id, created_by, posted_by, posted_at
  ) values (
    v_entry, null, 'posted', v_date,
    'دریافت وجه وام: ' || v_loan.title_fa || ' — بدهکار بانک/صندوق، بستانکار 2010',
    'accounting', v_loan.id, v_payment_id, v_actor, v_actor, now()
  );
  insert into public.finance_journal_lines (entry_id, account_id, debit_amount, description)
  values (v_entry, v_cash, v_amount, 'دریافت وجه وام ' || v_loan.loan_number);
  insert into public.finance_journal_lines (entry_id, account_id, credit_amount, description)
  values (v_entry, public.fn_finance_account_id('2010'), v_amount, 'ثبت بدهی وام ' || v_loan.loan_number);
  if not public.fn_finance_assert_journal_balanced(v_entry) then
    raise exception 'سند واریز وام تراز نیست';
  end if;

  update public.finance_loans
  set disbursement_payment_id = v_payment_id, disbursement_account_kind = p_account_kind,
      disbursement_account_id = p_account_id, disbursement_date = v_date,
      disbursement_amount = v_amount,
      notes = coalesce(nullif(trim(coalesce(p_notes,'')),''), notes), updated_at = now()
  where id = p_loan_id;

  return jsonb_build_object('loan_id', p_loan_id, 'payment_id', v_payment_id, 'journal_entry_id', v_entry,
    'amount', v_amount, 'disbursement_date', v_date);
end $$;

-- ---------- آزادسازی لینک واریز هنگام ابطال دریافت/پرداخت ----------
create or replace function public.fn_finance_detach_loan_disbursement(p_payment_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(),'') <> 'service_role' and not public.has_role(array['admin','accountant']) then
    raise exception 'دسترسی لازم را ندارید';
  end if;
  update public.finance_loans
  set disbursement_payment_id = null, disbursement_account_kind = null,
      disbursement_account_id = null, disbursement_date = null, disbursement_amount = null,
      updated_at = now()
  where disbursement_payment_id = p_payment_id;
end $$;

-- ---------- ارتقای fn_post_finance_payment: شاخهٔ loan_receipt ----------
-- (نسخهٔ mig084 + شاخهٔ جدید؛ بقیهٔ شاخه‌ها دست‌نخورده)
create or replace function public.fn_post_finance_payment(p_payment_id uuid)
returns uuid language plpgsql security definer set search_path=public as $$
declare v_payment public.finance_payments%rowtype;v_entry_id uuid;v_cash_account uuid;v_to_account uuid;v_loan uuid;
begin
 if coalesce(auth.role(),'')<>'service_role' and not public.has_role(array['admin','accountant']) then raise exception 'Only accountant/admin can post finance payments';end if;
 select * into v_payment from public.finance_payments where id=p_payment_id for update;
 if not found then raise exception 'پرداخت یافت نشد';end if;
 if exists(select 1 from public.finance_journal_entries where related_payment_id=p_payment_id and status='posted') then return(select id from public.finance_journal_entries where related_payment_id=p_payment_id and status='posted' limit 1);end if;
 if v_payment.method='account_transfer' then v_cash_account:=public.fn_finance_account_id('1010');v_to_account:=public.fn_finance_account_id('1010');
 elsif v_payment.method='loan_payment' then v_cash_account:=case when v_payment.cashbox_id is not null then public.fn_finance_account_id('1000') else public.fn_finance_account_id('1010') end;
 elsif v_payment.method='loan_receipt' then v_cash_account:=case when v_payment.cashbox_id is not null then public.fn_finance_account_id('1000') else public.fn_finance_account_id('1010') end;
 else v_cash_account:=case when v_payment.method='cash' then public.fn_finance_account_id('1000') when v_payment.method='check' and v_payment.direction='receipt' then public.fn_finance_account_id('1120') when v_payment.method='check' and v_payment.direction='payment' then public.fn_finance_account_id('2020') else public.fn_finance_account_id('1010') end;end if;
 insert into public.finance_journal_entries(entry_date,description,source_module,source_id,related_payment_id,created_by,status,posted_by,posted_at) values(v_payment.payment_date,case when v_payment.method='loan_payment' then 'پرداخت قسط وام '||v_payment.payment_number when v_payment.method='loan_receipt' then 'دریافت وجه وام '||v_payment.payment_number when v_payment.method='account_transfer' then 'انتقال وجه بین حساب‌ها '||v_payment.payment_number else 'ثبت دریافت/پرداخت '||v_payment.payment_number end,coalesce(v_payment.source_module,'accounting'),v_payment.id,v_payment.id,coalesce(v_payment.created_by,auth.uid()),'posted',auth.uid(),now()) returning id into v_entry_id;
 if v_payment.method='loan_payment' then
   insert into public.finance_journal_lines(entry_id,account_id,debit_amount,description) values(v_entry_id,public.fn_finance_account_id('2010'),v_payment.amount,'کاهش بدهی وام');
   insert into public.finance_journal_lines(entry_id,account_id,credit_amount,description) values(v_entry_id,v_cash_account,v_payment.amount,'پرداخت قسط وام از بانک/صندوق');
 elsif v_payment.method='loan_receipt' then
   insert into public.finance_journal_lines(entry_id,account_id,debit_amount,description) values(v_entry_id,v_cash_account,v_payment.amount,'دریافت وجه وام');
   insert into public.finance_journal_lines(entry_id,account_id,credit_amount,description) values(v_entry_id,public.fn_finance_account_id('2010'),v_payment.amount,'ثبت بدهی وام');
 elsif v_payment.method='account_transfer' then
   if v_payment.bank_account_id is null or v_payment.transfer_to_bank_account_id is null or v_payment.bank_account_id=v_payment.transfer_to_bank_account_id then raise exception 'حساب مبدأ و مقصد انتقال را متفاوت انتخاب کنید';end if;
   insert into public.finance_journal_lines(entry_id,account_id,debit_amount,description) values(v_entry_id,v_to_account,v_payment.amount,'افزایش موجودی حساب مقصد');
   insert into public.finance_journal_lines(entry_id,account_id,credit_amount,description) values(v_entry_id,v_cash_account,v_payment.amount,'کاهش موجودی حساب مبدأ');
 elsif v_payment.direction='receipt' then
   insert into public.finance_journal_lines(entry_id,account_id,party_id,debit_amount,description,related_order_id) values(v_entry_id,v_cash_account,v_payment.party_id,v_payment.amount,'دریافت وجه',v_payment.related_order_id);
   insert into public.finance_journal_lines(entry_id,account_id,party_id,credit_amount,description,related_order_id) values(v_entry_id,public.fn_finance_account_id('1100'),v_payment.party_id,v_payment.amount,'کاهش دریافتنی',v_payment.related_order_id);
 else
   insert into public.finance_journal_lines(entry_id,account_id,party_id,debit_amount,description,related_order_id) values(v_entry_id,public.fn_finance_account_id('2000'),v_payment.party_id,v_payment.amount,'کاهش پرداختنی',v_payment.related_order_id);
   insert into public.finance_journal_lines(entry_id,account_id,party_id,credit_amount,description,related_order_id) values(v_entry_id,v_cash_account,v_payment.party_id,v_payment.amount,'پرداخت وجه',v_payment.related_order_id);
 end if;
 if not public.fn_finance_assert_journal_balanced(v_entry_id) then raise exception 'Journal entry is not balanced';end if;
 update public.finance_payments set status='confirmed',updated_at=now() where id=p_payment_id;return v_entry_id;
end; $$;

-- ---------- تفکیک سود قسط در تخصیص پرداخت ----------
-- اقساطی که interest_amount/fee_amount دارند: بخش سود از خط 2010 جدا و در 5100 بدهکار می‌شود.
-- اقساط بدون سود (تمام اقساط فعلی) دقیقاً مثل قبل کل مبلغ را در 2010 می‌زنند.
create or replace function public.fn_finance_apply_loan_payment(p_loan_id uuid,p_start_installment_id uuid default null,p_paid_amount numeric default 0,p_paid_at date default current_date,p_payment_id uuid default null,p_notes text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_remaining numeric:=coalesce(p_paid_amount,0);v_total numeric;v_allocated numeric:=0;v_row record;v_start_no int;v_count int:=0;v_apply numeric;v_ratio numeric;v_interest numeric:=0;v_entry uuid;v_line record;
begin
 if not public.has_role(array['admin','accountant']) then raise exception 'دسترسی ثبت پرداخت قسط ندارید'; end if;
 if v_remaining<=0 then raise exception 'مبلغ پرداخت باید بزرگ‌تر از صفر باشد'; end if;
 if p_start_installment_id is not null then select installment_no into v_start_no from public.finance_loan_installments where id=p_start_installment_id and loan_id=p_loan_id and status<>'cancelled' for update; else select min(installment_no) into v_start_no from public.finance_loan_installments where loan_id=p_loan_id and status not in ('paid','cancelled'); end if;
 if v_start_no is null then raise exception 'برای این وام قسط باز وجود ندارد'; end if;
 for v_row in select * from public.finance_loan_installments where loan_id=p_loan_id and installment_no>=v_start_no and status not in ('paid','cancelled') order by installment_no for update loop
   exit when v_remaining<=0; v_total:=greatest(coalesce(v_row.amount_due,0)-coalesce(v_row.paid_amount,0),0); if v_total<=0 then continue; end if; v_apply:=least(v_remaining,v_total);
   update public.finance_loan_installments set paid_amount=coalesce(paid_amount,0)+v_apply,paid_at=coalesce(p_paid_at,current_date),payment_id=coalesce(p_payment_id,payment_id),status=case when coalesce(paid_amount,0)+v_apply>=coalesce(amount_due,0) then 'paid' else 'pending' end,notes=concat_ws(E'\n',notes,p_notes),updated_at=now() where id=v_row.id;
   v_ratio:=least(greatest((coalesce(v_row.interest_amount,0)+coalesce(v_row.fee_amount,0))/nullif(coalesce(v_row.amount_due,0),0),0),1);
   v_interest:=v_interest+round(v_apply*coalesce(v_ratio,0),2);
   v_remaining:=v_remaining-v_apply;v_allocated:=v_allocated+v_apply;v_count:=v_count+1;
 end loop;
 if v_remaining>0 then raise exception 'مبلغ پرداخت از مانده کل اقساط بیشتر است'; end if;
 v_interest:=least(v_interest,v_allocated);
 if v_interest>0 and p_payment_id is not null then
   select e.id into v_entry from public.finance_journal_entries e where e.related_payment_id=p_payment_id and e.status='posted' order by e.created_at desc limit 1;
   if v_entry is not null then
     select * into v_line from public.finance_journal_lines
     where entry_id=v_entry and account_id=public.fn_finance_account_id('2010') and debit_amount>0
     order by debit_amount desc limit 1 for update;
     if found and v_line.debit_amount>=v_interest then
       update public.finance_journal_lines set debit_amount=round(debit_amount-v_interest,2) where id=v_line.id;
       insert into public.finance_journal_lines(entry_id,account_id,debit_amount,description)
       values(v_entry,public.fn_finance_account_id('5100'),v_interest,'هزینهٔ مالی سود و کارمزد وام');
       if not public.fn_finance_assert_journal_balanced(v_entry) then raise exception 'سند تفکیک سود وام تراز نیست'; end if;
     end if;
   end if;
 end if;
 update public.finance_loans l set status=case when not exists(select 1 from public.finance_loan_installments i where i.loan_id=l.id and i.status not in ('paid','cancelled')) then 'closed' else l.status end,updated_at=now() where l.id=p_loan_id;
 return jsonb_build_object('loan_id',p_loan_id,'allocated_amount',v_allocated,'installment_count',v_count,'payment_id',p_payment_id,'interest_part',v_interest);
end; $$;

grant execute on function public.fn_create_loan_with_disbursement(jsonb,jsonb,boolean,numeric,date,text,uuid,text) to authenticated;
grant execute on function public.fn_add_loan_disbursement(uuid,numeric,date,text,uuid,text,text) to authenticated;
grant execute on function public.fn_finance_detach_loan_disbursement(uuid) to authenticated;
grant execute on function public.fn_loan_assert_cash_account(text,uuid) to authenticated;
grant execute on function public.fn_loan_assert_fiscal_open(date) to authenticated;

notify pgrst, 'reload schema';
