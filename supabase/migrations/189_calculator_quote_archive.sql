-- بایگانی یک نمای جدا است؛ سفارش اصلی همیشه در لیست اصلی باقی می‌ماند.
begin;
create table if not exists calculator.quote_archives (
 quote_id uuid primary key references calculator.quotes(id) on delete restrict,
 archive_name text not null check (length(btrim(archive_name)) between 1 and 160),
 archived_at timestamptz, updated_at timestamptz not null default now(), updated_by uuid
);
create table if not exists calculator.quote_archive_events (
 id bigint generated always as identity primary key, quote_id uuid not null references calculator.quotes(id) on delete restrict,
 event_type text not null check(event_type in ('archive','rename','remove')), archive_name text not null,
 actor_id uuid, created_at timestamptz not null default now()
);
revoke all on calculator.quote_archives, calculator.quote_archive_events from public, anon, authenticated;

create or replace function public.fn_calculator_archive_assert(p_type text) returns void
language plpgsql stable security definer set search_path=pg_catalog,public,calculator as $$
begin
 if auth.uid() is null then raise exception 'ورود به سیستم الزامی است'; end if;
 if p_type='transformer' then perform public.fn_calculator_assert_role(array['admin','sales','sales_manager','production','warehouse']);
 elsif p_type='board' then
   if not coalesce(public.has_role(array['admin','sales','production','finance']),false) then raise exception 'دسترسی به سفارش‌های برد مجاز نیست'; end if;
 else raise exception 'نوع سفارش معتبر نیست'; end if;
end $$;
revoke all on function public.fn_calculator_archive_assert(text) from public,anon,authenticated;

create or replace function public.fn_calculator_archive_change(p_quote_id uuid,p_action text,p_name text default null)
returns void language plpgsql security definer set search_path=pg_catalog,public,calculator as $$
declare q_type text; v_name text; current_row calculator.quote_archives%rowtype;
begin
 select calculator_type::text into q_type from calculator.quotes where id=p_quote_id for update;
 if not found then raise exception 'سفارش یافت نشد'; end if;
 perform public.fn_calculator_archive_assert(q_type);
 if p_action not in ('archive','rename','remove') or p_action is null then raise exception 'عملیات معتبر نیست'; end if;
 select * into current_row from calculator.quote_archives where quote_id=p_quote_id for update;
 if p_action='archive' then
   if current_row.archived_at is not null then raise exception 'سفارش قبلاً بایگانی شده است'; end if;
   v_name:=btrim(p_name);
   if v_name is null or length(v_name) not between 1 and 160 then raise exception 'نام بایگانی باید بین ۱ تا ۱۶۰ نویسه باشد'; end if;
   insert into calculator.quote_archives(quote_id,archive_name,archived_at,updated_at,updated_by)
   values(p_quote_id,v_name,now(),now(),auth.uid()) on conflict(quote_id) do update set archive_name=excluded.archive_name,archived_at=excluded.archived_at,updated_at=excluded.updated_at,updated_by=excluded.updated_by;
 elsif p_action='rename' then
   if current_row.archived_at is null then raise exception 'سفارش در بایگانی نیست'; end if;
   v_name:=btrim(p_name);
   if v_name is null or length(v_name) not between 1 and 160 then raise exception 'نام بایگانی باید بین ۱ تا ۱۶۰ نویسه باشد'; end if;
   update calculator.quote_archives set archive_name=v_name,updated_at=now(),updated_by=auth.uid() where quote_id=p_quote_id;
 else
   if current_row.archived_at is null then raise exception 'سفارش در بایگانی نیست'; end if;
   v_name:=current_row.archive_name;
   update calculator.quote_archives set archived_at=null,updated_at=now(),updated_by=auth.uid() where quote_id=p_quote_id;
 end if;
 insert into calculator.quote_archive_events(quote_id,event_type,archive_name,actor_id) values(p_quote_id,p_action,v_name,auth.uid());
end $$;

create or replace function public.fn_calculator_archive_list(p_type text,p_limit integer default 50,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,calculator as $$
declare lim integer:=least(greatest(coalesce(p_limit,50),1),100); offst integer:=greatest(coalesce(p_offset,0),0); result jsonb;
begin
 perform public.fn_calculator_archive_assert(p_type);
 select jsonb_build_object('rows',coalesce(jsonb_agg(to_jsonb(x) order by x.archived_at desc,x.id desc),'[]'::jsonb), 'count',
   (select count(*) from calculator.quote_archives a join calculator.quotes q on q.id=a.quote_id where a.archived_at is not null and q.calculator_type::text=p_type)) into result
 from (select q.id,q.public_code,q.ams_code,q.am_code,q.customer_name,q.project_title,q.status::text,a.archive_name,a.archived_at
       from calculator.quote_archives a join calculator.quotes q on q.id=a.quote_id
       where a.archived_at is not null and q.calculator_type::text=p_type
       order by a.archived_at desc,q.id desc limit lim offset offst) x;
 return result;
end $$;
revoke all on function public.fn_calculator_archive_change(uuid,text,text),public.fn_calculator_archive_list(text,integer,integer) from public,anon;
grant execute on function public.fn_calculator_archive_change(uuid,text,text),public.fn_calculator_archive_list(text,integer,integer) to authenticated;
notify pgrst,'reload schema';
commit;
