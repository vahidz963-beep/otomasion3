import assert from 'node:assert/strict';import {JSDOM} from 'jsdom';import {createServer} from 'vite';
const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost'});Object.assign(globalThis,{window:dom.window,document:dom.window.document,navigator:dom.window.navigator,HTMLElement:dom.window.HTMLElement,WebSocket:dom.window.WebSocket,IS_REACT_ACT_ENVIRONMENT:true});
window.requestIdleCallback=()=>0;window.cancelIdleCallback=()=>{};
const React=await import('react');const {act}=React;const {createRoot}=await import('react-dom/client');
const vite=await createServer({server:{middlewareMode:true},appType:'custom',logLevel:'error',optimizeDeps:{noDiscovery:true,include:[]}});let root;
try{
 const {supabase}=await vite.ssrLoadModule('/src/lib/supabaseClient.js');let calls=[];let fail=false;
 supabase.rpc=async(name,params)=>{calls.push([name,params]);if(name==='fn_orders_open_status_188d')return fail?{data:null,error:{message:'missing status'}}:{data:{active_count:12,order_count:20,operations_completed_ids:['finished']},error:null};
 if(name==='fn_orders_dashboard_overview_json_2000')return {data:[{id:'one',current_stage:'draft'}],error:null};
 if(name==='fn_orders_sales_overview_json_2000')return {data:[{id:'one',current_stage:'draft'},{id:'finished',current_stage:'draft'}],error:null};
 return {data:[],error:null};};
 const q=new Proxy({}, {get(t,p){if(p==='then')return (yes,no)=>Promise.resolve({data:[],error:null}).then(yes,no);return ()=>q;}});
 supabase.from=()=>q;
 const {useDashboardData}=await vite.ssrLoadModule('/src/hooks/useDashboardData.js');
 const {useOrdersData}=await vite.ssrLoadModule('/src/hooks/useOrdersData.js');
 let ds,os;const filters={dateFrom:'2026-01-01',dateTo:'2026-01-31',salesPath:'trading'};
 function App(){ds=useDashboardData(filters);os=useOrdersData();return React.createElement('div',{},`${ds.kpis?.active_orders}/${os.openStatus?.active_count}`);}
 root=createRoot(document.getElementById('root'));await act(async()=>{root.render(React.createElement(App));await new Promise(r=>setTimeout(r,80));});
 assert.equal(ds.kpis.active_orders,12);assert.equal(os.openStatus.active_count,12);assert.equal(os.orders.length,2);
 const statusCalls=calls.filter(([n])=>n==='fn_orders_open_status_188d');assert.ok(statusCalls.length>=2);for(const [,params] of statusCalls)assert.equal(params,undefined,'open KPI must not inherit dashboard date filter');
 fail=true;await act(async()=>{await ds.refetch();await os.refetch();});assert.equal(ds.kpis.active_orders,null);assert.equal(os.openStatus,null);assert.ok(os.openStatusError);
 console.log('OPEN_ORDER_BOTH_HOOKS_GLOBAL_FILTER_INDEPENDENT_AND_FAIL_CLOSED_OK');
}finally{if(root)await act(async()=>root.unmount());await vite.close();dom.window.close();}process.exit(0);
