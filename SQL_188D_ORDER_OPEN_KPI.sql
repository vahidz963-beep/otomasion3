-- 188D: global open-order KPI; never updates or closes any orders.
begin;
create or replace function public.fn_orders_open_status_188d()
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare v_result jsonb;
begin
 if coalesce(auth.role(),'')<>'service_role' and not public.is_active_user() then raise exception 'Access denied';end if;
 with base as (
  select o.id,o.sales_path::text sales_path,o.current_stage,o.is_cancelled,o.registered_at,o.created_at,
    o.production_order_id,o.rnd_project_id,
    coalesce(t.is_terminal,d.is_terminal,false) is_terminal
  from public.orders o
  join public.customers c on c.id=o.customer_id
  left join public.order_stage_instances i on i.order_id=o.id and i.stage_key=o.current_stage
  left join public.order_workflow_template_steps t on t.id=i.template_step_id
  left join public.order_status_definitions d on d.sales_path=o.sales_path and d.stage_key=o.current_stage
 ), rlink as (
  select b.id order_id,r.id,r.status::text status,
    (r.source_order_id is not null and r.source_order_id<>b.id) conflict
  from base b join public.rnd_projects r on r.source_order_id=b.id or r.id=b.rnd_project_id
  where b.sales_path in ('production','rnd')
 ), plink as (
  select b.id order_id,p.id,p.status::text status,
    ((p.source_order_id is not null and p.source_order_id<>b.id)
     or exists(select 1 from public.rnd_projects cross_rnd where cross_rnd.id=p.source_rnd_id
       and cross_rnd.source_order_id is not null and cross_rnd.source_order_id<>b.id)) conflict
  from base b join public.production_orders p
   on p.source_order_id=b.id or p.id=b.production_order_id
      or exists(select 1 from rlink r where r.order_id=b.id and r.id=p.source_rnd_id)
  where b.sales_path in ('production','rnd')
 ), ps as (
  select order_id,count(*) n,bool_and(not conflict and status in ('completed','delivered_to_warehouse')) all_completed
  from plink group by order_id
 ), rs as (
  select r.order_id,count(*) n,
    bool_and(not r.conflict and (r.status='approved' or (r.status='sent_to_production'
      and exists(select 1 from public.production_orders p where p.source_rnd_id=r.id)
      and not exists(select 1 from public.production_orders p where p.source_rnd_id=r.id
        and (p.status::text not in ('completed','delivered_to_warehouse') or (p.source_order_id is not null and p.source_order_id<>r.order_id)))))) all_completed
  from rlink r group by r.order_id
 ), classified as (
  select b.*,
    case when b.sales_path='production' then coalesce(ps.n,0)>0 and coalesce(ps.all_completed,false)
          and (coalesce(rs.n,0)=0 or coalesce(rs.all_completed,false))
         when b.sales_path='rnd' then coalesce(rs.n,0)>0 and coalesce(rs.all_completed,false)
          and (coalesce(ps.n,0)=0 or coalesce(ps.all_completed,false))
         else false end completed_operations
  from base b left join ps on ps.order_id=b.id left join rs on rs.order_id=b.id
 ), numbered as (
  select *,row_number() over (order by registered_at desc,created_at desc,id desc) rn from classified
 )
 select jsonb_build_object(
  'active_count',count(*) filter(where not is_cancelled and current_stage<>'closed' and not is_terminal and not completed_operations),
  'order_count',count(*),
  'operations_completed_ids',coalesce(jsonb_agg(id order by rn) filter(where rn<=2000 and not is_cancelled and current_stage<>'closed' and not is_terminal and completed_operations),'[]'::jsonb)
 ) into v_result from numbered;
 return v_result;
end $$;
revoke all on function public.fn_orders_open_status_188d() from public,anon;
grant execute on function public.fn_orders_open_status_188d() to authenticated,service_role;
notify pgrst,'reload schema';
commit;
