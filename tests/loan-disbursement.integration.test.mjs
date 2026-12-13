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
const bank = (await db.query(`select id from public.finance_bank_accounts where account_name='بانک وام' limit 1`)).rows[0].id;
async function bankBalance() { return Number((await db.query(`select current_balance from public.v_finance_account_turnover where account_id='${bank}'`)).rows[0].current_balance); }
async function accNet(code) { return Number((await db.query(`
  select round(sum(coalesce(jl.debit_amount,0)-coalesce(jl.credit_amount,0)),2) as net
  from public.finance_journal_lines jl join public.finance_journal_entries je on je.id=jl.entry_id
  join public.finance_accounts fa on fa.id=jl.account_id
  where fa.code='${code}' and je.status='posted'`)).rows[0].net); }

// ---------- ۱) وام قدیمی (بدون ستون‌های جدید) — باید دست‌نخورده کار کند ----------
await db.query(`insert into public.finance_loans(title_fa,lender_name,lender_type,principal_amount,total_payable_amount,installment_count,installment_interval_months,received_date,first_due_date)
  values('وام قدیمی بدون واریز','بانک ملت','bank',300000000,330000000,12,1,current_date - 400,current_date - 370)`);
const oldLoan = (await db.query(`select id from public.finance_loans where title_fa='وام قدیمی بدون واریز'`)).rows[0].id;
const oldLoanRow = (await db.query(`select disbursement_payment_id, disbursement_amount from public.v_finance_loan_overview where id='${oldLoan}'`)).rows[0];
if (oldLoanRow.disbursement_payment_id !== null || oldLoanRow.disbursement_amount !== null) throw new Error('old loan must stay untouched (null disbursement columns)');

// پرداخت قسط با الگوی قدیمی: سند بدون تفکیک، کل مبلغ در 2010
const oldPay = (await db.query(`insert into public.finance_payments(direction,method,status,payment_date,amount,currency,bank_account_id,source_module,description,created_by)
  values('payment','loan_payment','draft',current_date - 360,30000000,'IRR',$1,'accounting','قسط قدیمی',$2) returning id`, [bank, admin])).rows[0].id;
await db.query(`select public.fn_post_finance_payment('${oldPay}')`);
if ((await bankBalance()) !== 470000000) throw new Error(`old-style loan payment: bank expected 470000000, got ${(await bankBalance())}`);
if ((await accNet('2010')) !== 30000000) throw new Error(`old-style: 2010 debit expected 30000000, got ${(await accNet('2010'))}`);

// ---------- ۲) وام جدید با واریز اتمیک ----------
const newLoanRes = (await db.query(`select public.fn_create_loan_with_disbursement(
  $1::jsonb, null, true, 200000000, current_date - 10, 'bank', $2, 'loan-create-key-1'
) as x`, [JSON.stringify({
  title_fa: 'وام سرمایه در گردش', lender_name: 'بانک سامان', lender_type: 'bank',
  principal_amount: 200000000, total_payable_amount: 220000000, installment_count: 10,
  installment_interval_months: 1, interest_rate: 18, received_date: new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10),
  first_due_date: new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10),
}), bank])).rows[0].x;
if (newLoanRes.created !== true || !newLoanRes.loan_number?.startsWith('LN-')) throw new Error('loan create with disbursement failed');
if ((await bankBalance()) !== 670000000) throw new Error(`bank after disbursement expected 670000000, got ${(await bankBalance())}`);
if ((await accNet('2010')) !== -170000000) throw new Error(`2010 after disbursement expected credit 170000000 net, got ${(await accNet('2010'))}`);
const disbRow = (await db.query(`select disbursement_payment_id, disbursement_amount, disbursement_date from public.v_finance_loan_overview where id='${newLoanRes.loan_id}'`)).rows[0];
if (!disbRow.disbursement_payment_id || Number(disbRow.disbursement_amount) !== 200000000) throw new Error('loan disbursement link missing');
const genInst = (await db.query(`select count(*)::int c, max(amount_due) mx from public.finance_loan_installments where loan_id='${newLoanRes.loan_id}'`)).rows[0];
if (genInst.c !== 10) throw new Error(`generated installments expected 10, got ${genInst.c}`);

// اقساط وام جدید: اولی 22M با سود 2M (ویرایش قسط اول برای تست تفکیک)
const firstInst = (await db.query(`select id from public.finance_loan_installments where loan_id='${newLoanRes.loan_id}' order by installment_no limit 1`)).rows[0].id;
await db.query(`update public.finance_loan_installments set principal_amount=20000000, interest_amount=2000000, amount_due=22000000 where id='${firstInst}'`);
const instPay = (await db.query(`insert into public.finance_payments(direction,method,status,payment_date,amount,currency,bank_account_id,source_module,source_record_id,description,created_by)
  values('payment','loan_payment','draft',current_date,22000000,'IRR',$1,'accounting',$2,'قسط اول با سود',$3) returning id`, [bank, newLoanRes.loan_id, admin])).rows[0].id;
