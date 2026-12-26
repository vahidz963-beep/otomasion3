begin;
-- 188b: simple annual interest on original principal, without modifying legacy loans.
alter table public.finance_loans add column if not exists interest_method text not null default 'legacy';
alter table public.finance_loans add column if not exists duration_months integer;
create or replace view public.v_finance_loan_overview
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
  coalesce(sum(i.amount_due) filter (where i.status <> 'paid' and i.status <> 'cancelled' and i.due_date < current_date), 0) as overdue_amount,
  l.interest_method, l.duration_months
from public.finance_loans l
left join public.finance_loan_installments i on i.loan_id = l.id
group by l.id;

create or replace function public.fn_validate_flat_loan_schedule(p_loan jsonb,p_installments jsonb)
returns void language plpgsql set search_path=public as $$
declare
 p numeric; r numeric; d int; m int; n int; i int; v jsonb; v_interest numeric; v_total numeric; v_regular numeric;
 v_sum numeric:=0; v_sum_p numeric:=0; v_due numeric; v_cum numeric:=0; v_cum_p numeric:=0; v_principal numeric;
 v_first date; v_expected date; v_expected_period int;
begin
 p:=(p_loan->>'principal_amount')::numeric; r:=(p_loan->>'interest_rate')::numeric;
 d:=(p_loan->>'duration_months')::integer;m:=(p_loan->>'installment_interval_months')::integer;n:=(p_loan->>'installment_count')::integer;
 if p is null or p<=0 or p<>round(p) or p>9007199254740991 or r is null or r<0 or r>10000 or d is null or d<1 or d>7200 or m is null or m<1 or m>120 or n is null or n<>ceil(d::numeric/m)::int or n>600 then raise exception 'پارامترهای وام یا دوره اقساط معتبر نیست'; end if;
 if jsonb_typeof(p_installments) is distinct from 'array' or jsonb_array_length(p_installments)<>n then raise exception 'تعداد اقساط با مدت و فاصله سازگار نیست'; end if;
 v_first:=(p_loan->>'first_due_date')::date; if v_first is null then raise exception 'اولین سررسید معتبر نیست'; end if;
 v_interest:=round(p*r*d/1200);v_total:=p+v_interest;
 if v_total>9007199254740991 or v_total<>(p_loan->>'total_payable_amount')::numeric then raise exception 'جمع بازپرداخت با اصل، سود و مدت برابر نیست'; end if;
 v_regular:=round(v_total*least(m,d)::numeric/d);
 for i in 1..n loop
  v:=p_installments->(i-1);
  v_expected_period:=case when i=n then d-(i-1)*m else m end;
  v_due:=case when i=n then v_total-v_sum else v_regular end;
  v_expected:=public.fn_finance_add_months(v_first,case when i=n then d-least(m,d) else (i-1)*m end);
  v_cum:=v_cum+v_due;
  v_principal:=case when i=n then p-v_cum_p else round(p*v_cum/v_total)-v_cum_p end;
  if (v->>'installment_no')::int is distinct from i
     or (v->>'period_months')::int is distinct from v_expected_period
     or (v->>'due_date')::date is distinct from v_expected
     or (v->>'amount_due')::numeric is distinct from v_due
     or (v->>'principal_amount')::numeric is distinct from v_principal
     or (v->>'interest_amount')::numeric is distinct from (v_due-v_principal)
     or coalesce((v->>'fee_amount')::numeric,0)<>0 or v_due<=0 or v_principal<0 or v_due-v_principal<0
  then raise exception 'اقساط با برنامه سود ساده تأییدشده مطابقت ندارند: قسط %',i; end if;
  v_sum:=v_sum+v_due;v_cum_p:=v_cum_p+v_principal;
 end loop;
 if v_sum<>v_total or v_cum_p<>p then raise exception 'جمع برنامه اقساط معتبر نیست';end if;
end $$;
revoke all on function public.fn_validate_flat_loan_schedule(jsonb,jsonb) from public,anon,authenticated;

