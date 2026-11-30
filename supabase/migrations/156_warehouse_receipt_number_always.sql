-- Migration 156: warehouse «ورود» receipts ALWAYS carry a document number.
-- Problem: the auto receipt of a purchase invoice could still surface as «موقت»:
--   (a) migration 138's trigger only fired on INSERT — receipts that reach final
--       status through a later UPDATE stayed numberless;
--   (b) deployments that had not applied 138 yet produced numberless final receipts
--       from fn_sync_purchase_invoice_inventory (inserts doc_number=null, status='final').
-- Fix: one trigger function for INSERT **and** UPDATE that numbers every final «ورود»
-- document lacking a number (WH-IN-<jalali year>-<seq>) and writes a proper
-- description, plus an idempotent backfill that repairs existing numberless finals
-- (the «موقت» rows already in the documents list).

create or replace function public.fn_assign_warehouse_auto_doc_number()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- هر سند «ورودِ» نهایی بدون شماره — در هر مسیری (INSERT مستقیم سینک فاکتور خرید،
  -- یا نهایی‌شدن سند موقت از مسیر UPDATE) بلافاصله شماره قطعی می‌گیرد.
  if new.type::text = 'in'
     and new.status::text = 'final'
     and (new.doc_number is null or btrim(new.doc_number) = '') then
    new.doc_number := 'WH-IN-'
      || public.fn_jalali_year(coalesce(new.created_at::date, current_date))
      || '-'
      || lpad(nextval('public.warehouse_in_doc_seq')::text, 4, '0');
    if new.note is null or new.note = '' then
      new.note := 'سند ورود نهایی؛ شماره سند انبار: ' || new.doc_number;
    elsif position('شماره سند انبار:' in new.note) = 0 then
      new.note := new.note || ' — از طریق فاکتور خرید مبدأ؛ شماره سند انبار: ' || new.doc_number;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_assign_warehouse_auto_doc_number on public.warehouse_documents;
create trigger trg_assign_warehouse_auto_doc_number
before insert or update on public.warehouse_documents
for each row execute function public.fn_assign_warehouse_auto_doc_number();

-- ترمیم Idempotent همهٔ سندهای ورود نهاییِ بی‌شمارهٔ موجود (حالت «موقت» در لیست اسناد)
do $$
declare
  v_row record;
  v_number text;
begin
  for v_row in
    select id, created_at, note
    from public.warehouse_documents
    where type::text = 'in'
      and status::text = 'final'
      and (doc_number is null or btrim(doc_number) = '')
    order by created_at
  loop
    v_number := 'WH-IN-'
      || public.fn_jalali_year(coalesce(v_row.created_at::date, current_date))
      || '-'
      || lpad(nextval('public.warehouse_in_doc_seq')::text, 4, '0');
    update public.warehouse_documents
    set doc_number = v_number,
        note = case
          when v_row.note is null or v_row.note = '' then 'سند ورود نهایی؛ شماره سند انبار: ' || v_number
          when position('شماره سند انبار:' in v_row.note) = 0 then v_row.note || ' — از طریق فاکتور خرید مبدأ؛ شماره سند انبار: ' || v_number
          else v_row.note
        end
    where id = v_row.id;
  end loop;
end $$;

notify pgrst, 'reload schema';
