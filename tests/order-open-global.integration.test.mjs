import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import { buildFlatLoanSchedule } from '../src/lib/loanFlatInterest.js';

const db = new PGlite();
await db.exec(`
  create schema if not exists auth;
  create schema if not exists storage;
  do $$ begin create role anon; exception when duplicate_object then null; end $$;
  do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
  do $$ begin create role service_role; exception when duplicate_object then null; end $$;
  create table if not exists auth.users(
    instance_id uuid, id uuid primary key default gen_random_uuid(), aud varchar(255), role varchar(255),
    email varchar(255), encrypted_password varchar(255), email_confirmed_at timestamptz,
    invited_at timestamptz, confirmation_token varchar(255), confirmation_sent_at timestamptz,
    recovery_token varchar(255), recovery_sent_at timestamptz, email_change_token_new varchar(255),
    email_change varchar(255), email_change_sent_at timestamptz, last_sign_in_at timestamptz,
    raw_app_meta_data jsonb, raw_user_meta_data jsonb, is_super_admin boolean, created_at timestamptz,
    updated_at timestamptz, phone text, phone_change_token varchar(255),
    phone_change_sent_at timestamptz, phone_change text, phone_change_confirm_status smallint,
    confirmed_at timestamptz, email_change_token_current varchar(255),
    email_change_confirm_status smallint, banned_until timestamptz,
    reauthentication_token varchar(255), reauthentication_sent_at timestamptz, is_sso_user boolean default false,
    deleted_at timestamptz, is_anonymous boolean default false
  );
  create or replace function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
  $$;
  create or replace function auth.role() returns text language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claim.role',true),''),'service_role')
  $$;
  create table if not exists storage.buckets(
    id text primary key,name text unique not null,public boolean default false,
    file_size_limit bigint,allowed_mime_types text[]
  );
  create table if not exists storage.objects(
    id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),
    name text,metadata jsonb,created_at timestamptz default now()
  );
`);
const files = fs.readdirSync('supabase/migrations').filter(f=>/^\d+_.*\.sql$/.test(f)).sort((a,b)=>Number(a.split('_')[0])-Number(b.split('_')[0]));
for (const file of files) {
  const n = Number(file.split('_')[0]);
  if (n === 116) continue;
  let sql = fs.readFileSync(path.join('supabase/migrations',file),'utf8');
  sql = sql.replace(/notify\s+pgrst\s*,\s*'reload schema'\s*;/gi,'');
  sql = sql.replace(/create\s+extension\s+if\s+not\s+exists\s+pgcrypto\s*;/gi,'');
  try {
    await db.exec(sql);
  } catch (error) {
    console.error('FAILED', file, error.message);
    process.exit(1);
  }
}
await db.exec(fs.readFileSync('SQL_188B_LOAN_FLAT.sql','utf8').replace(/notify\s+pgrst\s*,\s*'reload schema'\s*;/gi,''));
await db.exec(fs.readFileSync('SQL_188C_LOAN_CONVERT.sql','utf8').replace(/notify\s+pgrst\s*,\s*'reload schema'\s*;/gi,''));
console.log('MIGRATIONS_PGLITE_OK');

const admin = '10000000-0000-4000-8000-000000000001';
await db.exec(`
  insert into auth.users(id,email,raw_user_meta_data,raw_app_meta_data,created_at,updated_at)
  values('${admin}','admin@test.local','{"role":"admin","full_name":"Test Admin"}'::jsonb,'{}'::jsonb,now(),now());
  select set_config('request.jwt.claim.sub','${admin}',false);
  select set_config('request.jwt.claim.role','authenticated',false);
  insert into public.finance_bank_accounts(account_name,bank_name,opening_balance)
  values('بانک وام','بانک تست',500000000);
`);