create or replace function public.fn_create_flat_loan_with_disbursement(
 p_loan jsonb,p_installments jsonb,p_disburse boolean default false,p_disbursement_amount numeric default null,
 p_disbursement_date date default null,p_account_kind text default null,p_account_id uuid default null,p_idempotency_key text default null
) returns jsonb language plpgsql security definer set search_path=public as $$
declare v_result jsonb;
begin
 if coalesce(auth.role(),'')<>'service_role' and not public.has_role(array['admin','accountant']) then raise exception 'دسترسی ثبت وام ندارید'; end if;
 perform public.fn_validate_flat_loan_schedule(p_loan,p_installments);
 v_result:=public.fn_create_loan_with_disbursement(p_loan,p_installments,p_disburse,p_disbursement_amount,p_disbursement_date,p_account_kind,p_account_id,p_idempotency_key);
 if coalesce((v_result->>'created')::boolean,false) then
  update public.finance_loans set interest_method='flat_simple',duration_months=(p_loan->>'duration_months')::int where id=(v_result->>'loan_id')::uuid;
 end if;
 return v_result;
end $$;
revoke all on function public.fn_create_flat_loan_with_disbursement(jsonb,jsonb,boolean,numeric,date,text,uuid,text) from public,anon;
grant execute on function public.fn_create_flat_loan_with_disbursement(jsonb,jsonb,boolean,numeric,date,text,uuid,text) to authenticated,service_role;

