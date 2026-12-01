-- Migration 159: restore the opening-balance ledger rows + transfer direction integrity
-- Root causes fixed here:
-- (1) «موجودی اول دوره» rows: migration 105 kept them as OB-BANK/OB-CASH union
--     branches of v_finance_payment_ledger, but the migration-153 rewrite of the
--     view dropped them (and 158 only restored the transfer deposit side).
--     They are back, dated 1405/05/30 (2026-08-21) exactly like migration 105,
--     and they participate in the per-row running balance again.
-- (2) «انتقال بین حساب‌ها» created from the «دریافت» side stored
--     direction='receipt', so the source account was credited instead of
--     debited and the deposit doubled. A BEFORE trigger now normalizes every
--     account_transfer to direction='payment' (withdrawal from source) and
--     existing rows are backfilled; migration 080's journal posting already
--     ignored direction for transfers, so books stay balanced.

drop view if exists public.v_finance_payment_ledger;
create view public.v_finance_payment_ledger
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
  union all
select
  gen_random_uuid() as id,
  ('OB-BANK-' || right(replace(ba.id::text, '-', ''), 8)) as payment_number,
  date '2026-08-21' as payment_date,
  'receipt'::public.finance_payment_direction as direction,
  'opening_balance'::public.finance_payment_method as method,
  'confirmed'::public.finance_payment_status as status,
  null::uuid as party_id,
  null::text as party_name,
  ba.opening_balance as amount,
  ba.currency,
  null::uuid as bank_account_id,
  null::text as bank_account_name,
  null::uuid as cashbox_id,
  null::text as cashbox_name,
  null::uuid as transfer_to_bank_account_id,
  null::text as transfer_to_account_name,
  null::uuid as related_order_id,
  null::text as order_code,
  ('موجودی اول دوره حساب ' || ba.account_name) as description,
  'accounting'::text as source_module,
  null::uuid as source_record_id,
  '2026-08-21 00:00:00+00'::timestamptz as created_at,
  'bank'::text as account_kind,
  ba.id as account_id,
  ba.account_name as account_name,
  ba.opening_balance as receipt_amount,
  0::numeric as payment_amount,
  ba.opening_balance as signed_amount,
  coalesce(ba.bank_name, 'بانک') as bank_name,
  null::uuid as journal_entry_id,
  null::text as journal_entry_number
from public.finance_bank_accounts ba
where ba.is_active is true and coalesce(ba.opening_balance, 0) <> 0
  union all
select
  gen_random_uuid() as id,
  ('OB-CASH-' || right(replace(cb.id::text, '-', ''), 8)) as payment_number,
  date '2026-08-21' as payment_date,
  'receipt'::public.finance_payment_direction as direction,
  'opening_balance'::public.finance_payment_method as method,
  'confirmed'::public.finance_payment_status as status,
  null::uuid as party_id,
  null::text as party_name,
  cb.opening_balance as amount,
  cb.currency,
  null::uuid as bank_account_id,
  null::text as bank_account_name,
  null::uuid as cashbox_id,
  null::text as cashbox_name,
  null::uuid as transfer_to_bank_account_id,
  null::text as transfer_to_account_name,
  null::uuid as related_order_id,
  null::text as order_code,
  ('موجودی اول دوره صندوق ' || cb.name) as description,
  'accounting'::text as source_module,
  null::uuid as source_record_id,
  '2026-08-21 00:00:00+00'::timestamptz as created_at,
  'cashbox'::text as account_kind,
  cb.id as account_id,
  cb.name as account_name,
  cb.opening_balance as receipt_amount,
  0::numeric as payment_amount,
  cb.opening_balance as signed_amount,
  'صندوق'::text as bank_name,
  null::uuid as journal_entry_id,
  null::text as journal_entry_number
from public.finance_cashboxes cb
where cb.is_active is true and coalesce(cb.opening_balance, 0) <> 0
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

-- ---------- (2) transfers always withdraw from the source account ----------
create or replace function public.fn_normalize_account_transfer_direction()
returns trigger language plpgsql as $$
begin
  if new.method = 'account_transfer' and new.direction <> 'payment' then
    new.direction := 'payment';
  end if;
  return new;
end $$;

drop trigger if exists trg_account_transfer_direction on public.finance_payments;
create trigger trg_account_transfer_direction
before insert or update of direction, method on public.finance_payments
for each row execute function public.fn_normalize_account_transfer_direction();

update public.finance_payments set direction = 'payment'
where method = 'account_transfer' and direction <> 'payment';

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
