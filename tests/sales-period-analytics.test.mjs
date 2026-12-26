import assert from 'node:assert/strict';
import { comparePeriods, forecastMonthly } from '../src/lib/salesPeriodAnalytics.js';
assert.equal(comparePeriods(150,100).growthPercent,50);
assert.equal(comparePeriods(100,0).growthPercent,null);
assert.equal(comparePeriods(0,0).reason,'both_zero');
assert.equal(comparePeriods(-1,5).reason,'invalid');
assert.equal(forecastMonthly([1,2,3],1).available,false);
for(const horizon of [1,3,6]) { const f=forecastMonthly([10,10,10,10,10,10],horizon); assert.equal(f.total,horizon*10); assert.equal(f.rollingOneStepMae,0); }
assert.equal(forecastMonthly([1,2,3,4,5,6],3).backtestPoints,3);
assert.throws(()=>forecastMonthly([1,2,3,4,5,6],2));
console.log('SALES_PERIOD_ANALYTICS_BASELINE_OK');
const { monthlyOrderHistory, compareCompleteMonthWindows } = await import('../src/lib/salesPeriodAnalytics.js');
const {gregorianToJalali} = await import('../src/lib/formatters.js');
const series=[{registered_at:'2023-03-22'},{registered_at:'2023-04-21'},{registered_at:'2023-04-23'},{registered_at:'2023-05-25'},{registered_at:'2023-05-26',delivery_status:'cancelled'}];
const h=monthlyOrderHistory(series,'2023-06-30',gregorianToJalali,false,true);
assert.deepEqual(h.history.map(x=>x.count),[2,1]);
assert.equal(compareCompleteMonthWindows(h.history,1).growthPercent,-50);
assert.equal(monthlyOrderHistory(series,'2023-06-30',gregorianToJalali,true).reason,'truncated_history');
assert.equal(monthlyOrderHistory([{registered_at:null}],'2023-06-30',gregorianToJalali,false,true).reason,'missing_date');
assert.equal(compareCompleteMonthWindows(h.history,3).reason,'insufficient_data');
console.log('SALES_JALALI_COMPLETE_MONTHS_OK');

assert.equal(monthlyOrderHistory(series,'2023-06-30',gregorianToJalali,false).reason,'coverage_unverified');
assert.equal(monthlyOrderHistory(series,'2023-06-30',gregorianToJalali,false,false).reason,'coverage_unverified');
console.log('SALES_HISTORY_COVERAGE_FAIL_CLOSED_OK');

for (const horizon of [1,3,6]) {
  const f=forecastMonthly(Array(30).fill(10),horizon);
  assert.ok(f.uncertainty);
  assert.equal(f.uncertainty.lower,horizon*10);
  assert.equal(f.uncertainty.upper,horizon*10);
  assert.equal(f.horizonMae,0);
  assert.equal(f.horizonBacktestPoints,25-horizon);
}
assert.equal(forecastMonthly(Array(10).fill(4),6).uncertainty,null);
const fluctuating=forecastMonthly(Array.from({length:35},(_,i)=>i%3===0?15:5),3);
assert.ok(fluctuating.uncertainty.lower>=0 && fluctuating.uncertainty.lower<=fluctuating.uncertainty.upper);
console.log('SALES_FORECAST_HORIZON_BACKTEST_OK');
