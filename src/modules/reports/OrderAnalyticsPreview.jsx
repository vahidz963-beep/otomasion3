import React, { useMemo, useState } from 'react';
import { LineChart, Line, ResponsiveContainer, CartesianGrid, XAxis, YAxis, Tooltip } from 'recharts';
import { gregorianToJalali, formatNumber } from '../../lib/formatters';
import { monthlyOrderHistory, compareCompleteMonthWindows, forecastMonthly } from '../../lib/salesPeriodAnalytics';
import { openPrintable } from '../../lib/orderApi';
import './OrderAnalyticsPreview.css';

function tehranDate() {
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Tehran',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const val = (key) => parts.find((x) => x.type === key)?.value;
  return `${val('year')}-${val('month')}-${val('day')}`;
}
const reasons = {
  no_data:'اطلاعات کافی وجود ندارد.', truncated_history:'به سقف ۲۰۰۰ سفارش رسیده‌ایم؛ پوشش تاریخچه کامل تأیید نمی‌شود.',
  coverage_unverified:'کامل بودن داده‌ها و محدوده دسترسی تأیید نشده است؛ تحلیل نمایش داده نمی‌شود.',
  missing_date:'تاریخ حداقل یک سفارش قابل اعتماد نیست.', invalid_today:'تاریخ فعلی معتبر نیست.',
  insufficient_data:'تاریخچهٔ کامل برای دورهٔ انتخاب‌شده کافی نیست.', insufficient_or_invalid_data:'حداقل شش ماه کامل و معتبر برای پیش‌بینی لازم است.',
};