create or replace function public.fn_finance_update_loan_internal_188b(
  p_loan_id uuid,
  p_loan jsonb,
  p_regenerate_installments boolean default true
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_loan public.finance_loans%rowtype;
  v_total numeric;
  v_principal numeric;
  v_count int;
  v_interval int;
  v_first_due date;
  v_paid_total numeric;
  v_unpaid_count int;
  v_unpaid_amount numeric;
  v_installment_amount numeric;
  v_no int;
  v_remaining_index int := 0;
  v_status text;
begin
  if not public.has_role(array['admin','accountant']) then
    raise exception 'دسترسی ویرایش وام ندارید';
  end if;

  select * into v_loan
  from public.finance_loans
  where id = p_loan_id
  for update;

  if not found then
    raise exception 'وام یافت نشد';
  end if;

  v_principal := greatest(coalesce(nullif(p_loan->>'principal_amount','')::numeric, v_loan.principal_amount), 0);
  v_total := greatest(coalesce(nullif(p_loan->>'total_payable_amount','')::numeric, v_loan.total_payable_amount, v_principal), 0);
  v_count := greatest(coalesce(nullif(p_loan->>'installment_count','')::int, v_loan.installment_count, 1), 1);
  v_interval := greatest(coalesce(nullif(p_loan->>'installment_interval_months','')::int, v_loan.installment_interval_months, 1), 1);
  v_first_due := coalesce(nullif(p_loan->>'first_due_date','')::date, v_loan.first_due_date, current_date);
  v_status := coalesce(nullif(p_loan->>'status',''), v_loan.status, 'active');
  if v_status not in ('active','closed','cancelled','archived') then
    v_status := 'active';
  end if;

  update public.finance_loans
  set title_fa = coalesce(nullif(trim(p_loan->>'title_fa'), ''), v_loan.title_fa),
      lender_name = coalesce(nullif(trim(p_loan->>'lender_name'), ''), v_loan.lender_name),
      lender_type = coalesce(nullif(p_loan->>'lender_type', ''), v_loan.lender_type, 'bank'),
      bank_name = nullif(trim(coalesce(p_loan->>'bank_name', v_loan.bank_name)), ''),
      principal_amount = v_principal,
      total_payable_amount = v_total,
      installment_count = v_count,
      installment_interval_months = v_interval,
      interest_rate = greatest(coalesce(nullif(p_loan->>'interest_rate','')::numeric, v_loan.interest_rate, 0), 0),
      received_date = coalesce(nullif(p_loan->>'received_date','')::date, v_loan.received_date, current_date),
      first_due_date = v_first_due,
      status = v_status,
      notes = nullif(trim(coalesce(p_loan->>'notes', v_loan.notes)), ''),
      updated_at = now()
  where id = p_loan_id;

  if p_regenerate_installments then
    select coalesce(sum(paid_amount), 0), count(*)
    into v_paid_total, v_remaining_index
    from public.finance_loan_installments
    where loan_id = p_loan_id
      and status = 'paid';

    v_unpaid_count := greatest(v_count - coalesce(v_remaining_index, 0), 0);
    v_unpaid_amount := greatest(v_total - coalesce(v_paid_total, 0), 0);
    v_installment_amount := case when v_unpaid_count > 0 then round(v_unpaid_amount / v_unpaid_count) else 0 end;

    delete from public.finance_loan_installments
    where loan_id = p_loan_id
      and status <> 'paid';

    v_remaining_index := 0;
    for v_no in 1..v_count loop
      if exists (
        select 1 from public.finance_loan_installments
        where loan_id = p_loan_id and installment_no = v_no and status = 'paid'
      ) then
        continue;
      end if;

      v_remaining_index := v_remaining_index + 1;
      insert into public.finance_loan_installments (
        loan_id, installment_no, due_date, principal_amount, interest_amount,
        fee_amount, amount_due, status, notes
      ) values (
        p_loan_id,
        v_no,
        public.fn_finance_add_months(v_first_due, (v_no - 1) * v_interval),
        case when v_unpaid_count > 0 then (case when v_remaining_index = v_unpaid_count then v_unpaid_amount - (v_installment_amount * (v_unpaid_count - 1)) else v_installment_amount end) else 0 end,
        0,
        0,
        case when v_unpaid_count > 0 then (case when v_remaining_index = v_unpaid_count then v_unpaid_amount - (v_installment_amount * (v_unpaid_count - 1)) else v_installment_amount end) else 0 end,
        case when public.fn_finance_add_months(v_first_due, (v_no - 1) * v_interval) < current_date then 'overdue' else 'pending' end,
        'بازسازی خودکار بعد از ویرایش وام'
      );
    end loop;
  end if;

  perform public.fn_finance_refresh_loan_installment_statuses();
  return p_loan_id;
end;
$$;
revoke all on function public.fn_finance_update_loan_internal_188b(uuid,jsonb,boolean) from public,anon,authenticated;
create or replace function public.fn_finance_update_loan(p_loan_id uuid,p_loan jsonb,p_regenerate_installments boolean default true)
returns uuid language plpgsql security definer set search_path=public as $$
begin
 if not public.has_role(array['admin','accountant']) then raise exception 'دسترسی ویرایش وام ندارید';end if;
 perform 1 from public.finance_loans where id=p_loan_id for update;
 if not found then raise exception 'وام یافت نشد';end if;
 if exists(select 1 from public.finance_loans where id=p_loan_id and interest_method='flat_simple') then raise exception 'ویرایش وام سود ساده باید از مسیر ایمن جدید انجام شود';end if;
 return public.fn_finance_update_loan_internal_188b(p_loan_id,p_loan,p_regenerate_installments);
end $$;

create or replace function public.fn_finance_update_loan_schedule_internal_188b(p_loan_id uuid,p_loan jsonb,p_installments jsonb)
returns uuid language plpgsql security definer set search_path=public as $$
declare v_count int; v_row jsonb; v_idx int:=0; v_sum numeric:=0; v_principal numeric:=0; v_first date; v_interval int;
begin
 if not public.has_role(array['admin','accountant']) then raise exception 'دسترسی ویرایش وام ندارید'; end if;
 perform 1 from public.finance_loans where id=p_loan_id for update;
 if not found then raise exception 'وام یافت نشد'; end if;
 perform 1 from public.finance_loan_installments where loan_id=p_loan_id order by installment_no for update;
 if exists(select 1 from public.finance_loan_installments where loan_id=p_loan_id and (status in ('paid','cancelled') or paid_amount>0 or payment_id is not null)) then raise exception 'وام دارای قسط پرداخت‌شده، پرداخت جزئی یا لغوشده است؛ بازسازی برنامه مجاز نیست'; end if;
 if jsonb_typeof(p_installments) is distinct from 'array' then raise exception 'برنامه اقساط معتبر نیست'; end if;
 v_count:=jsonb_array_length(p_installments);
 if v_count<1 or v_count>600 or v_count<>coalesce((p_loan->>'installment_count')::int,0) then raise exception 'تعداد اقساط معتبر نیست'; end if;
 for v_row in select value from jsonb_array_elements(p_installments) loop
  v_idx:=v_idx+1;
  if (v_row->>'principal_amount')::numeric<0 or (v_row->>'interest_amount')::numeric<0 or coalesce((v_row->>'fee_amount')::numeric,0)<>0 or (v_row->>'amount_due')::numeric<=0 or (v_row->>'principal_amount')::numeric+(v_row->>'interest_amount')::numeric<>(v_row->>'amount_due')::numeric then raise exception 'تفکیک مبلغ اقساط معتبر نیست'; end if;
  v_sum:=v_sum+(v_row->>'amount_due')::numeric; v_principal:=v_principal+(v_row->>'principal_amount')::numeric;
 end loop;
 if v_sum<>(p_loan->>'total_payable_amount')::numeric or v_principal<>(p_loan->>'principal_amount')::numeric then raise exception 'جمع اصل و اقساط با مشخصات وام مطابقت ندارد'; end if;
 v_first:=(p_loan->>'first_due_date')::date; v_interval:=greatest((p_loan->>'installment_interval_months')::int,1);
 perform public.fn_finance_update_loan_internal_188b(p_loan_id,p_loan,false);
 delete from public.finance_loan_installments where loan_id=p_loan_id;
 v_idx:=0;
 for v_row in select value from jsonb_array_elements(p_installments) loop
  v_idx:=v_idx+1;
  insert into public.finance_loan_installments(loan_id,installment_no,due_date,principal_amount,interest_amount,fee_amount,amount_due,status)
  values(p_loan_id,v_idx,public.fn_finance_add_months(v_first,(v_idx-1)*v_interval),(v_row->>'principal_amount')::numeric,(v_row->>'interest_amount')::numeric,0,(v_row->>'amount_due')::numeric,case when public.fn_finance_add_months(v_first,(v_idx-1)*v_interval)<current_date then 'overdue' else 'pending' end);
 end loop;
 return p_loan_id;
end $$;
revoke all on function public.fn_finance_update_loan_schedule_internal_188b(uuid,jsonb,jsonb) from public,anon,authenticated;

create or replace function public.fn_update_flat_loan_schedule(p_loan_id uuid,p_loan jsonb,p_installments jsonb)
returns uuid language plpgsql security definer set search_path=public as $$
declare v_method text; v jsonb; v_i int:=0;
begin
 if coalesce(auth.role(),'')<>'service_role' and not public.has_role(array['admin','accountant']) then raise exception 'دسترسی ویرایش وام ندارید';end if;
 select interest_method into v_method from public.finance_loans where id=p_loan_id for update;
 if not found then raise exception 'وام یافت نشد';end if;
 if v_method<>'flat_simple' then raise exception 'وام قدیمی بدون انتخاب و بررسی صریح به روش جدید تبدیل نمی‌شود';end if;
 perform public.fn_validate_flat_loan_schedule(p_loan,p_installments);
 perform public.fn_finance_update_loan_schedule_internal_188b(p_loan_id,p_loan,p_installments);
 update public.finance_loans set duration_months=(p_loan->>'duration_months')::int where id=p_loan_id;
 for v in select value from jsonb_array_elements(p_installments) loop
  v_i:=v_i+1; update public.finance_loan_installments set due_date=(v->>'due_date')::date,
    status=case when (v->>'due_date')::date<current_date then 'overdue' else 'pending' end
   where loan_id=p_loan_id and installment_no=v_i;
 end loop;
 return p_loan_id;
end $$;
revoke all on function public.fn_update_flat_loan_schedule(uuid,jsonb,jsonb) from public,anon;
grant execute on function public.fn_update_flat_loan_schedule(uuid,jsonb,jsonb) to authenticated,service_role;
notify pgrst,'reload schema';

create or replace function public.fn_finance_update_loan_schedule_safe(p_loan_id uuid,p_loan jsonb,p_installments jsonb)
returns uuid language plpgsql security definer set search_path=public as $$
begin
 if not public.has_role(array['admin','accountant']) then raise exception 'دسترسی ویرایش وام ندارید';end if;
 perform 1 from public.finance_loans where id=p_loan_id for update;
 if not found then raise exception 'وام یافت نشد';end if;
 if exists(select 1 from public.finance_loans where id=p_loan_id and interest_method='flat_simple') then raise exception 'وام سود ساده باید از مسیر ویرایش وام سود ساده بازسازی شود';end if;
 return public.fn_finance_update_loan_schedule_internal_188b(p_loan_id,p_loan,p_installments);
end $$;

-- Flat loan partial periods: redistribution of unpaid future amounts is weighted
-- by each remaining period's length, while principal/interest totals are kept.
create or replace function public.fn_finance_rebalance_flat_installment(p_installment_id uuid,p_amount_due numeric,p_due_date date,p_notes text default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare
 v_loan_id uuid; v_loan public.finance_loans%rowtype; v_inst public.finance_loan_installments%rowtype; v_row public.finance_loan_installments%rowtype;
 v_count int; v_total numeric; v_principal numeric; v_interest numeric; v_fee numeric;
 v_remaining numeric; v_weight numeric; v_total_weight numeric; v_weight_cum numeric:=0; v_allocated numeric:=0;
 v_amt numeric; v_sum numeric:=0; v_sum_p numeric:=0; v_new_p numeric; v_new_i numeric;
begin
 if not public.has_role(array['admin','accountant']) then raise exception 'دسترسی ویرایش قسط ندارید'; end if;
 select loan_id into v_loan_id from public.finance_loan_installments where id=p_installment_id;
 if not found then raise exception 'قسط یافت نشد';end if;
 select * into v_loan from public.finance_loans where id=v_loan_id for update;
 if v_loan.interest_method<>'flat_simple' then raise exception 'روش وام برای این عملیات معتبر نیست';end if;
 perform 1 from public.finance_loan_installments where loan_id=v_loan_id order by installment_no for update;
 select * into v_inst from public.finance_loan_installments where id=p_installment_id and loan_id=v_loan_id;
 if not found or p_due_date is null or p_amount_due is null or p_amount_due<=0 or p_amount_due<>round(p_amount_due,2) then raise exception 'قسط یا مبلغ و تاریخ معتبر نیست';end if;
 if v_inst.status in ('paid','cancelled') or coalesce(v_inst.paid_amount,0)>0 or v_inst.payment_id is not null then raise exception 'ویرایش قسط پرداخت‌شده یا دارای پرداخت جزئی مجاز نیست';end if;
 if p_amount_due=v_inst.amount_due then
  update public.finance_loan_installments set due_date=p_due_date,notes=p_notes,updated_at=now(),status=case when p_due_date<current_date then 'overdue' else 'pending' end where id=p_installment_id;
  return p_installment_id;
 end if;
 if exists(select 1 from public.finance_loan_installments where loan_id=v_loan_id and installment_no>v_inst.installment_no and status<>'cancelled' and (status='paid' or coalesce(paid_amount,0)>0 or payment_id is not null)) then raise exception 'قسط بعدی پرداخت کامل یا جزئی دارد؛ تغییر مبلغ مجاز نیست';end if;
 select count(*),coalesce(sum(amount_due),0),coalesce(sum(principal_amount),0),coalesce(sum(interest_amount),0),coalesce(sum(fee_amount),0)
 into v_count,v_total,v_principal,v_interest,v_fee from public.finance_loan_installments where loan_id=v_loan_id and installment_no>=v_inst.installment_no and status<>'cancelled';
 if v_principal+v_interest+v_fee<>v_total or v_fee<>0 then raise exception 'تفکیک اصل و سود با مبلغ اقساط سازگار نیست';end if;
 if v_count<2 then raise exception 'قسط بعدی برای جبران وجود ندارد';end if;
 v_remaining:=v_total-p_amount_due;
 select sum(least(v_loan.installment_interval_months,v_loan.duration_months-(installment_no-1)*v_loan.installment_interval_months)) into v_total_weight
 from public.finance_loan_installments where loan_id=v_loan_id and installment_no>v_inst.installment_no and status<>'cancelled';
 if v_remaining<=0 or v_total_weight is null or v_total_weight<=0 or exists(select 1 from public.finance_loan_installments where loan_id=v_loan_id and installment_no>v_inst.installment_no and status<>'cancelled' and v_loan.duration_months-(installment_no-1)*v_loan.installment_interval_months<=0) then raise exception 'مدت یا مبلغ باقیمانده اقساط معتبر نیست';end if;
 for v_row in select * from public.finance_loan_installments where loan_id=v_loan_id and installment_no>=v_inst.installment_no and status<>'cancelled' order by installment_no loop
  if v_row.id=v_inst.id then v_amt:=p_amount_due;
  else
   v_weight:=least(v_loan.installment_interval_months,v_loan.duration_months-(v_row.installment_no-1)*v_loan.installment_interval_months);
   v_weight_cum:=v_weight_cum+v_weight;
   v_amt:=round(v_remaining*v_weight_cum/v_total_weight,2)-v_allocated;
   v_allocated:=v_allocated+v_amt;
  end if;
  if v_amt<=0 then raise exception 'مبلغ قسط بازتوزیع‌شده باید مثبت باشد';end if;
  v_sum:=v_sum+v_amt;
  v_new_p:=round(v_principal*v_sum/v_total,2)-v_sum_p;
  v_new_i:=v_amt-v_new_p;
  if v_new_p<0 or v_new_i<0 then raise exception 'گرد کردن اقساط ممکن نیست؛ مبلغ دیگری انتخاب کنید';end if;
  v_sum_p:=v_sum_p+v_new_p;
  update public.finance_loan_installments set amount_due=v_amt,principal_amount=v_new_p,interest_amount=v_new_i,fee_amount=0,
    due_date=case when id=p_installment_id then p_due_date else due_date end,
    notes=case when id=p_installment_id then p_notes else notes end,
    status=case when (case when id=p_installment_id then p_due_date else due_date end)<current_date then 'overdue' else 'pending' end,updated_at=now()
   where id=v_row.id;
 end loop;
 return p_installment_id;
end $$;
revoke all on function public.fn_finance_rebalance_flat_installment(uuid,numeric,date,text) from public,anon,authenticated;

create or replace function public.fn_finance_update_loan_installment_rebalance(p_installment_id uuid,p_amount_due numeric,p_due_date date,p_notes text default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare
  v_loan_id uuid; v_inst public.finance_loan_installments%rowtype;
  v_row public.finance_loan_installments%rowtype;
  v_total numeric; v_principal numeric; v_interest numeric; v_fee numeric;
  v_remaining numeric; v_each numeric; v_amt numeric; v_cumulative numeric:=0;
  v_principal_cum numeric:=0; v_interest_cum numeric:=0; v_new_p numeric; v_new_i numeric; v_new_f numeric;
  v_count int; v_idx int:=0;
begin
 if not public.has_role(array['admin','accountant']) then raise exception 'دسترسی ویرایش قسط ندارید'; end if;
 if exists(select 1 from public.finance_loan_installments i join public.finance_loans l on l.id=i.loan_id where i.id=p_installment_id and l.interest_method='flat_simple') then return public.fn_finance_rebalance_flat_installment(p_installment_id,p_amount_due,p_due_date,p_notes); end if;
 select loan_id into v_loan_id from public.finance_loan_installments where id=p_installment_id;
 if not found then raise exception 'قسط یافت نشد'; end if;
 perform 1 from public.finance_loans where id=v_loan_id for update;
 perform 1 from public.finance_loan_installments where loan_id=v_loan_id order by installment_no for update;
 select * into v_inst from public.finance_loan_installments where id=p_installment_id and loan_id=v_loan_id;
 if not found then raise exception 'قسط تغییر کرده است؛ دوباره تلاش کنید'; end if;
 if p_due_date is null or p_amount_due is null or p_amount_due<=0 or p_amount_due<>round(p_amount_due,2) then raise exception 'مبلغ و تاریخ قسط معتبر نیست'; end if;
 if v_inst.status in ('paid','cancelled') or coalesce(v_inst.paid_amount,0)>0 or v_inst.payment_id is not null then raise exception 'ویرایش قسط پرداخت‌شده، دارای پرداخت جزئی یا لغوشده مجاز نیست'; end if;
 if p_amount_due=v_inst.amount_due then
   update public.finance_loan_installments set due_date=p_due_date,notes=p_notes,updated_at=now(),status=case when p_due_date<current_date then 'overdue' else 'pending' end where id=p_installment_id;
   return p_installment_id;
 end if;
 if exists(select 1 from public.finance_loan_installments where loan_id=v_loan_id and installment_no>v_inst.installment_no and status<>'cancelled' and (status='paid' or coalesce(paid_amount,0)>0 or payment_id is not null)) then raise exception 'قسط بعدی پرداخت کامل یا جزئی دارد؛ تغییر مبلغ مجاز نیست'; end if;
 select count(*),coalesce(sum(amount_due),0),coalesce(sum(principal_amount),0),coalesce(sum(interest_amount),0),coalesce(sum(fee_amount),0)
 into v_count,v_total,v_principal,v_interest,v_fee from public.finance_loan_installments
 where loan_id=v_loan_id and installment_no>=v_inst.installment_no and status<>'cancelled';
 if v_principal+v_interest+v_fee<>v_total then raise exception 'تفکیک اصل و سود اقساط با مبلغ آنها مطابقت ندارد؛ نیاز به بررسی حسابداری است'; end if;
 if v_count<2 then raise exception 'قسط بعدی برای جبران وجود ندارد؛ مبلغ قسط آخر قابل تغییر نیست'; end if;
 v_remaining:=v_total-p_amount_due;
 if v_remaining < (v_count-1)*0.01 then raise exception 'مبلغ قسط برای توزیع باقیمانده بین اقساط بعدی بیش از حد است'; end if;
 v_each:=trunc(v_remaining/(v_count-1),2);
 for v_row in select * from public.finance_loan_installments where loan_id=v_loan_id and installment_no>=v_inst.installment_no and status<>'cancelled' order by installment_no loop
   v_idx:=v_idx+1;
   v_amt:=case when v_idx=1 then p_amount_due when v_idx=v_count then v_remaining-v_each*(v_count-2) else v_each end;
   v_cumulative:=v_cumulative+v_amt;
   v_new_p:=round(v_principal*v_cumulative/v_total,2)-v_principal_cum;
   v_new_i:=round(v_interest*v_cumulative/v_total,2)-v_interest_cum;
   v_new_f:=v_amt-v_new_p-v_new_i;
   if v_new_p<0 or v_new_i<0 or v_new_f<0 then raise exception 'گرد کردن اقساط ممکن نیست؛ مبلغ دیگری انتخاب کنید'; end if;
   v_principal_cum:=v_principal_cum+v_new_p; v_interest_cum:=v_interest_cum+v_new_i;
   update public.finance_loan_installments set amount_due=v_amt,principal_amount=v_new_p,interest_amount=v_new_i,fee_amount=v_new_f,
     due_date=case when id=p_installment_id then p_due_date else due_date end,
     notes=case when id=p_installment_id then p_notes else notes end,
     status=case when (case when id=p_installment_id then p_due_date else due_date end)<current_date then 'overdue' else 'pending' end,updated_at=now()
   where id=v_row.id;
 end loop;
 return p_installment_id;
end $$;
notify pgrst,'reload schema';

-- Older clients must use the same paid-installment and redistribution safeguards.
create or replace function public.fn_finance_update_loan_installment(p_installment_id uuid,p_amount_due numeric,p_due_date date,p_notes text default null)
returns uuid language plpgsql security definer set search_path=public as $$
begin
 return public.fn_finance_update_loan_installment_rebalance(p_installment_id,p_amount_due,p_due_date,p_notes);
end $$;
notify pgrst,'reload schema';

commit;
