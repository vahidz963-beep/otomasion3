import {PGlite} from '@electric-sql/pglite';import fs from 'node:fs';import assert from 'node:assert/strict';
const db=new PGlite();try{
 await db.exec(`create role authenticated;create role service_role;
 create table public.finance_parties(id uuid primary key,display_name text,party_type text,phone text,email text,opening_balance numeric,customer_code text,created_at timestamptz);
 create table public.finance_documents(id uuid,party_id uuid,issue_date date,doc_number text,document_type text,description text,total_amount numeric,related_order_id uuid,created_at timestamptz,status text);
 create table public.finance_payments(id uuid,party_id uuid,payment_date date,payment_number text,direction text,description text,amount numeric,related_order_id uuid,created_at timestamptz,status text);`);
 const m=fs.readFileSync('supabase/migrations/103_opening_balance_documents_1405_05_30.sql','utf8');
 const sql=m.slice(m.indexOf('create or replace view public.v_party_statement'),m.indexOf("notify pgrst"));await db.exec(sql);
 await db.exec(`insert into finance_parties values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','A','customer',null,null,100,'A',now()),('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','B','customer',null,null,-25,'B',now()),('cccccccc-cccc-cccc-cccc-cccccccccccc','C','customer',null,null,0,'C',now());
 insert into finance_documents(id,party_id,issue_date,doc_number,document_type,total_amount,created_at,status) values ('11111111-1111-1111-1111-111111111111','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','2026-08-22','S1','sales_invoice',250,now(),'confirmed'),('22222222-2222-2222-2222-222222222222','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','2026-08-22','S2','sales_invoice',999,now(),'draft');
 insert into finance_payments(id,party_id,payment_date,payment_number,direction,amount,created_at,status) values ('33333333-3333-3333-3333-333333333333','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','2026-08-22','P1','receipt',50,now(),'confirmed');`);
 const rows=(await db.query('select party_id,balance from v_party_balances order by party_id')).rows;assert.deepEqual(rows.map(r=>Number(r.balance)),[300,-25,0]);
 const statement=(await db.query("select sum(debit_amount-credit_amount) as balance from v_party_statement where party_id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'")).rows[0];assert.equal(Number(statement.balance),300);
 console.log('PAYMENT_PARTY_BALANCE_SAME_STATEMENT_OPENING_DEBIT_CREDIT_OK');
}finally{await db.close()}
