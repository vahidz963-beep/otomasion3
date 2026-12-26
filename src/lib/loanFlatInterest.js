// Simple annual interest on ORIGINAL principal, not declining balance.
// Whole IRR; cumulative allocation conserves both principal and interest.
const MAX = BigInt(Number.MAX_SAFE_INTEGER);
function positiveInt(v, label, max = 7200) {
  const x = Number(v);
  if (!Number.isSafeInteger(x) || x <= 0 || x > max) throw new Error(`${label} معتبر نیست.`);
  return x;
}
function decimalRatio(value) {
  const raw=String(value).trim();
  const text=/[eE]/.test(raw) && Number.isFinite(Number(raw)) ? Number(raw).toFixed(12).replace(/0+$/, '').replace(/\.$/, '') : raw;
  if (!/^\d+(?:\.\d{1,12})?$/.test(text)) throw new Error('نرخ سود باید عددی غیرمنفی با حداکثر ۱۲ رقم اعشار باشد.');
  const [whole, frac='']=text.split('.');
  const den=10n**BigInt(frac.length);const num=BigInt(whole)*den+BigInt(frac||0);
  if(num>10000n*den) throw new Error('نرخ سود سالانه معتبر نیست.');
  return {num,den};
}
function divRound(a,b) {return (a*2n+b)/(2n*b);}
function safeNumber(v) { if(v<0n||v>MAX)throw new Error('مبلغ خارج از محدوده امن ریالی است.');return Number(v);}
export function flatInstallmentCount(months, interval) {
 const d=positiveInt(months,'مدت ماه',7200), m=positiveInt(interval,'فاصله ماه',120);
 const n=Math.ceil(d/m); if(n>600)throw new Error('تعداد اقساط نباید از ۶۰۰ بیشتر باشد.');return n;
}
export function flatAnnualRateFromTotal(principal,total,months) {
 const p=positiveInt(principal,'اصل وام',Number.MAX_SAFE_INTEGER),t=positiveInt(total,'جمع پرداخت',Number.MAX_SAFE_INTEGER),d=positiveInt(months,'مدت ماه');
 if(t<p)throw new Error('جمع پرداختی نمی‌تواند از اصل وام کمتر باشد.');
 const r=(t-p)*1200/p/d;if(!Number.isFinite(r)||r>10000)throw new Error('نرخ سود معتبر نیست.');
 return Number(r.toFixed(12));
}
export function buildFlatLoanSchedule(principal,annualPercent,durationMonths,intervalMonths=1) {
 const p=positiveInt(principal,'اصل وام',Number.MAX_SAFE_INTEGER),d=positiveInt(durationMonths,'مدت ماه'),m=positiveInt(intervalMonths,'فاصله ماه',120);
 const n=flatInstallmentCount(d,m), rate=decimalRatio(annualPercent);
 const interest=divRound(BigInt(p)*rate.num*BigInt(d),rate.den*1200n);
 const total=BigInt(p)+interest;if(total>MAX)throw new Error('جمع وام خارج از محدوده امن ریالی است.');
 const regular=divRound(total*BigInt(Math.min(m,d)),BigInt(d));
 let prevTotal=0n, prevPrincipal=0n;const rows=[];
 for(let i=0;i<n;i++){
   const duration = i===n-1 ? d-i*m : m;
   const amount=i===n-1 ? total-prevTotal : regular;
   const cumulative=prevTotal+amount;
   const cumulativePrincipal=i===n-1 ? BigInt(p) : divRound(BigInt(p)*cumulative,total);
   const principalPart=cumulativePrincipal-prevPrincipal, interestPart=amount-principalPart;
   if(amount<=0n||principalPart<0n||interestPart<0n) throw new Error('مقادیر برای تقسیم ریالی اقساط مناسب نیست.');
   rows.push({installment_no:i+1, period_months:duration, principal_amount:safeNumber(principalPart), interest_amount:safeNumber(interestPart), fee_amount:0, amount_due:safeNumber(amount)});
   prevTotal=cumulative;prevPrincipal=cumulativePrincipal;
 }
 return rows;
}
