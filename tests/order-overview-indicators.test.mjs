import assert from 'node:assert/strict';import {orderMetrics} from '../src/lib/orderDashboardMetrics.js';
const rows=[
 {id:'none',current_stage:'draft',financial_status:'none',stock_status:'available'},
 {id:'proforma',current_stage:'draft',financial_status:'proforma',stock_status:'unknown'},
 {id:'invoice',current_stage:'draft',financial_status:'invoiced',stock_status:'short'},
 {id:'partial',current_stage:'draft',financial_status:'partial',stock_status:'available'},
 {id:'paid',current_stage:'draft',financial_status:'paid',stock_status:'available'},
 {id:'done',current_stage:'draft',operations_completed:true,financial_status:'none',stock_status:'short'},
 {id:'cancel',current_stage:'draft',is_cancelled:true,financial_status:'none',stock_status:'unknown'},
];
const r=orderMetrics(rows);assert.equal(r.active,5);assert.equal(r.finance,2);assert.equal(r.stock,2);assert.equal(r.paid,1);
console.log('ORDER_FINANCE_AND_STOCK_INDICATORS_DEFINITION_OK');
