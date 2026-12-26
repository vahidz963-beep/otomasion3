// Period totals use explicit calendar boundaries supplied by the caller.
// Financial values must be supplied by an authorized, deduplicated source.
export function comparePeriods(current, previous) {
  if (![current, previous].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0)) return { growthPercent: null, reason: 'invalid' };
  if (previous === 0) return { growthPercent: null, reason: current === 0 ? 'both_zero' : 'zero_base' };
  return { growthPercent: (current - previous) / previous * 100, reason: null };
}

// Auditable baseline. Model choice at every backtest origin uses only past data.
function chooseBaseline(series) {
  const avg = (xs) => xs.reduce((a,b)=>a+b,0)/xs.length;
  const naiveErrors=[], meanErrors=[];
  for (let i=3; i<series.length; i++) {
    naiveErrors.push(Math.abs(series[i]-series[i-1]));
    meanErrors.push(Math.abs(series[i]-avg(series.slice(i-3,i))));
  }
  const useMean=avg(meanErrors)<=avg(naiveErrors);
  return {method:useMean?'mean_last_3':'naive_last', value:useMean?avg(series.slice(-3)):series.at(-1), oneStepMae:useMean?avg(meanErrors):avg(naiveErrors),points:naiveErrors.length};
}
function quantile(sorted,p) {
  const x=(sorted.length-1)*p, i=Math.floor(x), fraction=x-i;
  return sorted[i]*(1-fraction)+sorted[Math.min(i+1,sorted.length-1)]*fraction;
}
export function forecastMonthly(series, horizon = 3) {
  if (![1, 3, 6].includes(horizon)) throw new RangeError('unsupported horizon');
  if (!Array.isArray(series) || series.length < 6 || series.some((v) => typeof v !== 'number' || !Number.isFinite(v) || v < 0))
    return { available: false, reason: 'insufficient_or_invalid_data' };
  const model=chooseBaseline(series), errors=[];
  // Each signed error compares total actual with a forecast made at that origin.
  for (let origin=6;origin+horizon<=series.length;origin++) {
    const predicted=chooseBaseline(series.slice(0,origin)).value*horizon;
    const actual=series.slice(origin,origin+horizon).reduce((a,b)=>a+b,0);
    errors.push(actual-predicted);
  }
  const total=model.value*horizon;
  const sorted=[...errors].sort((a,b)=>a-b);
  const uncertainty=sorted.length>=10 ? {
    lower:Math.max(0,total+quantile(sorted,.1)), upper:Math.max(0,total+quantile(sorted,.9)),
    backtestPoints:sorted.length,
  } : null;
  return { available:true, method:model.method, horizon,
    monthly:Array.from({length:horizon},()=>model.value), total,
    rollingOneStepMae:model.oneStepMae, backtestPoints:model.points,
    horizonMae:errors.length?errors.reduce((a,b)=>a+Math.abs(b),0)/errors.length:null,
    horizonBacktestPoints:errors.length, uncertainty,
    warning:'دامنه تجربی بر اساس خطاهای گذشته است؛ پوشش آماری یا دقت آینده را تضمین نمی‌کند.' };
}

// Sales-facing order count by fully observed Persian-calendar months; no revenue inference.
export function monthlyOrderHistory(orders, todayIso, gregorianToJalali, limitHit = false, coverageVerified = false) {
  const parse = (value) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '').slice(0,10));
    if (!match) return null;
    const [, y, m, d] = match.map(Number);
    const check = new Date(Date.UTC(y,m-1,d));
    if (check.getUTCFullYear()!==y || check.getUTCMonth()!==m-1 || check.getUTCDate()!==d) return null;
    const j=gregorianToJalali(y,m,d);
    return j.jy*12+j.jm-1;
  };
  const now=parse(todayIso);
  if (!Number.isInteger(now)) return {available:false,reason:'invalid_today'};
  if (!Array.isArray(orders) || !orders.length) return {available:false,reason:'no_data'};
  if (limitHit) return {available:false,reason:'truncated_history'};
  // A small response is not proof of complete access, pagination or an unfiltered query.
  if (coverageVerified !== true) return {available:false,reason:'coverage_unverified'};
  const counts=new Map();
  for(const row of orders) {
    const month=parse(row.registered_at);
    if(month===null) return {available:false,reason:'missing_date'};
    if (row.delivery_status==='cancelled' || row.is_cancelled) continue;
    counts.set(month,(counts.get(month)||0)+1);
  }
  if(!counts.size) return {available:false,reason:'no_data'};
  const first=Math.min(...counts.keys());
  // No inference for the first observed partial month or current unfinished month.
  const history=[];
  for(let n=first+1;n<now;n++) history.push({year:Math.floor(n/12),month:n%12+1,count:counts.get(n)||0});
  return {available:true,history,firstObservedMonth:first,currentMonthExcluded:true};
}
export function compareCompleteMonthWindows(history, months) {
  if(!Number.isInteger(months) || months<1 || months>12) throw new RangeError('invalid comparison window');
  if(!Array.isArray(history) || history.length<months*2) return {available:false,reason:'insufficient_data'};
  const current=history.slice(-months).reduce((sum,x)=>sum+x.count,0);
  const previous=history.slice(-2*months,-months).reduce((sum,x)=>sum+x.count,0);
  return {available:true,months,current,previous,...comparePeriods(current,previous)};
}
