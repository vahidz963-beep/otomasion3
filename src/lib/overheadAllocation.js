// Revenue-proportional allocation of an already-vetted, nonduplicated overhead pool.
// Values are exact integer rials encoded as decimal strings. This does not determine
// eligible expenses, revenue recognition, source completeness, or accounting profit.
const wholeRials = (value) => {
  if (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value)) throw new TypeError('amount must be a nonnegative integer-rial string');
  return BigInt(value);
};

export function allocateOverheadByRevenue({ overheadRials, orders, coverageVerified = false }) {
  if (coverageVerified !== true) return {available:false,reason:'coverage_unverified'};
  const pool=wholeRials(overheadRials);
  if (!Array.isArray(orders)) throw new TypeError('orders must be an array');
  const ids=new Set();
  const entries=orders.map((item)=>{
    if (typeof item?.id!=='string' || !item.id || ids.has(item.id)) throw new TypeError('unique order ids required');
    ids.add(item.id);
    return {id:item.id,revenue:wholeRials(item.revenueRials)};
  });
  const totalRevenue=entries.reduce((sum,item)=>sum+item.revenue,0n);
  if (totalRevenue===0n) return {available:false,reason:'zero_revenue',unallocatedRials:pool.toString()};
  let allocated=0n;
  for(const item of entries) {
    const numerator=pool*item.revenue;
    item.amount=numerator/totalRevenue;
    item.remainder=numerator%totalRevenue;
    allocated+=item.amount;
  }
  // Largest-remainder allocation; a stable identifier breaks ties.
  const ranked=[...entries].sort((a,b)=>a.remainder===b.remainder ? (a.id<b.id?-1:a.id>b.id?1:0) : (a.remainder>b.remainder?-1:1));
  const left=pool-allocated;
  for(let i=0n;i<left;i++) ranked[Number(i)].amount++;
  return {available:true,method:'revenue_share',overheadRials:pool.toString(),totalRevenueRials:totalRevenue.toString(),
    allocations:entries.map(({id,amount})=>({id,allocatedRials:amount.toString()})),
    warning:'سربار بر اساس نسبت فروش تخصیص یافته و سهم هر سفارش برآوردی است.'};
}