await db.query(`select public.fn_post_finance_payment('${instPay}')`);
const alloc = (await db.query(`select public.fn_finance_apply_loan_payment('${newLoanRes.loan_id}', '${firstInst}', 22000000, current_date, '${instPay}', null) as x`)).rows[0].x;
if (Number(alloc.interest_part) !== 2000000) throw new Error(`interest part expected 2000000, got ${alloc.interest_part}`);
const split = (await db.query(`
  select fa.code, round(sum(coalesce(jl.debit_amount,0)),2) as deb
  from public.finance_journal_lines jl join public.finance_accounts fa on fa.id=jl.account_id
  where jl.entry_id=(select id from public.finance_journal_entries where related_payment_id='${instPay}' and status='posted')
    and jl.debit_amount>0 group by fa.code`)).rows;
const d2010 = split.find(r=>r.code==='2010')?.deb;
const d5100 = split.find(r=>r.code==='5100')?.deb;
if (Number(d2010) !== 20000000) throw new Error(`installment 2010 principal expected 20000000, got ${d2010}`);
if (Number(d5100) !== 2000000) throw new Error(`installment 5100 interest expected 2000000, got ${d5100}`);
if ((await bankBalance()) !== 648000000) throw new Error(`bank after installment expected 648000000, got ${(await bankBalance())}`);

// ---------- ۳) واریز بعدی برای وام قدیمی (backfill) ----------
const backfill = (await db.query(`select public.fn_add_loan_disbursement('${oldLoan}', 100000000, current_date - 5, 'bank', $1, 'ثبت واریز وام قدیمی', 'loan-backfill-1') as x`, [bank])).rows[0].x;
if (Number(backfill.amount) !== 100000000) throw new Error('backfill amount mismatch');
if ((await bankBalance()) !== 748000000) throw new Error(`bank after backfill expected 748000000, got ${(await bankBalance())}`);
let dupBlocked = false;
try { await db.query(`select public.fn_add_loan_disbursement('${oldLoan}', 50000000, current_date, 'bank', $1, null, 'loan-backfill-2')`, [bank]); } catch { dupBlocked = true; }
if (!dupBlocked) throw new Error('duplicate disbursement did not block');

// ابطال واریز (شبیه‌سازی جریان ابطال JS) + آزادسازی لینک
await db.query(`update public.finance_journal_entries set status='void' where related_payment_id='${backfill.payment_id}'`);
await db.query(`update public.finance_payments set status='void' where id='${backfill.payment_id}'`);
await db.query(`select public.fn_finance_detach_loan_disbursement('${backfill.payment_id}')`);
const detached = (await db.query(`select disbursement_payment_id from public.finance_loans where id='${oldLoan}'`)).rows[0];
if (detached.disbursement_payment_id !== null) throw new Error('disbursement link not detached');
if ((await bankBalance()) !== 648000000) throw new Error(`bank after void expected back to 648000000, got ${(await bankBalance())}`);

// ---------- ۴) idempotency ثبت وام ----------
const dupCreate = (await db.query(`select public.fn_create_loan_with_disbursement(
  $1::jsonb, null, false, null, null, null, null, 'loan-create-key-1'
) as x`, [JSON.stringify({ title_fa: 'وام تکراری', lender_name: 'x', principal_amount: 1, installment_count: 1 })])).rows[0].x;
if (dupCreate.created !== false || dupCreate.loan_id !== newLoanRes.loan_id) throw new Error('idempotency key did not return existing loan');
const loanCount = (await db.query(`select count(*)::int c from public.finance_loans`)).rows[0].c;
if (loanCount !== 2) throw new Error(`loan count expected 2, got ${loanCount}`);

// ---------- ۵) گارد سال مالی بسته ----------
await db.query(`insert into public.finance_fiscal_years(title,start_date,end_date,is_closed) values ('دورهٔ بسته', (current_date - interval '5 months')::date, (current_date - interval '2 months')::date, true)`);
let closedBlocked = false;
try { await db.query(`select public.fn_add_loan_disbursement('${oldLoan}', 10000000, (current_date - interval '3 months')::date, 'bank', $1, null, 'loan-backfill-3')`, [bank]); } catch { closedBlocked = true; }
if (!closedBlocked) throw new Error('closed fiscal year did not block disbursement');
let closedCreateBlocked = false;
try { await db.query(`select public.fn_create_loan_with_disbursement($1::jsonb, null, true, 5000000, (current_date - interval '3 months')::date, 'bank', $2, 'loan-create-key-2')`, [JSON.stringify({ title_fa: 'وام در دورهٔ بسته', lender_name: 'x', principal_amount: 5000000, installment_count: 1 }), bank]); } catch { closedCreateBlocked = true; }
if (!closedCreateBlocked) throw new Error('closed fiscal year did not block create-with-disbursement');

// ---------- ۶) گارد دسترسی ----------
await db.query(`select set_config('request.jwt.claim.sub','',false)`);
await db.query(`select set_config('request.jwt.claim.role','authenticated',false)`);
const anonUser = '20000000-0000-4000-8000-000000000009';
await db.exec(`insert into auth.users(id,email,raw_user_meta_data,created_at,updated_at) values('${anonUser}','no-role@test.local','{}'::jsonb,now(),now());`);
await db.query(`select set_config('request.jwt.claim.sub','${anonUser}',false)`);
let accessBlocked = false;
try { await db.query(`select public.fn_add_loan_disbursement('${oldLoan}', 10000000, current_date, 'bank', $1, null, 'loan-backfill-4')`, [bank]); } catch { accessBlocked = true; }
if (!accessBlocked) throw new Error('role guard missing on disbursement');

console.log('LOAN_DISBURSEMENT_INTEGRATION_OK');
process.exit(0);
