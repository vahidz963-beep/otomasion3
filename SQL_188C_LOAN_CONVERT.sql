-- 188C: explicit per-loan conversion; requires SQL_188B_LOAN_FLAT.sql.
-- Does not change any loan during installation.
begin;
do $$ begin
 if to_regprocedure('public.fn_validate_flat_loan_schedule(jsonb,jsonb)') is null
 or to_regprocedure('public.fn_finance_update_loan_schedule_internal_188b(uuid,jsonb,jsonb)') is null
 then raise exception 'ابتدا SQL_188B_LOAN_FLAT.sql را نصب کنید'; end if;
end $$;
-- Preserve the original schedule when an authorized, unpaid loan is converted.
create table if not exists public.finance_loan_flat_conversion_audit (
 id uuid primary key default gen_random_uuid(),
 loan_id uuid not null,
 converted_by uuid,
 converted_at timestamptz not null default now(),
 old_loan jsonb not null,
 old_installments jsonb not null,
 new_loan_request jsonb not null,
 new_installments jsonb not null
);
alter table public.finance_loan_flat_conversion_audit enable row level security;
revoke all on table public.finance_loan_flat_conversion_audit from public,anon,authenticated;
grant select on table public.finance_loan_flat_conversion_audit to authenticated;
drop policy if exists loan_flat_conversion_audit_select on public.finance_loan_flat_conversion_audit;
create policy loan_flat_conversion_audit_select on public.finance_loan_flat_conversion_audit for select to authenticated
using (public.has_role(array['admin','accountant']));

create or replace function public.fn_convert_legacy_loan_to_flat(
 p_loan_id uuid,p_loan jsonb,p_installments jsonb,p_confirm boolean default false
) returns uuid language plpgsql security definer set search_path=public as $$
declare v_loan public.finance_loans%rowtype; v jsonb; v_i int:=0;
begin
 if not public.has_role(array['admin','accountant']) then raise exception 'دسترسی ویرایش وام ندارید'; end if;
 if p_confirm is distinct from true then raise exception 'تبدیل به روش جدید نیاز به تأیید صریح دارد'; end if;
 select * into v_loan from public.finance_loans where id=p_loan_id for update;
 if not found then raise exception 'وام یافت نشد'; end if;
 if v_loan.interest_method<>'legacy' then raise exception 'این وام قدیمی نیست یا قبلاً تبدیل شده است؛ دوباره بارگذاری کنید'; end if;
 if v_loan.status<>'active' then raise exception 'فقط وام فعال بدون پرداخت قابل تبدیل است'; end if;
 if nullif(p_loan->>'principal_amount','')::numeric is distinct from v_loan.principal_amount then raise exception 'در تبدیل روش سود، تغییر اصل وام مجاز نیست؛ ابتدا مغایرت اصل را جداگانه بررسی کنید'; end if;
 if coalesce(nullif(p_loan->>'status',''),v_loan.status)<>'active' then raise exception 'تبدیل فقط با حفظ وضعیت فعال مجاز است'; end if;
 perform 1 from public.finance_loan_installments where loan_id=p_loan_id order by installment_no for update;
 if not exists(select 1 from public.finance_loan_installments where loan_id=p_loan_id) then raise exception 'وام اقساط ندارد؛ نیاز به بررسی حسابداری است'; end if;
 if exists(select 1 from public.finance_loan_installments where loan_id=p_loan_id and (status in ('paid','cancelled') or coalesce(paid_amount,0)>0 or payment_id is not null)) then raise exception 'وام قسط پرداخت کامل یا جزئی، سند پرداخت یا قسط لغوشده دارد؛ تبدیل خودکار مجاز نیست'; end if;
 perform public.fn_validate_flat_loan_schedule(p_loan,p_installments);
 insert into public.finance_loan_flat_conversion_audit(loan_id,converted_by,old_loan,old_installments,new_loan_request,new_installments)
 select p_loan_id,auth.uid(),to_jsonb(v_loan),
   coalesce((select jsonb_agg(to_jsonb(i) order by i.installment_no) from public.finance_loan_installments i where i.loan_id=p_loan_id),'[]'::jsonb),
   p_loan,p_installments;
 perform public.fn_finance_update_loan_schedule_internal_188b(p_loan_id,p_loan,p_installments);
 update public.finance_loans set interest_method='flat_simple',duration_months=(p_loan->>'duration_months')::int where id=p_loan_id;
 for v in select value from jsonb_array_elements(p_installments) loop
  v_i:=v_i+1;
  update public.finance_loan_installments set due_date=(v->>'due_date')::date,
   status=case when (v->>'due_date')::date<current_date then 'overdue' else 'pending' end
  where loan_id=p_loan_id and installment_no=v_i;
 end loop;
 return p_loan_id;
end $$;
revoke all on function public.fn_convert_legacy_loan_to_flat(uuid,jsonb,jsonb,boolean) from public,anon;
grant execute on function public.fn_convert_legacy_loan_to_flat(uuid,jsonb,jsonb,boolean) to authenticated,service_role;
notify pgrst,'reload schema';
commit;
