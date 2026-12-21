-- 170: preserve the scheduled total and its accounting components on edit.
-- Does not backfill, modify old loan rows or post accounting entries.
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
revoke all on function public.fn_finance_update_loan_installment_rebalance(uuid,numeric,date,text) from public,anon;
grant execute on function public.fn_finance_update_loan_installment_rebalance(uuid,numeric,date,text) to authenticated;
notify pgrst,'reload schema';

-- Updating a loan's schedule is a single transaction and is forbidden once any
-- payment or cancellation exists. Existing allocations and posted journals are never deleted.
create or replace function public.fn_finance_update_loan_schedule_safe(p_loan_id uuid,p_loan jsonb,p_installments jsonb)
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
 perform public.fn_finance_update_loan(p_loan_id,p_loan,false);
 delete from public.finance_loan_installments where loan_id=p_loan_id;
 v_idx:=0;
 for v_row in select value from jsonb_array_elements(p_installments) loop
  v_idx:=v_idx+1;
  insert into public.finance_loan_installments(loan_id,installment_no,due_date,principal_amount,interest_amount,fee_amount,amount_due,status)
  values(p_loan_id,v_idx,public.fn_finance_add_months(v_first,(v_idx-1)*v_interval),(v_row->>'principal_amount')::numeric,(v_row->>'interest_amount')::numeric,0,(v_row->>'amount_due')::numeric,case when public.fn_finance_add_months(v_first,(v_idx-1)*v_interval)<current_date then 'overdue' else 'pending' end);
 end loop;
 return p_loan_id;
end $$;
revoke all on function public.fn_finance_update_loan_schedule_safe(uuid,jsonb,jsonb) from public,anon;
grant execute on function public.fn_finance_update_loan_schedule_safe(uuid,jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
