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

// 170: rebalancing conserves the scheduled total and all accounting components.
await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [admin]);
const loan170 = (await db.query(`insert into public.finance_loans(title_fa,lender_name,principal_amount,total_payable_amount,installment_count,received_date,first_due_date) values('rebalance 170','test',800,1000,4,current_date,current_date) returning id`)).rows[0].id;
for(let i=1;i<=4;i++) await db.query(`insert into public.finance_loan_installments(loan_id,installment_no,due_date,principal_amount,interest_amount,fee_amount,amount_due) values($1,$2,current_date,200,50,0,250)`,[loan170,i]);
let rr=(await db.query(`select * from public.finance_loan_installments where loan_id=$1 order by installment_no`,[loan170])).rows;
await db.query(`select public.fn_finance_update_loan_installment_rebalance($1,400,current_date,'changed')`,[rr[0].id]);
rr=(await db.query(`select * from public.finance_loan_installments where loan_id=$1 order by installment_no`,[loan170])).rows;
if(rr.map(r=>Number(r.amount_due)).join(',')!=='400,200,200,200') throw new Error('incorrect redistribution');
for(const [col,expected] of [['amount_due',1000],['principal_amount',800],['interest_amount',200],['fee_amount',0]]) if(Math.abs(rr.reduce((s,r)=>s+Number(r[col]),0)-expected)>0.001) throw new Error(`redistribution lost ${col}`);
await db.query(`update public.finance_loan_installments set paid_amount=50 where id=$1`,[rr[2].id]);
let blocked=false; try {await db.query(`select public.fn_finance_update_loan_installment_rebalance($1,300,current_date,'bad')`,[rr[0].id]);}catch{blocked=true;}
if(!blocked) throw new Error('later partial payment did not block edit');
const unchanged=(await db.query(`select amount_due from public.finance_loan_installments where id=$1`,[rr[0].id])).rows[0];
if(Number(unchanged.amount_due)!==400) throw new Error('failed edit changed selected amount');

const beforeEdit=(await db.query(`select total_payable_amount from public.finance_loans where id=$1`,[loan170])).rows[0];
const editLoan=JSON.stringify({title_fa:'safe edit',lender_name:'test',principal_amount:800,total_payable_amount:1000,installment_count:4,installment_interval_months:1,interest_rate:20,first_due_date:'2027-01-01'});
const editRows=JSON.stringify(Array.from({length:4},()=>({principal_amount:200,interest_amount:50,fee_amount:0,amount_due:250})));
let updateBlocked=false;try {await db.query(`select public.fn_finance_update_loan_schedule_safe($1,$2::jsonb,$3::jsonb)`,[loan170,editLoan,editRows]);}catch {updateBlocked=true;}
if(!updateBlocked) throw new Error('safe edit accepted partially paid loan');
const afterEdit=(await db.query(`select total_payable_amount from public.finance_loans where id=$1`,[loan170])).rows[0];
if(Number(beforeEdit.total_payable_amount)!==Number(afterEdit.total_payable_amount)) throw new Error('blocked schedule edit altered loan');
await db.query(`update public.finance_loan_installments set paid_amount=0 where loan_id=$1`,[loan170]);
await db.query(`select public.fn_finance_update_loan_schedule_safe($1,$2::jsonb,$3::jsonb)`,[loan170,editLoan,editRows]);
const fullSchedule=(await db.query(`select sum(amount_due)::numeric total, sum(principal_amount)::numeric principal,count(*)::int n from public.finance_loan_installments where loan_id=$1`,[loan170])).rows[0];
if(Number(fullSchedule.total)!==1000 || Number(fullSchedule.principal)!==800 || fullSchedule.n!==4) throw new Error('safe schedule rebuild mismatch');

