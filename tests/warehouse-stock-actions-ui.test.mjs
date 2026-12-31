import assert from 'node:assert/strict';import {JSDOM} from 'jsdom';import {createServer} from 'vite';import fs from 'node:fs';
const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,navigator:dom.window.navigator,HTMLElement:dom.window.HTMLElement,WebSocket:dom.window.WebSocket,IS_REACT_ACT_ENVIRONMENT:true});
const React=await import('react'),{act}=React,{createRoot}=await import('react-dom/client');const vite=await createServer({server:{middlewareMode:true},appType:'custom',logLevel:'error',optimizeDeps:{noDiscovery:true,include:[]}});let root;
try{
 const {default:Actions}=await vite.ssrLoadModule('/src/modules/warehouse/StockRowActions.jsx');const calls=[];const item={item_id:'item-42',item_code:'42',item_name_fa:'تست'};
 const props={item,busy:false,onIn:x=>calls.push(['in',x]),onOut:x=>calls.push(['out',x]),onOpenKardex:x=>calls.push(['kardex',x]),onStocktake:x=>calls.push(['stocktake',x]),onEdit:x=>calls.push(['edit',x]),onDeactivate:x=>calls.push(['deactivate',x])};
 root=createRoot(document.getElementById('root'));await act(async()=>root.render(React.createElement(Actions,props)));
 await act(async()=>document.querySelector('[aria-label="ورود تست"]').click());await act(async()=>document.querySelector('[aria-label="خروج تست"]').click());
 assert.deepEqual(calls.map(x=>x[0]),['in','out']);
 const toggle=document.querySelector('[aria-label="عملیات تست"]');toggle.getBoundingClientRect=()=>({right:40,top:740,bottom:770});
 await act(async()=>toggle.click());let menu=document.querySelector('[role="menu"]');assert.ok(menu);assert.equal(menu.parentElement,document.body);assert.equal(toggle.getAttribute('aria-expanded'),'true');
 assert.deepEqual([...menu.querySelectorAll('button')].map(x=>x.textContent),['مشاهده کاردکس','انبارگردانی سریع','ویرایش','حذف/غیرفعال']);
 assert.ok(parseFloat(menu.style.left)>=0);assert.ok(parseFloat(menu.style.top)>=0);
 for(const [label,expected] of [['مشاهده کاردکس','kardex'],['انبارگردانی سریع','stocktake'],['ویرایش','edit'],['حذف/غیرفعال','deactivate']]){
  menu=document.querySelector('[role="menu"]');await act(async()=>[...menu.querySelectorAll('button')].find(b=>b.textContent===label).click());assert.equal(calls.at(-1)[0],expected);assert.equal(calls.at(-1)[1],item);assert.equal(document.querySelector('[role="menu"]'),null);await act(async()=>toggle.click());
 }
 await act(async()=>document.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true})));assert.equal(document.querySelector('[role="menu"]'),null);
 await act(async()=>toggle.click());await act(async()=>document.dispatchEvent(new window.Event('scroll',{bubbles:true})));assert.equal(document.querySelector('[role="menu"]'),null);
 await act(async()=>root.render(React.createElement(Actions,{...props,busy:true})));assert.equal(document.querySelector('[aria-label="عملیات تست"]').disabled,true);
 const source=fs.readFileSync('src/modules/warehouse/WarehouseModule.jsx','utf8');const css=fs.readFileSync('src/modules/warehouse/WarehouseModule.css','utf8');
 for(const label of ['کد کالا','نام کالا','گروه','واحد','مکان','رزرو شده','موجودی','قیمت ریالی','نقطه سفارش','وضعیت','عملیات'])assert.ok(source.includes(`data-label="${label}"`),label);
 assert.match(css,/Inventory actions: no horizontal scrolling/);assert.match(css,/overflow-x:hidden!important/);assert.match(css,/@media\(max-width:850px\)/);assert.match(css,/grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
 console.log('WAREHOUSE_STOCK_ROW_ACTIONS_PORTAL_FOUR_HANDLERS_RESPONSIVE_NO_HORIZONTAL_OK');
}finally{if(root)await act(async()=>root.unmount());await vite.close();dom.window.close()}process.exit(0);