await db.exec(fs.readFileSync('SQL_188D_ORDER_OPEN_KPI.sql','utf8').replace(/notify\s+pgrst\s*,\s*'reload schema'\s*;/gi,''));
const customer=(await db.query(`insert into public.customers(company_name,created_by) values('test',$1) returning id`,[admin])).rows[0].id;
const cat=(await db.query(`select id from public.product_categories where code='TRANSFORMER'`)).rows[0].id;
const ids={trading:[],production:[],rnd:[]};
for(const [path,n] of [['trading',12],['production',6],['rnd',2]]) for(let i=0;i<n;i++) {
 let x=await db.query(`insert into public.orders(order_code,customer_id,sales_path,current_stage,title_fa,registered_at,created_by) values($1,$2,$3,'draft','test',current_date-365,$4) returning id`,[`KPI-${path}-${i}`,customer,path,admin]);ids[path].push(x.rows[0].id);
}
const state=async()=> (await db.query(`select public.fn_orders_open_status_188d() x`)).rows[0].x;
let result=await state();if(result.active_count!==20)throw Error('unlinked jobs must remain open: '+JSON.stringify(result));
let prod=[];for(let i=0;i<6;i++)prod.push((await db.query(`insert into public.production_orders(code,source_order_id,product_category_id,product_name_fa,quantity_planned,status,created_by) values($1,$2,$3,'test',1,$4,$5) returning id`,[`KPI-PRD-${i}`,ids.production[i],cat,i%2?'delivered_to_warehouse':'completed',admin])).rows[0].id);
let rnd=[];for(let i=0;i<2;i++)rnd.push((await db.query(`insert into public.rnd_projects(code,title_fa,source_order_id,status,created_by) values($1,'test',$2,'approved',$3) returning id`,[`KPI-RND-${i}`,ids.rnd[i],admin])).rows[0].id);
result=await state();if(result.active_count!==12||result.operations_completed_ids.length!==8)throw Error('12+8 fixture mismatch: '+JSON.stringify(result));
let stages=(await db.query(`select distinct current_stage from public.orders where id=any($1::uuid[])`,[[...ids.production,...ids.rnd]])).rows;if(stages.length!==1||stages[0].current_stage!=='draft')throw Error('count changed order history');
await db.query(`update public.production_orders set status='in_progress' where id=$1`,[prod[0]]);result=await state();if(result.active_count!==13)throw Error('active production incorrectly excluded');
await db.query(`update public.production_orders set status='completed' where id=$1`,[prod[0]]);
const extra=(await db.query(`insert into public.production_orders(code,source_order_id,product_category_id,product_name_fa,quantity_planned,status,created_by) values('KPI-EXTRA',$1,$2,'test',1,'in_progress',$3) returning id`,[ids.production[0],cat,admin])).rows[0].id;
result=await state();if(result.active_count!==13)throw Error('mixed jobs not preserved');
await db.query(`update public.production_orders set status='completed' where id=$1`,[extra]);
await db.query(`update public.rnd_projects set status='sent_to_production' where id=$1`,[rnd[0]]);result=await state();if(result.active_count!==13)throw Error('handoff without production incorrectly completed');
const follow=(await db.query(`insert into public.production_orders(code,source_rnd_id,product_category_id,product_name_fa,quantity_planned,status,created_by) values('KPI-HANDOFF',$1,$2,'test',1,'in_progress',$3) returning id`,[rnd[0],cat,admin])).rows[0].id;
result=await state();if(result.active_count!==13)throw Error('handoff active incorrectly completed');
await db.query(`update public.production_orders set status='completed' where id=$1`,[follow]);result=await state();if(result.active_count!==12)throw Error('completed handoff not recognized');
await db.query(`update public.production_orders set status='cancelled' where id=$1`,[follow]);result=await state();if(result.active_count!==13)throw Error('cancelled production treated as complete');
await db.query(`update public.production_orders set status='completed' where id=$1`,[follow]);
await db.query(`update public.orders set production_order_id=$2 where id=$1`,[ids.production[1],prod[0]]);result=await state();if(result.active_count!==13)throw Error('conflicting job link incorrectly completed');
await db.query(`update public.orders set production_order_id=null where id=$1`,[ids.production[1]]);
await db.query(`update public.production_orders set source_rnd_id=$2 where id=$1`,[prod[1],rnd[0]]);result=await state();if(result.active_count!==14)throw Error('cross-order rnd/production conflict incorrectly completed: '+result.active_count);
await db.query(`update public.production_orders set source_rnd_id=null where id=$1`,[prod[1]]);

const acl=(await db.query(`select has_function_privilege('anon','public.fn_orders_open_status_188d()','execute') a`)).rows[0];if(acl.a)throw Error('anon execute leak');
await db.query(`select set_config('request.jwt.claim.role','authenticated',false),set_config('request.jwt.claim.sub','',false)`);let denied=false;try{await state();}catch{denied=true;}if(!denied)throw Error('unauthenticated query accepted');
await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[admin]);
await db.query(`insert into public.orders(order_code,customer_id,sales_path,current_stage,title_fa,registered_at,created_by)
 select 'KPI-BULK-'||g,$1,'trading','draft','test',current_date-730,$2 from generate_series(1,2001) g`,[customer,admin]);
result=await state();if(result.active_count!==2013)throw Error('global count truncated at 2000: '+result.active_count);
await db.exec(fs.readFileSync('SQL_188D_ORDER_OPEN_KPI.sql','utf8').replace(/notify\s+pgrst\s*,\s*'reload schema'\s*;/gi,''));
result=await state();if(result.active_count!==2013)throw Error('repeat installation changed data');
console.log('OPEN_ORDER_GLOBAL_ALL_TIME_12_AND_COMPLETION_SAFETY_OK');
await db.close();process.exit(0);