const atomicPlan=JSON.stringify(Array.from({length:4},(_,i)=>({installment_no:i+1,due_date:`2027-0${i+1}-01`,principal_amount:200,interest_amount:50,fee_amount:0,amount_due:250})));
const planCreated=(await db.query(`select public.fn_create_loan_with_disbursement($1::jsonb,$2::jsonb,false,null,null,null,null,'no-disburse-170') x`,[JSON.stringify({title_fa:'plan 170',lender_name:'test',principal_amount:800,total_payable_amount:1000,installment_count:4,installment_interval_months:1}),atomicPlan])).rows[0].x;
const planCheck=(await db.query(`select sum(principal_amount)::numeric p,sum(interest_amount)::numeric i,sum(amount_due)::numeric t,count(*)::int n from public.finance_loan_installments where loan_id=$1`,[planCreated.loan_id])).rows[0];
if(Number(planCheck.p)!==800 || Number(planCheck.i)!==200 || Number(planCheck.t)!==1000 || planCheck.n!==4) throw new Error('atomic loan plan creation failed');
console.log('LOAN_REBALANCE_170_OK');
console.log('LOAN_DISBURSEMENT_INTEGRATION_OK');
// Flat-interest loan and short final period: 5+5+2 months, 20% for 12 months.
const flatLoan={title_fa:'simple flat',lender_name:'test bank',principal_amount:120000000,total_payable_amount:144000000,installment_count:3,installment_interval_months:5,duration_months:12,interest_rate:20,first_due_date:'2027-05-31'};
const flatPlan=buildFlatLoanSchedule(120000000,20,12,5).map((x,i)=>({...x,due_date:['2027-05-31','2027-10-31','2027-12-31'][i]}));
const f=(await db.query(`select public.fn_create_flat_loan_with_disbursement($1::jsonb,$2::jsonb,false,null,null,null,null,'flat-188b') x`,[JSON.stringify(flatLoan),JSON.stringify(flatPlan)])).rows[0].x;
const frow=(await db.query(`select interest_method,duration_months from public.v_finance_loan_overview where id=$1`,[f.loan_id])).rows[0];
if(frow.interest_method!=='flat_simple'||frow.duration_months!==12)throw new Error('flat metadata missing');
const details=(await db.query(`select amount_due,interest_amount,due_date from public.finance_loan_installments where loan_id=$1 order by installment_no`,[f.loan_id])).rows;
if(details.map(x=>Number(x.amount_due)).join(',')!=='60000000,60000000,24000000')throw new Error('partial installment allocation wrong');
const twice=(await db.query(`select public.fn_create_flat_loan_with_disbursement($1::jsonb,$2::jsonb,false,null,null,null,null,'flat-188b') x`,[JSON.stringify(flatLoan),JSON.stringify(flatPlan)])).rows[0].x;
if(twice.created!==false||twice.loan_id!==f.loan_id)throw new Error('flat idempotency failed');
const forged=structuredClone(flatPlan);forged[0].interest_amount+=1;let invalid=false;try{await db.query(`select public.fn_create_flat_loan_with_disbursement($1::jsonb,$2::jsonb,false,null,null,null,null,'flat-bad')`,[JSON.stringify(flatLoan),JSON.stringify(forged)]);}catch{invalid=true;}if(!invalid)throw new Error('invalid flat schedule accepted');
await db.query(`select public.fn_update_flat_loan_schedule($1,$2::jsonb,$3::jsonb)`,[f.loan_id,JSON.stringify(flatLoan),JSON.stringify(flatPlan)]);
const afterDates=(await db.query(`select to_char(due_date,'YYYY-MM-DD') d from public.finance_loan_installments where loan_id=$1 order by installment_no`,[f.loan_id])).rows.map(x=>x.d);
if(afterDates.join(',')!=='2027-05-31,2027-10-31,2027-12-31')throw new Error('partial period dates changed on edit');
const flatIds=(await db.query(`select id from public.finance_loan_installments where loan_id=$1 order by installment_no`,[f.loan_id])).rows;
await db.query(`select public.fn_finance_update_loan_installment_rebalance($1,74000000,'2027-05-31','manual')`,[flatIds[0].id]);
let rb=(await db.query(`select amount_due,principal_amount,interest_amount from public.finance_loan_installments where loan_id=$1 order by installment_no`,[f.loan_id])).rows;
if(rb.map(x=>Number(x.amount_due)).join(',')!=='74000000,50000000,20000000')throw new Error('weighted partial-period rebalance incorrect');
if(rb.reduce((a,x)=>a+Number(x.principal_amount),0)!==120000000 || rb.reduce((a,x)=>a+Number(x.interest_amount),0)!==24000000)throw new Error('flat rebalance did not conserve components');
await db.query(`update public.finance_loan_installments set paid_amount=1 where loan_id=$1 and installment_no=2`,[f.loan_id]);
let laterBlocked=false;try{await db.query(`select public.fn_finance_update_loan_installment_rebalance($1,70000000,'2027-05-31',null)`,[flatIds[0].id]);}catch{laterBlocked=true;}if(!laterBlocked)throw new Error('paid later flat installment failed to block change');
rb=(await db.query(`select amount_due from public.finance_loan_installments where loan_id=$1 order by installment_no`,[f.loan_id])).rows;if(Number(rb[0].amount_due)!==74000000)throw new Error('blocked rebalance mutated schedule');
let locked=false;try{await db.query(`select public.fn_update_flat_loan_schedule($1,$2::jsonb,$3::jsonb)`,[f.loan_id,JSON.stringify(flatLoan),JSON.stringify(flatPlan)]);}catch{locked=true;}if(!locked)throw new Error('paid flat loan rebuilt');

