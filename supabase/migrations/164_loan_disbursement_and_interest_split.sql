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
