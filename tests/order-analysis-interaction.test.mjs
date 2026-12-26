import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {createServer} from 'vite';
const dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'http://localhost'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,navigator:dom.window.navigator,WebSocket:dom.window.WebSocket,IS_REACT_ACT_ENVIRONMENT:true});
globalThis.ResizeObserver=class {observe(){} unobserve(){} disconnect(){}};
const vite=await createServer({server:{middlewareMode:true},appType:'custom',logLevel:'error'});let root;
try {
  const {default:Report}=await vite.ssrLoadModule('/src/modules/reports/OrderAnalyticsPreview.jsx');
  const orders=[];const now=new Date();
  for(let i=1;i<=35;i++){const d=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-i,10));orders.push({registered_at:d.toISOString().slice(0,10),is_cancelled:false});}
  root=createRoot(document.getElementById('root'));
  await act(async()=>root.render(React.createElement(Report,{orders,coverageVerified:true})));
  assert.match(document.body.textContent,/برآورد مجموع/);
  assert.match(document.body.textContent,/دامنه تجربی مجموع/);
  const [period,horizon]=document.querySelectorAll('select');
  await act(async()=>{period.value='3';period.dispatchEvent(new dom.window.Event('change',{bubbles:true}));});
  assert.equal(period.value,'3');
  await act(async()=>{horizon.value='6';horizon.dispatchEvent(new dom.window.Event('change',{bubbles:true}));});
  assert.equal(horizon.value,'6');
  assert.match(document.body.textContent,/خطای متوسط مجموع افق انتخابی/);
  await act(async()=>root.render(React.createElement(Report,{orders:[],coverageVerified:false,limitHit:true})));
  assert.match(document.body.textContent,/به سقف ۲۰۰۰ سفارش رسیده‌ایم/);
  assert.equal(document.querySelectorAll('.ord-report-actions button').length,0);
  console.log('ORDER_ANALYTICS_INTERACTION_OK');
} finally {if(root)await act(async()=>root.unmount());await vite.close();dom.window.close();}
process.exit(0);
