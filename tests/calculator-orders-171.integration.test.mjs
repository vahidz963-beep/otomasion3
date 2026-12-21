import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
try {
await db.exec(`create schema calculator; create role anon; create role authenticated;
create function public.fn_calculator_assert_role(text[]) returns void language plpgsql as $$ begin if current_setting('test.allowed',true)='false' then raise exception 'access denied'; end if; end $$;
create table calculator.quotes(id int, public_code text, ams_code text, am_code text, calculator_type text,source text,status text,order_type text,quantity int,customer_name text,customer_phone text,project_title text,site_order_id text,order_id text,production_order_id text,public_result_snapshot jsonb,inventory_snapshot jsonb,created_at timestamptz,reserved_at timestamptz,consumed_at timestamptz);
insert into calculator.quotes(id,public_code,calculator_type,created_at) values (1,'TR1','transformer','2024-01-01'),(2,'BD1','board','2026-01-01'),(3,'BD2','board','2026-01-02'),(4,'TR2','transformer','2025-01-01');`);
await db.exec(fs.readFileSync('supabase/migrations/171_calculator_transformer_orders.sql','utf8').replace(/notify pgrst, 'reload schema';/i,''));
let r=(await db.query('select public.fn_calculator_list_transformer_quotes(2) as result')).rows[0].result;
assert.deepEqual(r.map(x=>x.public_code),['TR2','TR1']);
r=(await db.query('select public.fn_calculator_list_transformer_quotes(1) as result')).rows[0].result;
assert.deepEqual(r.map(x=>x.public_code),['TR2']);
const grants=(await db.query("select has_function_privilege('anon','public.fn_calculator_list_transformer_quotes(integer)','execute') anon,has_function_privilege('authenticated','public.fn_calculator_list_transformer_quotes(integer)','execute') auth")).rows[0];
assert.equal(grants.anon,false);assert.equal(grants.auth,true);
await db.exec("select set_config('test.allowed','false',false)");
await assert.rejects(()=>db.query('select public.fn_calculator_list_transformer_quotes(2)'),/access denied/);
console.log('CALCULATOR_171_DB_FILTER_PERMISSION_FIXTURE_OK');
} finally { await db.close(); }