// Order counts only; never presented as revenue, profitability, cashflow or inventory.
export default function OrderAnalyticsPreview({ orders = [], isLoading = false, error = null, coverageVerified = false, limitHit = false }) {
  const [months,setMonths]=useState(1); const [horizon,setHorizon]=useState(3);
  const [exportError,setExportError]=useState('');
  const data=useMemo(()=>limitHit ? {available:false,reason:'truncated_history'} : monthlyOrderHistory(orders,tehranDate(),gregorianToJalali,false,coverageVerified),[orders,coverageVerified,limitHit]);
  const history=data.history || [];
  const comparison=compareCompleteMonthWindows(history,months);
  const forecast=forecastMonthly(history.map((x)=>x.count),horizon);
  if (isLoading) return <section className="ord-report">در حال دریافت اطلاعات…</section>;
  if (error) return <section className="ord-report">دریافت اطلاعات گزارش ناموفق بود.</section>;
  const summary = [
    ['دامنه','ماه‌های کامل مشاهده‌شده؛ ماه اول مشاهده‌شده و ماه جاری حذف شده‌اند'],
    ['محدودیت','فقط تعداد سفارش؛ شامل فروش، سود و جریان نقد نیست'],
    ['دوره مقایسه (ماه)',months],
    ['تعداد دوره اخیر',comparison.available?comparison.current:'داده کافی نیست'],
    ['تعداد دوره قبل',comparison.available?comparison.previous:'داده کافی نیست'],
    ['رشد درصد',comparison.available && comparison.growthPercent!==null?comparison.growthPercent:'قابل محاسبه نیست'],
    ['افق پیش‌بینی (ماه)',horizon],
    ['برآورد مجموع',forecast.available?forecast.total:'داده کافی نیست'],
    ['روش پیش‌بینی',forecast.available?(forecast.method==='mean_last_3'?'میانگین سه ماه':'آخرین ماه'):'داده کافی نیست'],
    ['خطای متوسط افق',forecast.horizonMae ?? 'داده کافی نیست'],
    ['تعداد آزمون افق',forecast.horizonBacktestPoints ?? 0],
    ['حد پایین دامنه تجربی',forecast.uncertainty?.lower ?? 'داده کافی نیست'],
    ['حد بالای دامنه تجربی',forecast.uncertainty?.upper ?? 'داده کافی نیست'],
    ['هشدار','دامنه تجربی خطاهای گذشته است؛ دقت یا پوشش آماری آینده تضمین نمی‌شود'],
  ];
  async function downloadXlsx() {
    try {
      setExportError('');
      const XLSX=await import('xlsx'); const wb=XLSX.utils.book_new();
      const rows=[['ماه شمسی کامل','تعداد سفارش ثبت‌شده (بدون لغوشده)'],...history.map((x)=>[`${x.year}/${String(x.month).padStart(2,'0')}`,x.count]),[],...summary];
      const sheet=XLSX.utils.aoa_to_sheet(rows);
      sheet['!cols']=[{wch:38},{wch:75}];
      XLSX.utils.book_append_sheet(wb,sheet,'Orders'); XLSX.writeFile(wb,'orders-analysis.xlsx');
    } catch { setExportError('ساخت فایل اکسل ناموفق بود؛ دوباره تلاش کنید.'); }
  }
  function printReport() {
    try {
      setExportError('');
      // Labels are fixed text and all computed values come from validated numeric history.
      const safe=(x)=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
      const rows=history.map((r)=>`<tr><td>${Number(r.year)}/${String(Number(r.month)).padStart(2,'0')}</td><td>${Number(r.count)}</td></tr>`).join('');
      const summaryRows=summary.map(([key,value])=>`<tr><td>${safe(key)}</td><td>${safe(typeof value==='number'?formatNumber(value):value)}</td></tr>`).join('');
      openPrintable('تحلیل تعداد سفارش', `<p>ماه‌های شمسی کامل؛ لغوشده‌ها حذف شده‌اند. این گزارش سود یا فروش ریالی نیست.</p><table><thead><tr><th>ماه</th><th>تعداد</th></tr></thead><tbody>${rows}</tbody></table><h2>خلاصه تحلیل و پیش‌بینی</h2><table><tbody>${summaryRows}</tbody></table>`);
    } catch { setExportError('ساخت نسخه چاپی ناموفق بود؛ دوباره تلاش کنید.'); }
  }
  return <main className="ord-report" dir="rtl">
    <h1>تحلیل تعداد سفارش</h1>{exportError && <div role="alert">{exportError}</div>}<p>بر مبنای تاریخ ثبت و بدون سفارش‌های لغوشده؛ ماه جاری و اولین ماه مشاهده‌شده در محاسبه نیستند. این گزارش مبلغ فروش یا سود نیست.</p>
    {!data.available ? <div role="alert">{reasons[data.reason] || 'داده کافی نیست.'}</div> : <>
      <div className="ord-report-actions"><button type="button" onClick={downloadXlsx}>اکسل</button><button type="button" onClick={printReport}>چاپ / ذخیره PDF</button></div>
      <label>مقایسه دو دورهٔ متوالی از ماه‌های کامل <select value={months} onChange={(e)=>setMonths(Number(e.target.value))}>{[1,3,6,12].map((n)=><option value={n} key={n}>{n} ماهه</option>)}</select></label>
      {comparison.available ? <p>دورهٔ اخیر: {formatNumber(comparison.current)} · دورهٔ قبل: {formatNumber(comparison.previous)} · رشد: {comparison.growthPercent===null?'به‌دلیل مبنای صفر قابل محاسبه نیست':`${formatNumber(comparison.growthPercent)}٪`}</p> : <p>{reasons[comparison.reason]}</p>}
      {history.length>0 && <div className="ord-chart"><ResponsiveContainer width="100%" height={260}><LineChart data={history.map((r)=>({...r,label:`${r.year}/${String(r.month).padStart(2,'0')}`}))}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="label"/><YAxis allowDecimals={false}/><Tooltip/><Line type="monotone" dataKey="count" name="سفارش" stroke="#23705a"/></LineChart></ResponsiveContainer></div>}
      <label>افق پیش‌بینی <select value={horizon} onChange={(e)=>setHorizon(Number(e.target.value))}>{[1,3,6].map((n)=><option value={n} key={n}>{n} ماه</option>)}</select></label>
      {forecast.available ? <p>برآورد مجموع {formatNumber(forecast.total)} سفارش · روش {forecast.method==='mean_last_3'?'میانگین ۳ ماه اخیر':'آخرین ماه'} · خطای میانگین مطلق ارزیابی یک‌ماهه {formatNumber(forecast.rollingOneStepMae)} سفارش ({formatNumber(forecast.backtestPoints)} آزمون). {forecast.warning} {forecast.horizonMae !== null && <>خطای متوسط مجموع افق انتخابی: {formatNumber(forecast.horizonMae)} در {formatNumber(forecast.horizonBacktestPoints)} آزمون. </>}{forecast.uncertainty ? <>دامنه تجربی مجموع: {formatNumber(forecast.uncertainty.lower)} تا {formatNumber(forecast.uncertainty.upper)} سفارش (صدک‌های ۱۰ و ۹۰ خطا در {formatNumber(forecast.uncertainty.backtestPoints)} آزمون).</> : <>برای دامنه تجربی دست‌کم ۱۰ آزمون گذشته در همین افق لازم است.</>}</p> : <p>{reasons[forecast.reason]}</p>}
    </>}
  </main>;
}
