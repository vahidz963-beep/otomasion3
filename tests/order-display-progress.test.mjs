import assert from 'node:assert/strict';import {JSDOM} from 'jsdom';import {createServer} from 'vite';
import {orderDisplayProgress,isOpenOrder} from '../src/lib/orderDashboardMetrics.js';
const completed={id:'done',order_code:'DONE',customer_name:'test',current_stage:'draft',current_stage_name_fa:'ثبت سفارش',sales_path:'production',progress_percent:12.5,operations_completed:true,registered_at:'2026-01-01',delivery_status:'late',stock_status:'short',financial_status:'none'};
const pending={id:'pending',order_code:'OPEN',customer_name:'test',current_stage:'draft',current_stage_name_fa:'ثبت سفارش',sales_path:'production',progress_percent:12.5,operations_completed:false,registered_at:'2026-01-02',delivery_status:'on_track',stock_status:'available',financial_status:'none'};
assert.equal(orderDisplayProgress(completed),100);assert.equal(completed.progress_percent,12.5);assert.equal(orderDisplayProgress(pending),12.5);assert.equal(isOpenOrder(pending),true);assert.equal(orderDisplayProgress({...pending,current_stage:'closed'}),100);assert.equal(isOpenOrder({...pending,progress_percent:100}),true);
const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost'});Object.assign(globalThis,{window:dom.window,document:dom.window.document,navigator:dom.window.navigator,HTMLElement:dom.window.HTMLElement,WebSocket:dom.window.WebSocket,IS_REACT_ACT_ENVIRONMENT:true});
const React=await import('react');const {act}=React;const {createRoot}=await import('react-dom/client');const vite=await createServer({server:{middlewareMode:true},appType:'custom',logLevel:'error',optimizeDeps:{noDiscovery:true,include:[]}});let root;
try{
 const {ListSection,Overview}=await vite.ssrLoadModule('/src/modules/orders/OrdersModule.jsx');root=createRoot(document.getElementById('root'));
 const fn=()=>{};await act(async()=>root.render(React.createElement(ListSection,{orders:[completed,pending],query:'',setQuery:fn,pathFilter:'all',setPathFilter:fn,deliveryFilter:'all',setDeliveryFilter:fn,onSelect:fn,onEdit:fn,onCancel:fn,onExcel:fn,onPrint:fn})));
 const rows=[...document.querySelectorAll('tbody tr')];const done=rows.find(x=>x.textContent.includes('DONE')),open=rows.find(x=>x.textContent.includes('OPEN'));
 assert.match(done.querySelector('.order-progress-complete').textContent,/۱۰۰|100/);assert.match(open.querySelector('.order-progress-normal').textContent,/۱۲|12/);assert.match(done.textContent,/عملیات تکمیل‌شده/);assert.doesNotMatch(open.textContent,/عملیات تکمیل‌شده/);
 const progressButton=[...document.querySelectorAll('button.sort-th')].find(x=>x.textContent.includes('پیشرفت'));await act(async()=>progressButton.click());
 const sorted=[...document.querySelectorAll('tbody tr')].map(x=>x.textContent.includes('DONE')?'DONE':'OPEN');assert.deepEqual(sorted,['OPEN','DONE']);
 await act(async()=>root.render(React.createElement(Overview,{kpis:{active:1,late:0,dueSoon:0,finance:1,stock:0,production:1,rnd:0,paid:0},followups:[],orders:[],onOpenOrder:fn,onNewFollowup:fn,setTab:fn})));
 assert.doesNotMatch(document.body.textContent,/تعداد باز در تمام مدت محاسبه می‌شود/);
 console.log('ORDER_LIST_COMPLETED_PROGRESS_DISPLAY_SORT_AND_NOTICE_OK');
}finally{if(root)await act(async()=>root.unmount());await vite.close();dom.window.close();}process.exit(0);
