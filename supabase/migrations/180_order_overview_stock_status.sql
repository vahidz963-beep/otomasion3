-- Derive the overview stock indicator from the same stock source used by order details.
-- Unmapped service/product lines remain unknown; insufficient or other-reserved stock is short.
create or replace function public.fn_orders_fast_overview(
  p_date_from date default null,
  p_date_to date default null,
  p_sales_path text default null,
  p_limit integer default 200
)
returns table (
  id uuid,
  order_code text,
  customer_id uuid,
  customer_name text,
  contact_phone text,
  customer_city text,
  preferred_contact_channel text,
  acquisition_source text,
  sales_path text,
  current_stage text,
  current_stage_name_fa text,
  workflow_template_id uuid,
  workflow_template_name text,
  total_stages bigint,
  done_stages bigint,
  progress_percent numeric,
  registered_at date,
  expected_delivery_date date,
  days_to_delivery integer,
  delivery_status text,
  stock_short_items bigint,
  stock_unknown_items bigint,
  stock_status text,
  proforma_count bigint,
  invoice_count bigint,
  invoiced_amount numeric,
  paid_amount numeric,
  balance_amount numeric,
  financial_status text,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and not public.is_active_user() then
    raise exception 'Access denied';
  end if;

  return query
  with limited_orders as (
    select
      o.id,
      o.order_code,
      o.customer_id,
      o.sales_path,
      o.current_stage,
      o.workflow_template_id,
      o.registered_at,
      o.expected_delivery_date,
      o.is_cancelled,
      o.customer_phone_snapshot,
      o.customer_city_snapshot,
      o.contact_channel,
      o.created_at,
      o.updated_at,
      c.company_name,
      c.contact_phone,
      c.city,
      c.preferred_contact_channel,
      c.acquisition_source
    from public.orders o
    join public.customers c on c.id = o.customer_id
    where (p_date_from is null or o.registered_at >= p_date_from)
      and (p_date_to is null or o.registered_at <= p_date_to)
      and (p_sales_path is null or p_sales_path = '' or o.sales_path::text = p_sales_path)
    order by o.registered_at desc, o.created_at desc
    limit greatest(1, least(coalesce(p_limit, 200), 2000))
  ), stage_counts as (
    select
      osi.order_id,
      count(*) as total_stages,
      count(*) filter (where osi.status = 'done') as done_stages,
      count(*) filter (where osi.status = 'current') as current_stage_count
    from public.order_stage_instances osi
    join limited_orders lo on lo.id = osi.order_id
    group by osi.order_id
  ), stock_summary as (
    select
      v.order_id,
      count(*) filter (where v.stock_status in ('short','reserved_by_others')) as short_items,
      count(*) filter (where v.stock_status in ('no_code','invalid_code')) as unknown_items
    from public.v_order_stock_status v
    join limited_orders lo on lo.id = v.order_id
    group by v.order_id
  ), finance_summary as (
    select
      d.related_order_id as order_id,
      coalesce(sum(d.total_amount) filter (where d.document_type in ('sales_invoice','debit_note') and d.status <> 'void'), 0) as invoiced_amount,
      coalesce(sum(d.paid_amount) filter (where d.document_type in ('sales_invoice','debit_note') and d.status <> 'void'), 0) as paid_amount,
      coalesce(sum(d.balance_amount) filter (where d.document_type in ('sales_invoice','debit_note') and d.status <> 'void'), 0) as balance_amount,
      count(*) filter (where d.document_type = 'sales_proforma' and d.status <> 'void') as proforma_count,
      count(*) filter (where d.document_type = 'sales_invoice' and d.status <> 'void') as invoice_count
    from public.finance_documents d
    join limited_orders lo on lo.id = d.related_order_id
    group by d.related_order_id
  )
  select
    lo.id,
    lo.order_code,
    lo.customer_id,
    lo.company_name as customer_name,
    coalesce(lo.customer_phone_snapshot, lo.contact_phone) as contact_phone,
    coalesce(lo.customer_city_snapshot, lo.city) as customer_city,
    coalesce(lo.contact_channel::text, lo.preferred_contact_channel::text) as preferred_contact_channel,
    lo.acquisition_source,
    lo.sales_path::text as sales_path,
    lo.current_stage,
    coalesce(osi.stage_name_fa, osd.stage_name_fa, lo.current_stage) as current_stage_name_fa,
    lo.workflow_template_id,
    wt.name_fa as workflow_template_name,
    coalesce(sc.total_stages, 0) as total_stages,
    coalesce(sc.done_stages, 0) as done_stages,
    case when coalesce(sc.total_stages, 0) > 0
         then round(((coalesce(sc.done_stages, 0) + coalesce(sc.current_stage_count, 0))::numeric / sc.total_stages) * 100, 1)
         else 0 end as progress_percent,
    lo.registered_at,
    lo.expected_delivery_date,
    (lo.expected_delivery_date - current_date)::integer as days_to_delivery,
    case
      when lo.is_cancelled then 'cancelled'
      when lo.current_stage = 'closed' or coalesce(tpl_step.is_terminal, osd.is_terminal, false) then 'closed'
      when lo.expected_delivery_date < current_date then 'late'
      when lo.expected_delivery_date <= current_date + 3 then 'due_soon'
      else 'on_track'
    end as delivery_status,
    coalesce(ss.short_items, 0) as stock_short_items,
    coalesce(ss.unknown_items, 0) as stock_unknown_items,
    case
      when coalesce(ss.short_items, 0) > 0 then 'short'
      when coalesce(ss.unknown_items, 0) > 0 then 'unknown'
      else 'available'
    end as stock_status,
    coalesce(fs.proforma_count, 0) as proforma_count,
    coalesce(fs.invoice_count, 0) as invoice_count,
    coalesce(fs.invoiced_amount, 0) as invoiced_amount,
    coalesce(fs.paid_amount, 0) as paid_amount,
    coalesce(fs.balance_amount, 0) as balance_amount,
    case
      when coalesce(fs.invoice_count, 0) = 0 and coalesce(fs.proforma_count, 0) = 0 then 'none'
      when coalesce(fs.balance_amount, 0) <= 0 and coalesce(fs.invoice_count, 0) > 0 then 'paid'
      when coalesce(fs.paid_amount, 0) > 0 then 'partial'
      when coalesce(fs.invoice_count, 0) > 0 then 'invoiced'
      else 'proforma'
    end as financial_status,
    lo.created_at,
    lo.updated_at
  from limited_orders lo
  left join public.order_workflow_templates wt on wt.id = lo.workflow_template_id
  left join stage_counts sc on sc.order_id = lo.id
  left join stock_summary ss on ss.order_id = lo.id
  left join finance_summary fs on fs.order_id = lo.id
  left join public.order_stage_instances osi on osi.order_id = lo.id and osi.stage_key = lo.current_stage
  left join public.order_workflow_template_steps tpl_step on tpl_step.id = osi.template_step_id
  left join public.order_status_definitions osd on osd.sales_path = lo.sales_path and osd.stage_key = lo.current_stage
  order by lo.registered_at desc, lo.created_at desc;
end;
$$;

create or replace function public.fn_orders_sales_overview_2000(
  p_date_from date default null,
  p_date_to date default null,
  p_sales_path text default null,
  p_limit integer default 200
)
returns table (
  id uuid,
  order_code text,
  customer_id uuid,
  customer_name text,
  contact_phone text,
  customer_city text,
  preferred_contact_channel text,
  acquisition_source text,
  sales_path text,
  current_stage text,
  current_stage_name_fa text,
  workflow_template_id uuid,
  workflow_template_name text,
  total_stages bigint,
  done_stages bigint,
  progress_percent numeric,
  registered_at date,
  expected_delivery_date date,
  days_to_delivery integer,
  delivery_status text,
  stock_short_items bigint,
  stock_unknown_items bigint,
  stock_status text,
  proforma_count bigint,
  invoice_count bigint,
  invoiced_amount numeric,
  paid_amount numeric,
  balance_amount numeric,
  financial_status text,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.fn_has_full_orders_module_access() then
    raise exception 'Access denied';
  end if;

  return query
  with limited_orders as (
    select
      o.id,
      o.order_code,
      o.customer_id,
      o.sales_path,
      o.current_stage,
      o.workflow_template_id,
      o.registered_at,
      o.expected_delivery_date,
      o.is_cancelled,
      o.customer_phone_snapshot,
      o.customer_city_snapshot,
      o.contact_channel,
      o.created_at,
      o.updated_at,
      c.company_name,
      c.contact_phone,
      c.city,
      c.preferred_contact_channel,
      c.acquisition_source
    from public.orders o
    join public.customers c on c.id = o.customer_id
    where (p_date_from is null or o.registered_at >= p_date_from)
      and (p_date_to is null or o.registered_at <= p_date_to)
      and (p_sales_path is null or p_sales_path = '' or o.sales_path::text = p_sales_path)
    order by o.registered_at desc, o.created_at desc
    limit greatest(1, least(coalesce(p_limit, 2000), 2000))
  ), stage_counts as (
    select
      osi.order_id,
      count(*) as total_stages,
      count(*) filter (where osi.status = 'done') as done_stages,
      count(*) filter (where osi.status = 'current') as current_stage_count
    from public.order_stage_instances osi
    join limited_orders lo on lo.id = osi.order_id
    group by osi.order_id
  ), stock_summary as (
    select
      v.order_id,
      count(*) filter (where v.stock_status in ('short','reserved_by_others')) as short_items,
      count(*) filter (where v.stock_status in ('no_code','invalid_code')) as unknown_items
    from public.v_order_stock_status v
    join limited_orders lo on lo.id = v.order_id
    group by v.order_id
  ), finance_summary as (
    select
      d.related_order_id as order_id,
      coalesce(sum(d.total_amount) filter (where d.document_type in ('sales_invoice','debit_note') and d.status <> 'void'), 0) as invoiced_amount,
      coalesce(sum(d.paid_amount) filter (where d.document_type in ('sales_invoice','debit_note') and d.status <> 'void'), 0) as paid_amount,
      coalesce(sum(d.balance_amount) filter (where d.document_type in ('sales_invoice','debit_note') and d.status <> 'void'), 0) as balance_amount,
      count(*) filter (where d.document_type = 'sales_proforma' and d.status <> 'void') as proforma_count,
      count(*) filter (where d.document_type = 'sales_invoice' and d.status <> 'void') as invoice_count
    from public.finance_documents d
    join limited_orders lo on lo.id = d.related_order_id
    group by d.related_order_id
  )
  select
    lo.id,
    lo.order_code,
    lo.customer_id,
    lo.company_name as customer_name,
    coalesce(lo.customer_phone_snapshot, lo.contact_phone) as contact_phone,
    coalesce(lo.customer_city_snapshot, lo.city) as customer_city,
    coalesce(lo.contact_channel::text, lo.preferred_contact_channel::text) as preferred_contact_channel,
    lo.acquisition_source,
    lo.sales_path::text as sales_path,
    lo.current_stage,
    coalesce(osi.stage_name_fa, osd.stage_name_fa, lo.current_stage) as current_stage_name_fa,
    lo.workflow_template_id,
    wt.name_fa as workflow_template_name,
    coalesce(sc.total_stages, 0) as total_stages,
    coalesce(sc.done_stages, 0) as done_stages,
    case when coalesce(sc.total_stages, 0) > 0
         then round(((coalesce(sc.done_stages, 0) + coalesce(sc.current_stage_count, 0))::numeric / sc.total_stages) * 100, 1)
         else 0 end as progress_percent,
    lo.registered_at,
    lo.expected_delivery_date,
    (lo.expected_delivery_date - current_date)::integer as days_to_delivery,
    case
      when lo.is_cancelled then 'cancelled'
      when lo.current_stage = 'closed' or coalesce(tpl_step.is_terminal, osd.is_terminal, false) then 'closed'
      when lo.expected_delivery_date < current_date then 'late'
      when lo.expected_delivery_date <= current_date + 3 then 'due_soon'
      else 'on_track'
    end as delivery_status,
    coalesce(ss.short_items, 0) as stock_short_items,
    coalesce(ss.unknown_items, 0) as stock_unknown_items,
    case
      when coalesce(ss.short_items, 0) > 0 then 'short'
      when coalesce(ss.unknown_items, 0) > 0 then 'unknown'
      else 'available'
    end as stock_status,
    coalesce(fs.proforma_count, 0) as proforma_count,
    coalesce(fs.invoice_count, 0) as invoice_count,
    coalesce(fs.invoiced_amount, 0) as invoiced_amount,
    coalesce(fs.paid_amount, 0) as paid_amount,
    coalesce(fs.balance_amount, 0) as balance_amount,
    case
      when coalesce(fs.invoice_count, 0) = 0 and coalesce(fs.proforma_count, 0) = 0 then 'none'
      when coalesce(fs.balance_amount, 0) <= 0 and coalesce(fs.invoice_count, 0) > 0 then 'paid'
      when coalesce(fs.paid_amount, 0) > 0 then 'partial'
      when coalesce(fs.invoice_count, 0) > 0 then 'invoiced'
      else 'proforma'
    end as financial_status,
    lo.created_at,
    lo.updated_at
  from limited_orders lo
  left join public.order_workflow_templates wt on wt.id = lo.workflow_template_id
  left join stage_counts sc on sc.order_id = lo.id
  left join stock_summary ss on ss.order_id = lo.id
  left join finance_summary fs on fs.order_id = lo.id
  left join public.order_stage_instances osi on osi.order_id = lo.id and osi.stage_key = lo.current_stage
  left join public.order_workflow_template_steps tpl_step on tpl_step.id = osi.template_step_id
  left join public.order_status_definitions osd on osd.sales_path = lo.sales_path and osd.stage_key = lo.current_stage
  order by lo.registered_at desc, lo.created_at desc;
end;
$$;

notify pgrst, 'reload schema';
