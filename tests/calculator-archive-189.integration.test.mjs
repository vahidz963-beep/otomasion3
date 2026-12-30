import {PGlite} from '@electric-sql/pglite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();
try {
await db.exec(`create schema calculator; create schema auth; create role anon; create role authenticated;
create function auth.uid() returns uuid language sql stable as $$ select case when current_setting('test.login',true)='false' then null else 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid end $$;
create function public.fn_calculator_assert_role(text[]) returns void language plpgsql as $$ begin if current_setting('test.allowed',true)='false' then raise exception 'access denied'; end if; end $$;
create function public.has_role(text[]) returns boolean language sql stable as $$ select coalesce(current_setting('test.allowed',true),'true') <> 'false' $$;
create table calculator.quotes(id uuid primary key, public_code text,ams_code text,am_code text,calculator_type text,source text,status text,order_type text,quantity int,customer_name text,customer_phone text,project_title text,site_order_id text,order_id uuid,production_order_id uuid,public_result_snapshot jsonb,inventory_snapshot jsonb,input_snapshot jsonb,engineering_snapshot jsonb,pricing_snapshot jsonb,created_at timestamptz,expires_at timestamptz,reserved_at timestamptz,consumed_at timestamptz);
insert into calculator.quotes(id,public_code,calculator_type,project_title,created_at) values ('11111111-1111-1111-1111-111111111111','TR1','transformer','original','2025-01-01'),('22222222-2222-2222-2222-222222222222','BD1','board','board original','2025-01-01');`);
await db.exec(fs.readFileSync('supabase/migrations/171_calculator_transformer_orders.sql','utf8'));
const m=fs.readFileSync('supabase/migrations/189_calculator_quote_archive.sql','utf8');
await db.exec(m); await db.exec(m);
const id='11111111-1111-1111-1111-111111111111',board='22222222-2222-2222-2222-222222222222';
const exec=(sql,params=[])=>db.query(sql,params);
const change=(i,action,name=null)=>exec('select public.fn_calculator_archive_change($1,$2,$3)',[i,action,name]);
const list=async(type,limit=50,offset=0)=>(await exec('select public.fn_calculator_archive_list($1,$2,$3) as r',[type,limit,offset])).rows[0].r;
await assert.rejects(()=>change(id,'archive',' '),/نام بایگانی/);
await change(id,'archive','  طرح ویژه  ');await change(board,'archive','برد ویژه');
assert.equal((await list('transformer')).rows[0].archive_name,'طرح ویژه');
assert.equal((await list('board')).rows[0].id,board);
assert.equal((await list('transformer',1,1)).rows.length,0);
assert.equal((await exec('select public.fn_calculator_list_transformer_quotes(200) as r')).rows[0].r[0].id,id, 'archive must not remove original');
await assert.rejects(()=>change(id,'archive','duplicate'),/قبلاً/);
await change(id,'rename','نام جدید');assert.equal((await list('transformer')).rows[0].archive_name,'نام جدید');
assert.equal((await exec('select project_title from calculator.quotes where id=$1',[id])).rows[0].project_title,'original');
await change(id,'remove');assert.equal((await list('transformer')).count,0);assert.equal((await list('board')).count,1);
assert.equal((await exec('select public.fn_calculator_list_transformer_quotes(200) as r')).rows[0].r[0].id,id);
assert.deepEqual((await exec('select event_type from calculator.quote_archive_events where quote_id=$1 order by id',[id])).rows.map(r=>r.event_type),['archive','rename','remove']);
await change(id,'archive','دوباره'); assert.equal((await list('transformer')).count,1);
await exec(`insert into calculator.quotes(id,public_code,calculator_type,created_at)
 select md5('page-'||i::text)::uuid,'P-'||i,'transformer',now() from generate_series(1,105) i`);
await exec(`insert into calculator.quote_archives(quote_id,archive_name,archived_at)
 select id,public_code,now() from calculator.quotes where public_code like 'P-%'`);
assert.equal((await list('transformer',50,0)).rows.length,50);
assert.equal((await list('transformer',50,50)).rows.length,50);
assert.equal((await list('transformer',50,100)).rows.length,6);
assert.equal((await list('transformer',50,0)).count,106);

const grants=(await exec("select has_function_privilege('anon','public.fn_calculator_archive_change(uuid,text,text)','execute') anon,has_function_privilege('authenticated','public.fn_calculator_archive_change(uuid,text,text)','execute') auth,has_table_privilege('authenticated','calculator.quote_archives','select') raw")).rows[0];assert.deepEqual(grants,{anon:false,auth:true,raw:false});
await exec("select set_config('test.allowed','false',false)");await assert.rejects(()=>list('board'),/دسترسی/);await assert.rejects(()=>change(id,'remove'),/access denied/);
await exec("select set_config('test.allowed','true',false),set_config('test.login','false',false)");await assert.rejects(()=>list('transformer'),/ورود/);
console.log('ARCHIVE_DATABASE_ROLE_RENAME_REMOVE_NO_ORIGINAL_CHANGE_OK');
} finally {await db.close()}
