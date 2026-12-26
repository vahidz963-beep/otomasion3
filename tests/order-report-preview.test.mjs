import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { createServer } from 'vite';
const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'http://localhost'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,navigator:dom.window.navigator,WebSocket:dom.window.WebSocket});
const vite=await createServer({server:{middlewareMode:true},appType:'custom',logLevel:'error'});
try {
  const {default:Report}=await vite.ssrLoadModule('/src/modules/reports/OrderAnalyticsPreview.jsx');
  const noData=renderToString(React.createElement(Report,{orders:[]}));
  assert.match(noData,/اطلاعات کافی وجود ندارد/);
  const fail=renderToString(React.createElement(Report,{orders:[],error: new Error('test')}));
  assert.match(fail,/دریافت اطلاعات گزارش ناموفق بود/);
  const filled=renderToString(React.createElement(Report,{orders:[{registered_at:'2024-01-01'}]}));
  assert.match(filled,/این گزارش مبلغ فروش یا سود نیست/);
  assert.match(filled,/کامل بودن داده‌ها و محدوده دسترسی تأیید نشده است/);
  console.log('ORDER_ANALYTICS_PREVIEW_COMPONENT_OK');
} finally { await vite.close(); dom.window.close(); }
process.exit(0);