// Explicit legacy conversion: no consent, partial payments and unauthorized roles fail atomically.
const lc=(await db.query(`insert into public.finance_loans(title_fa,lender_name,principal_amount,total_payable_amount,installment_count,installment_interval_months,interest_rate,first_due_date) values('legacy conversion','test',100000000,104000000,24,1,4,'2027-01-01') returning id`)).rows[0].id;
for(let i=1;i<=24;i++)await db.query(`insert into public.finance_loan_installments(loan_id,installment_no,due_date,principal_amount,interest_amount,fee_amount,amount_due) values($1,$2,'2027-01-01',4000000,100000,0,4100000)`,[lc,i]);
const cl={title_fa:'legacy conversion',lender_name:'test',principal_amount:100000000,total_payable_amount:108000000,installment_count:24,installment_interval_months:1,duration_months:24,interest_rate:4,first_due_date:'2027-01-01'};
const cp=buildFlatLoanSchedule(100000000,4,24,1).map((x,i)=>({...x,due_date:`${2027+Math.floor(i/12)}-${String(i%12+1).padStart(2,'0')}-01`}));
const convert=(confirm)=>db.query(`select public.fn_convert_legacy_loan_to_flat($1,$2::jsonb,$3::jsonb,$4)`,[lc,JSON.stringify(cl),JSON.stringify(cp),confirm]);
let noConsent=false;try{await convert(false);}catch{noConsent=true;}if(!noConsent)throw new Error('conversion without consent allowed');
await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[anonUser]);
let noRole=false;try{await convert(true);}catch{noRole=true;}if(!noRole)throw new Error('unauthorized conversion allowed');
await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[admin]);
await db.query(`update public.finance_loans set status='closed' where id=$1`,[lc]);
let closedFail=false;try{await convert(true);}catch{closedFail=true;}if(!closedFail)throw new Error('closed loan converted');
await db.query(`update public.finance_loans set status='active' where id=$1`,[lc]);
let alteredPrincipal=false;try{await db.query(`select public.fn_convert_legacy_loan_to_flat($1,$2::jsonb,$3::jsonb,true)`,[lc,JSON.stringify({...cl,principal_amount:99999999}),JSON.stringify(cp)]);}catch{alteredPrincipal=true;}if(!alteredPrincipal)throw new Error('conversion changed original principal');
const bad=structuredClone(cp);bad[0].amount_due+=1;
let badFail=false;try{await db.query(`select public.fn_convert_legacy_loan_to_flat($1,$2::jsonb,$3::jsonb,true)`,[lc,JSON.stringify(cl),JSON.stringify(bad)]);}catch{badFail=true;}if(!badFail)throw new Error('invalid schedule conversion allowed');

