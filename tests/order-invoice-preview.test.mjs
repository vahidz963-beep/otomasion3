import assert from 'node:assert/strict';
import {orderInvoicePreview} from '../src/lib/orderInvoicePreview.js';
assert.deepEqual(orderInvoicePreview([{quantity:2,unit_price:500000,discount_amount:100000},{quantity:1,unit_price:300000,discount_amount:50000}]),{subtotal:1300000,discount:150000,total:1150000});
assert.deepEqual(orderInvoicePreview([{quantity:2,unit_price:10,discount_amount:100}]),{subtotal:20,discount:20,total:0});
assert.equal(orderInvoicePreview([{quantity:0,unit_price:10,discount_amount:0}]),null);
assert.equal(orderInvoicePreview([{quantity:1,unit_price:-10,discount_amount:0}]),null);
assert.deepEqual(orderInvoicePreview([]),{subtotal:0,discount:0,total:0});
console.log('ORDER_INVOICE_PREVIEW_DISCOUNTS_AND_INVALID_OK');
