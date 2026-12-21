// Nominal annual rate, converted pro-rata to an equal-length payment period.
// Planning calculation only; does not write to accounting or touch existing loans.
function inputs(principal, annualPercent, count, intervalMonths) {
  const p = Number(principal), rate = Number(annualPercent), n = Number(count), m = Number(intervalMonths);
  if (!Number.isSafeInteger(p) || p <= 0) throw new Error('اصل وام باید عدد صحیح مثبت و معتبر ریالی باشد.');
  if (!Number.isFinite(rate) || rate < 0 || rate > 10000) throw new Error('نرخ سود سالانه معتبر نیست.');
  if (!Number.isInteger(n) || n < 1 || n > 600) throw new Error('تعداد اقساط باید بین ۱ و ۶۰۰ باشد.');
  if (!Number.isInteger(m) || m < 1 || m > 120) throw new Error('فاصله اقساط باید بین ۱ و ۱۲۰ ماه باشد.');
  return { p, r: rate / 100 * m / 12, n };
}
export function loanExactPayment(principal, annualPercent, count, intervalMonths = 1) {
  const { p, r, n } = inputs(principal, annualPercent, count, intervalMonths);
  const factor = r === 0 ? 1 / n : r / -Math.expm1(-n * Math.log1p(r));
  const amount = p * factor;
  if (!Number.isFinite(amount) || amount * n > Number.MAX_SAFE_INTEGER) throw new Error('مقادیر وام خارج از محدوده محاسبه امن است.');
  return amount;
}
export function loanAnnualRateFromTotal(principal, total, count, intervalMonths = 1) {
  const p = Number(principal), t = Number(total);
  inputs(p, 0, count, intervalMonths);
  if (!Number.isSafeInteger(t) || t < p) throw new Error('جمع پرداختی نمی‌تواند از اصل وام کمتر باشد.');
  if (t === p) return 0;
  let lo = 0, hi = 1;
  while (hi < 10000 && loanExactPayment(p, hi, count, intervalMonths) * count < t) hi = Math.min(hi * 2, 10000);
  if (loanExactPayment(p, hi, count, intervalMonths) * count < t) throw new Error('جمع پرداختی خارج از بازه قابل محاسبه است.');
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (loanExactPayment(p, mid, count, intervalMonths) * count < t) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}
export function loanInstallmentEstimate(principal, annualPercent, count, intervalMonths = 1) {
  const p = Number(principal), n = Number(count);
  const each = Math.round(loanExactPayment(p, annualPercent, n, intervalMonths));
  const total = each * n;
  if (!Number.isSafeInteger(total) || each <= 0 || total < p) throw new Error('مقادیر وام برای گرد کردن ریالی مناسب نیست.');
  return { installmentRial: each, totalRial: total, interestRial: total - p };
}

// Builds principal and interest in whole rials. The last row absorbs rounding.
export function buildLoanSchedule(principal, annualPercent, count, intervalMonths = 1) {
  const { p, r, n } = inputs(principal, annualPercent, count, intervalMonths);
  const due = Math.round(loanExactPayment(p, annualPercent, n, intervalMonths));
  let balance = p;
  const rows = [];
  for (let i = 0; i < n; i++) {
    const interest = Math.round(balance * r);
    let principalPart = i === n - 1 ? balance : Math.min(balance, due - interest);
    if (!Number.isSafeInteger(interest) || principalPart <= 0 || (i < n - 1 && principalPart >= balance)) throw new Error('این مبلغ و تعداد اقساط با گرد کردن ریالی قابل محاسبه نیست.');
    const amount = principalPart + interest;
    rows.push({ installment_no:i+1, principal_amount:principalPart, interest_amount:interest, fee_amount:0, amount_due:amount });
    balance -= principalPart;
  }
  return rows;
}
