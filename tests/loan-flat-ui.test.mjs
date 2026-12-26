import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';import React,{act} from 'react';import {createRoot} from 'react-dom/client';import {createServer} from 'vite';
const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost'});Object.assign(globalThis,{window:dom.window,document:dom.window.document,navigator:dom.window.navigator,WebSocket:dom.window.WebSocket,IS_REACT_ACT_ENVIRONMENT:true});
const vite=await createServer({server:{middlewareMode:true},appType:'custom',logLevel:'error'});let root;
try {
 const {LoanModal}=await vite.ssrLoadModule('/src/modules/accounting/AccountingModule.jsx');root=createRoot(document.getElementById('root'));let submitted;
 const initial={id:'a',loan_number:'1',title_fa:'test',lender_name:'test bank',principal_amount:120000000,total_payable_amount:144000000,installment_count:3,installment_interval_months:5,duration_months:12,interest_rate:20,interest_method:'flat_simple',received_date:'2026-01-01',first_due_date:'2026-06-01'};
 await act(async()=>root.render(React.createElement(LoanModal,{initial,accounts:[],onClose(){},onSubmit(v){submitted=v;}})));
 const labels=[...document.querySelectorAll('label')];const field=t=>labels.find(x=>x.textContent.includes(t))?.querySelector('input');
 assert.equal(field('مدت وام (ماه)').value,'12');assert.equal(field('تعداد اقساط').value,'3');assert.match(document.body.textContent,/سود ساده/);
 const submit=document.querySelector('button[type=submit]');assert.equal(submit.disabled,true,'edit must be confirmed');
 const checkbox=[...document.querySelectorAll('input[type=checkbox]')].find(x=>x.parentElement.textContent.includes('تأیید می‌کنم'));
 await act(async()=>checkbox.click());assert.equal(submit.disabled,false);
 await act(async()=>document.querySelector('form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));
 assert.equal(submitted.loan.interest_method,'flat_simple');assert.equal(submitted.loan.total_payable_amount,144000000);
 await act(async()=>root.render(React.createElement(LoanModal,{key:'legacy',initial:{...initial,interest_method:'legacy',duration_months:null,installment_count:12,installment_interval_months:1},accounts:[],onClose(){},onSubmit(){}})));
 assert.match(document.body.textContent,/روش قدیمی روی مانده/);assert.equal(document.querySelector('button[type=submit]').disabled,true);
 console.log('LOAN_UI_REBUILD_CONFIRM_AND_LEGACY_OK');
} finally {if(root)await act(async()=>root.unmount());await vite.close();dom.window.close();}process.exit(0);
