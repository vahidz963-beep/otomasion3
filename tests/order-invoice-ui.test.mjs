import assert from 'node:assert/strict';import {JSDOM} from 'jsdom';import {createServer} from 'vite';
const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost'});Object.assign(globalThis,{window:dom.window,document:dom.window.document,navigator:dom.window.navigator,HTMLElement:dom.window.HTMLElement,WebSocket:dom.window.WebSocket,IS_REACT_ACT_ENVIRONMENT:true});
const React=await import('react');const {act}=React;const {createRoot}=await import('react-dom/client');const vite=await createServer({server:{middlewareMode:true},appType:'custom',logLevel:'error',optimizeDeps:{noDiscovery:true,include:[]}});let root;
try {
 const {OrderModal,OrderInvoiceTotal}=await vite.ssrLoadModule('/src/modules/orders/OrdersModule.jsx');root=createRoot(document.getElementById('root'));
 const rows=[{item_name_fa:'قلم تست',warehouse_item_code:'',quantity:2,unit:'عدد',unit_price:500000,discount_amount:100000,discount_percent:10}];
 await act(async()=>root.render(React.createElement(OrderModal,{templates:[],templateSteps:[],customers:[],stock:[],busy:false,initialItems:rows,onClose:()=>{},onSubmit:()=>{}})));
 let total=document.querySelector('.order-invoice-total');assert.match(total.textContent,/۹۰۰٬۰۰۰ ریال/);assert.match(total.textContent,/۱۰۰٬۰۰۰ ریال/);assert.match(total.textContent,/بدون مالیات/);
 assert.match(document.querySelector('.order-print-note').textContent,/جزئیات فاکتور/);assert.doesNotMatch(document.body.textContent,/جزئیات زیر فاکتور/);
 assert.ok(document.querySelector('.order-print-note textarea'));assert.ok(document.querySelector('.item-editor').compareDocumentPosition(total)&window.Node.DOCUMENT_POSITION_FOLLOWING);
 await act(async()=>root.render(React.createElement(OrderInvoiceTotal,{items:[{quantity:3,unit_price:200000,discount_amount:100000}],createProforma:false})));
 assert.match(document.body.textContent,/۵۰۰٬۰۰۰ ریال/);assert.match(document.body.textContent,/انتخاب نشده است/);
 await act(async()=>root.render(React.createElement(OrderInvoiceTotal,{items:[{quantity:0,unit_price:20}],createProforma:true})));
 assert.match(document.body.textContent,/تعداد و قیمت معتبر/);
 console.log('ORDER_TOTAL_RENDER_AND_INVOICE_DETAILS_UI_OK');
}finally{if(root)await act(async()=>root.unmount());await vite.close();dom.window.close();}process.exit(0);
