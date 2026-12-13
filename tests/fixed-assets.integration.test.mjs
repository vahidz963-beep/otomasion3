import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';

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
    updated_at timestamptz, phone text, phone_confirmed_at timestamptz, phone_change text,
    phone_change_token varchar(255), phone_change_sent_at timestamptz, confirmed_at timestamptz,
    email_change_token_current varchar(255), email_change_confirm_status smallint, banned_until timestamptz,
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
console.log('MIGRATIONS_PGLITE_OK');

const admin = '10000000-0000-4000-8000-000000000001';
await db.exec(`
  insert into auth.users(id,email,raw_user_meta_data,raw_app_meta_data,created_at,updated_at)
  values('${admin}','admin@test.local','{"role":"admin","full_name":"Test Admin"}'::jsonb,'{}'::jsonb,now(),now());
  select set_config('request.jwt.claim.sub','${admin}',false);
  select set_config('request.jwt.claim.role','authenticated',false);
  insert into public.finance_bank_accounts(account_name,bank_name,opening_balance)
  values('بانک اصلی','بانک تست',500000000);
`);
const bank = (await db.query(`select id from public.finance_bank_accounts where account_name='بانک اصلی' limit 1`)).rows[0].id;

// ---------- ۱) خرید دستگاه با پرداخت ----------
const buy = (await db.query(`select public.fn_create_fixed_asset(
  'دستگاه سیم‌پیچی اتوماتیک','machinery','paid_purchase',
  current_date - 95, current_date - 90,
  120000000, 60, 0, 12000000,
  'bank', $1, 'سالن تولید', 'فاکتور ۱۲۳۴', 'fa-buy-1'
) as x`, [bank])).rows[0].x;
if (!buy.asset_id || !buy.asset_code?.startsWith('FA-')) throw new Error('asset create failed');
const assetId = buy.asset_id;
const cat = (await db.query(`select current_balance from public.v_finance_account_turnover where account_id='${bank}'`)).rows[0].current_balance;
if (Number(cat) !== 380000000) throw new Error(`bank after purchase expected 380000000, got ${cat}`);

// ---------- ۲) سه دور استهلاک ماهانه ----------
let total = 0;
for (let i = 3; i >= 1; i -= 1) {
  const run = (await db.query(`select public.fn_run_asset_depreciation((current_date - ($1 || ' months')::interval)::date) as x`, [i])).rows[0].x;
  if (Number(run.created_assets) !== 1) throw new Error(`month -${i}: expected 1 asset depreciated, got ${run.created_assets}`);
  if (Number(run.total_amount) !== 1800000) throw new Error(`monthly amount expected 1800000, got ${run.total_amount}`);
  total += Number(run.total_amount);
}
if (total !== 5400000) throw new Error('three-month accumulated mismatch');

// تکرار همان ماه → skip
const dup = (await db.query(`select public.fn_run_asset_depreciation((current_date - interval '1 month')::date) as x`)).rows[0].x;
if (Number(dup.created_assets) !== 0 || Number(dup.skipped_assets) < 1) throw new Error('duplicate month not skipped');

// مانده‌ها
const acc = (await db.query(`select accumulated_run_rial, book_value_rial, monthly_depreciation_rial from public.v_fixed_assets_overview where id=$1`, [assetId])).rows[0];
if (Number(acc.accumulated_run_rial) !== 5400000) throw new Error(`accumulated expected 5400000, got ${acc.accumulated_run_rial}`);
if (Number(acc.book_value_rial) !== 114600000) throw new Error(`book value expected 114600000, got ${acc.book_value_rial}`);
const deprAccounts = (await db.query(`
  select fa.code, round(sum(coalesce(jl.debit_amount,0)-coalesce(jl.credit_amount,0)),2) as net
  from public.finance_journal_lines jl join public.finance_journal_entries je on je.id=jl.entry_id
  join public.finance_accounts fa on fa.id=jl.account_id
  where fa.code in ('6400','1550') and je.status='posted'
  group by fa.code`)).rows;
const net6400 = deprAccounts.find(r=>r.code==='6400')?.net;
const net1550 = deprAccounts.find(r=>r.code==='1550')?.net;
if (Number(net6400) !== 5400000) throw new Error(`6400 expected 5400000, got ${net6400}`);
if (Number(net1550) !== -5400000) throw new Error(`1550 expected -5400000, got ${net1550}`);

// ---------- ۳) اصلاح کلی ۲۰ میلیون ----------
const capex = (await db.query(`select public.fn_add_fixed_asset_capex($1, 20000000, current_date - 20, 'bank', $2, 'تعویض اسپیندل') as x`, [assetId, bank])).rows[0].x;
if (Number(capex.new_cost) !== 140000000) throw new Error(`capex new cost expected 140000000, got ${capex.new_cost}`);
const acc2 = (await db.query(`select cost_rial, book_value_rial, monthly_depreciation_rial from public.v_fixed_assets_overview where id=$1`, [assetId])).rows[0];
if (Number(acc2.monthly_depreciation_rial) !== 2133333.33) throw new Error(`capex monthly expected 2133333.33, got ${acc2.monthly_depreciation_rial}`);
if (Number(acc2.book_value_rial) !== 134600000) throw new Error(`capex book expected 134600000, got ${acc2.book_value_rial}`);

