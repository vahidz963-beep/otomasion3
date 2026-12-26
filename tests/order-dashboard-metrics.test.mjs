import assert from 'node:assert/strict';
import {isOpenOrder, orderMetrics} from '../src/lib/orderDashboardMetrics.js';
const rows = [
  {id:'open-late',sales_path:'production',days_to_delivery:-5,progress_percent:20},
  {id:'open-no-date',sales_path:'rnd',days_to_delivery:null,progress_percent:10},
  {id:'open-near',sales_path:'trading',days_to_delivery:2,progress_percent:50},
  {id:'complete-late',sales_path:'rnd',days_to_delivery:-9,progress_percent:100,delivery_status:'closed'},
  {id:'closed-late',sales_path:'production',days_to_delivery:-6,current_stage:'closed'},
  {id:'cancelled',delivery_status:'cancelled',days_to_delivery:-1},
];
const r=orderMetrics(rows);assert.equal(r.active,3);assert.equal(r.late,1);assert.equal(r.dueSoon,1);assert.equal(r.production,1);assert.equal(r.rnd,1);assert.ok(r.late<=r.active);
assert.equal(isOpenOrder({total_stages:3,done_stages:3,progress_percent:100,current_stage:'final_review'}),true);
assert.equal(isOpenOrder({delivery_status:'delivered',current_stage:'delivered'}),true);
assert.equal(isOpenOrder({is_terminal:true}),false);
assert.equal(isOpenOrder({progress_percent:100, total_stages:5, done_stages:4, current_stage:'final_review'}),true);
assert.equal(isOpenOrder({current_stage:'delivered', total_stages:5, done_stages:3}),true);
assert.equal(isOpenOrder({current_stage:'closed', progress_percent:80}),false);
assert.equal(isOpenOrder({is_cancelled:true}),false);
console.log('ORDER_METRICS_LOCAL_SET_OK');

assert.equal(isOpenOrder({operations_completed:true,current_stage:'draft'}),false);
assert.equal(isOpenOrder({operations_completed:false,current_stage:'draft',progress_percent:100}),true);
