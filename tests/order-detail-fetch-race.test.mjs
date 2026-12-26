import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createServer } from 'vite';
const dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'http://localhost'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,navigator:dom.window.navigator,WebSocket:dom.window.WebSocket,IS_REACT_ACT_ENVIRONMENT:true});
const vite=await createServer({server:{middlewareMode:true},appType:'custom',logLevel:'error'});
let root;
try {
  const {supabase}=await vite.ssrLoadModule('/src/lib/supabaseClient.js');
  const {useOrderDetails}=await vite.ssrLoadModule('/src/hooks/useOrdersData.js');
  const pending={};
  const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
  supabase.from=(table)=>{
    let id;
    const q={select(){return q;},eq(key,val){if(key==='id') id=val;return q;},order(){return q;},in(){return q;},
      maybeSingle(){ if(table==='orders') {pending[id]=deferred();return pending[id].promise;} return Promise.resolve({data:null,error:null}); },
      then(resolve,reject){return Promise.resolve({data:[],error:null}).then(resolve,reject);} };
    return q;
  };
  supabase.rpc=async (_name,args)=>({data:args.p_order_id==='C'?null:[],error:null});
  const channel={on(){return channel;},subscribe(){return channel;}};
  supabase.channel=()=>channel; supabase.removeChannel=()=>{};
  function Harness({id}) {const state=useOrderDetails(id,true);return React.createElement('output',{'data-loaded':state.loadedOrderId||'', 'data-error':state.editLoadError?'yes':'no'},state.order?.id||'');}
  root=createRoot(document.getElementById('root'));
  await act(async()=>root.render(React.createElement(Harness,{id:'A'})));
  await act(async()=>root.render(React.createElement(Harness,{id:'B'})));
  await act(async()=>{pending.B.resolve({data:{id:'B'},error:null});await Promise.resolve();});
  assert.equal(document.querySelector('output').dataset.loaded,'B');
  await act(async()=>{pending.A.resolve({data:{id:'A'},error:null});await Promise.resolve();});
  assert.equal(document.querySelector('output').dataset.loaded,'B','stale earlier request must not replace latest details');
  await act(async()=>root.render(React.createElement(Harness,{id:'C'})));
  await act(async()=>{pending.C.resolve({data:{id:'C'},error:null});await Promise.resolve();});
  assert.equal(document.querySelector('output').dataset.loaded,'C');
  assert.equal(document.querySelector('output').dataset.error,'yes','invalid document response must block editing');
  console.log('ORDER_DETAIL_FETCH_RACE_AND_DOCUMENT_FAILURE_OK');
} finally { if(root) await act(async()=>root.unmount());await vite.close();dom.window.close(); }
process.exit(0);
