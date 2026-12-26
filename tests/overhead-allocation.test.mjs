import assert from 'node:assert/strict';
import {allocateOverheadByRevenue as allocate} from '../src/lib/overheadAllocation.js';
const o=[{id:'a',revenueRials:'100'},{id:'b',revenueRials:'300'}];
assert.equal(allocate({overheadRials:'100',orders:o}).reason,'coverage_unverified');
const x=allocate({overheadRials:'101',orders:o,coverageVerified:true});
assert.deepEqual(x.allocations,[{id:'a',allocatedRials:'25'},{id:'b',allocatedRials:'76'}]);
assert.equal(x.totalRevenueRials,'400');
const ties=[{id:'b',revenueRials:'1'},{id:'a',revenueRials:'1'},{id:'c',revenueRials:'1'}];
const amounts=(v)=>Object.fromEntries(v.allocations.map(r=>[r.id,r.allocatedRials]));
assert.deepEqual(amounts(allocate({overheadRials:'1',orders:ties,coverageVerified:true})),{a:'1',b:'0',c:'0'});
assert.deepEqual(amounts(allocate({overheadRials:'1',orders:[...ties].reverse(),coverageVerified:true})),{a:'1',b:'0',c:'0'});
assert.equal(allocate({overheadRials:'100',orders:[{id:'a',revenueRials:'0'}],coverageVerified:true}).unallocatedRials,'100');
assert.throws(()=>allocate({overheadRials:'3.5',orders:o,coverageVerified:true}));
assert.throws(()=>allocate({overheadRials:'3',orders:[o[0],o[0]],coverageVerified:true}));
const huge=allocate({overheadRials:'999999999999999999999999',orders:o,coverageVerified:true});
assert.equal(huge.allocations.reduce((a,b)=>a+BigInt(b.allocatedRials),0n),999999999999999999999999n);
for(let i=1;i<=100;i++) {
  const rows=Array.from({length:12},(_,j)=>({id:String(j),revenueRials:String((i*j+7)%31)}));
  const out=allocate({overheadRials:String(i),orders:rows,coverageVerified:true});
  assert.equal(out.allocations.reduce((v,r)=>v+BigInt(r.allocatedRials),0n),BigInt(i));
}
console.log('OVERHEAD_REVENUE_ALLOCATION_EXACT_RIAL_OK');
