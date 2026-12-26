import assert from 'node:assert/strict';import {buildFlatLoanSchedule,flatInstallmentCount,flatAnnualRateFromTotal} from '../src/lib/loanFlatInterest.js';
const rows=buildFlatLoanSchedule(1000000000,20,24,1);assert.equal(rows.length,24);assert.equal(rows.reduce((n,r)=>n+r.interest_amount,0),400000000);assert.equal(rows.reduce((n,r)=>n+r.amount_due,0),1400000000);assert.equal(rows.reduce((n,r)=>n+r.principal_amount,0),1000000000);assert.equal(flatAnnualRateFromTotal(1000000000,1400000000,24),20);
const part=buildFlatLoanSchedule(120000000,20,12,5);assert.deepEqual(part.map(x=>x.period_months),[5,5,2]);assert.deepEqual(part.map(x=>x.amount_due),[60000000,60000000,24000000]);assert.equal(part.reduce((a,x)=>a+x.interest_amount,0),24000000);assert.equal(flatInstallmentCount(24,3),8);
for(const r of [...rows,...part]) assert.equal(r.principal_amount+r.interest_amount,r.amount_due);
for(const args of [[0,20,12,1],[100,-1,12,1],[100,20,0,1],[100,20,12,0]])assert.throws(()=>buildFlatLoanSchedule(...args));
console.log('LOAN_FLAT_AND_PARTIAL_PERIODS_OK');

assert.equal(buildFlatLoanSchedule(1000000000000,0.0000001,12,1).reduce((a,x)=>a+x.interest_amount,0),1000);