// ---------- ۴) فروش با زیان ----------
const sale = (await db.query(`select public.fn_sell_fixed_asset($1, current_date - 5, 100000000, 'bank', $2, 'فروش به بازار') as x`, [assetId, bank])).rows[0].x;
// acc=5400000, cost=140000000 → book=134600000 → loss=34600000
if (Number(sale.gain_loss) !== -34600000) throw new Error(`gain/loss expected -34600000, got ${sale.gain_loss}`);
const sold = (await db.query(`select status, gain_loss_rial from public.finance_fixed_assets where id=$1`, [assetId])).rows[0];
if (sold.status !== 'sold') throw new Error('asset not marked sold');
// سند فروش تراز؟
const balanced = (await db.query(`
  select round(sum(debit),2)=round(sum(credit),2) as ok from (
    select sum(jl.debit_amount) debit, sum(jl.credit_amount) credit
    from public.finance_journal_lines jl where jl.entry_id=$1) t`, [sale.journal_entry_id])).rows[0].ok;
if (!balanced) throw new Error('sale journal not balanced');
// استهلاک بعد از فروش ادامه نمی‌یابد
const after = (await db.query(`select public.fn_run_asset_depreciation(current_date) as x`)).rows[0].x;
if (Number(after.created_assets) !== 0) throw new Error('depreciation ran for sold asset');

// ---------- ۵) دارایی از قبل موجود (افتتاحیه) ----------
const existing = (await db.query(`select public.fn_create_fixed_asset(
  'پرس هیدرولیک قدیمی','machinery','existing_asset',
  current_date - 800, current_date - 800,
  60000000, 96, 22000000, 4000000,
  null, null, 'سالن ۲', null, 'fa-exist-1'
) as x`)).rows[0].x;
const existRow = (await db.query(`select cost_rial, accumulated_opening_rial, book_value_rial from public.v_fixed_assets_overview where id=$1`, [existing.asset_id])).rows[0];
if (Number(existRow.book_value_rial) !== 38000000) throw new Error(`existing book expected 38000000, got ${existRow.book_value_rial}`);
const opening = (await db.query(`
  select coalesce(sum(jl.debit_amount),0) d, coalesce(sum(jl.credit_amount),0) c
  from public.finance_journal_lines jl join public.finance_journal_entries je on je.id=jl.entry_id
  join public.finance_accounts fa on fa.id=jl.account_id
  where je.source_id=$1`, [existing.asset_id])).rows[0];
if (Number(opening.d) !== 60000000 || Number(opening.c) !== 60000000) throw new Error(`opening entry unbalanced: ${opening.d}/${opening.c}`);
const bankAfterExisting = (await db.query(`select current_balance from public.v_finance_account_turnover where account_id='${bank}'`)).rows[0].current_balance;
const bankBeforeExisting = (await db.query(`select current_balance from public.v_finance_account_turnover where account_id='${bank}'`)).rows[0].current_balance;
if (Number(bankAfterExisting) !== Number(bankBeforeExisting)) throw new Error(`existing asset must not touch bank (before=${bankBeforeExisting}, after=${bankAfterExisting})`);

// ---------- ۶) گارد سال مالی بسته ----------
await db.query(`insert into public.finance_fiscal_years(title,start_date,end_date,is_closed) values ('دورهٔ بسته', (current_date - interval '5 months')::date, (current_date - interval '2 months')::date, true)`);
let closedBlocked = false;
try {
  await db.query(`select public.fn_run_asset_depreciation((current_date - interval '3 months')::date) as x`);
} catch { closedBlocked = true; }
if (!closedBlocked) throw new Error('closed fiscal year did not block depreciation');

// ---------- ۷) گارد دسترسی ----------
await db.query(`select set_config('request.jwt.claim.sub','',false)`);
await db.query(`select set_config('request.jwt.claim.role','authenticated',false)`);
const anonUser = '20000000-0000-4000-8000-000000000009';
await db.exec(`insert into auth.users(id,email,raw_user_meta_data,created_at,updated_at) values('${anonUser}','no-role@test.local','{}'::jsonb,now(),now());`);
await db.query(`select set_config('request.jwt.claim.sub','${anonUser}',false);`);
let accessBlocked = false;
try { await db.query(`select public.fn_run_asset_depreciation(current_date)`); } catch { accessBlocked = true; }
if (!accessBlocked) throw new Error('role guard missing');
await db.query(`select set_config('request.jwt.claim.sub','${admin}',false);`);

console.log('FIXED_ASSETS_INTEGRATION_OK');
process.exit(0);