await db.query(`update public.finance_loan_installments set paid_amount=1 where loan_id=$1 and installment_no=2`,[lc]);
let paidConvert=false;try{await convert(true);}catch{paidConvert=true;}if(!paidConvert)throw new Error('partially paid conversion allowed');
let prev=(await db.query(`select interest_method,total_payable_amount from public.finance_loans where id=$1`,[lc])).rows[0];if(prev.interest_method!=='legacy'||Number(prev.total_payable_amount)!==104000000)throw new Error('failed conversion changed loan');
await db.query(`update public.finance_loan_installments set paid_amount=0 where loan_id=$1`,[lc]);
await convert(true);
const converted=(await db.query(`select interest_method,duration_months,total_payable_amount from public.finance_loans where id=$1`,[lc])).rows[0];
const totals=(await db.query(`select sum(principal_amount) p,sum(interest_amount) i,sum(amount_due) t,count(*) n from public.finance_loan_installments where loan_id=$1`,[lc])).rows[0];
if(converted.interest_method!=='flat_simple'||converted.duration_months!==24||Number(converted.total_payable_amount)!==108000000||Number(totals.i)!==8000000||Number(totals.p)!==100000000||Number(totals.t)!==108000000||Number(totals.n)!==24)throw new Error('legacy conversion produced wrong totals');
const audit=(await db.query(`select old_loan,old_installments,converted_by from public.finance_loan_flat_conversion_audit where loan_id=$1`,[lc])).rows;if(audit.length!==1 || Number(audit[0].old_loan.total_payable_amount)!==104000000 || audit[0].old_installments.length!==24 || audit[0].converted_by!==admin)throw new Error('conversion audit missing');
const auditACL=(await db.query(`select has_table_privilege('authenticated','public.finance_loan_flat_conversion_audit','INSERT') can_write,has_table_privilege('anon','public.finance_loan_flat_conversion_audit','SELECT') can_read`)).rows[0];if(auditACL.can_write||auditACL.can_read)throw new Error('audit table privileges too broad');
let duplicate=false;try{await convert(true);}catch{duplicate=true;}if(!duplicate)throw new Error('duplicate conversion accepted');
await db.exec(fs.readFileSync('SQL_188C_LOAN_CONVERT.sql','utf8').replace(/notify\s+pgrst\s*,\s*'reload schema'\s*;/gi,''));
const auditAgain=(await db.query(`select count(*) n from public.finance_loan_flat_conversion_audit where loan_id=$1`,[lc])).rows[0];if(Number(auditAgain.n)!==1)throw new Error('reinstall changed audit');
const cacl=(await db.query(`select has_function_privilege('anon','public.fn_convert_legacy_loan_to_flat(uuid,jsonb,jsonb,boolean)','EXECUTE') a`)).rows[0];if(cacl.a)throw new Error('anon may execute convert');
console.log('LEGACY_EXPLICIT_CONVERT_4_PERCENT_2_YEARS_AND_GUARDS_OK');
const oldMethod=(await db.query(`select interest_method from public.finance_loans where id=$1`,[oldLoan])).rows[0].interest_method;
if(oldMethod!=='legacy')throw new Error('legacy loan unexpectedly converted');
let bypass=false;try{await db.query(`select public.fn_finance_update_loan($1,$2::jsonb,true)`,[f.loan_id,JSON.stringify(flatLoan)]);}catch{bypass=true;}if(!bypass)throw new Error('unsafe old loan edit accepted flat loan');
let oldEdit=false;try{await db.query(`select public.fn_finance_update_loan_installment($1,70000000,'2027-05-31',null)`,[flatIds[0].id]);}catch{oldEdit=true;}if(!oldEdit)throw new Error('old installment RPC bypassed paid guard');
await db.exec(fs.readFileSync('SQL_188B_LOAN_FLAT.sql','utf8').replace(/notify\s+pgrst\s*,\s*'reload schema'\s*;/gi,''));
const persisted=(await db.query(`select interest_method,duration_months from public.finance_loans where id=$1`,[f.loan_id])).rows[0];if(persisted.interest_method!=='flat_simple'||persisted.duration_months!==12)throw new Error('repeat migration changed existing data');
const acl=(await db.query(`select has_function_privilege('anon','public.fn_create_flat_loan_with_disbursement(jsonb,jsonb,boolean,numeric,date,text,uuid,text)','EXECUTE') a, has_function_privilege('authenticated','public.fn_finance_rebalance_flat_installment(uuid,numeric,date,text)','EXECUTE') b`)).rows[0]; if(acl.a||acl.b)throw new Error('flat function privilege leak');
console.log('LOAN_FLAT_SQL_PARTIAL_IDEMPOTENCY_AND_PAID_GUARD_OK');

process.exit(0);
