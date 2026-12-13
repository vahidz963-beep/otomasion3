import { supabase } from './supabaseClient';
import { ARYAMAN_BRAND_FA, ARYAMAN_LOGO_DATA_URI, brandedExcelTableHtml } from './reporting';
import { jalaliToGregorian, toPersianDigits } from './formatters';
import { ARYAMAN_FONT_FAMILY_CSS, buildAryamanFontFaceCss } from './typography';
import { calculateSinglePageScale } from './printLayout';

const FINANCE_LEGAL_NAME_FA = 'پیشرو الکترونیک آریامن پارس';

function assertNoError({ error }, fallbackMessage) {
  if (error) throw new Error(error.message || fallbackMessage);
}

function isMissingRpc(error) {
  const msg = String(error?.message || '').toLowerCase();
  return error?.code === 'PGRST202' || msg.includes('could not find the function') || msg.includes('does not exist');
}

function isMissingColumn(error) {
  const text = `${error?.message || ''} ${error?.details || ''} ${error?.hint || ''} ${error?.code || ''}`.toLowerCase();
  return text.includes('column') && (text.includes('does not exist') || text.includes('could not find') || text.includes('schema cache') || text.includes('42703') || text.includes('pgrst204'));
}

async function syncReservationForApprovedInvoice(documentId) {
  if (!documentId) return null;
  const res = await supabase.rpc('fn_sync_order_reservation_for_finance_document', { p_document_id: documentId });
  if (res.error) {
    if (isMissingRpc(res.error)) throw new Error('Migration 126 اجرا نشده است؛ تأیید فاکتور نباید قبل از فعال‌شدن گردش جدید ارسال انجام شود.');
    throw new Error(res.error.message || 'خطا در رزرو موجودی فاکتور');
  }
  return res.data || null;
}

export async function syncPurchaseInvoiceInventory(documentId, reason = 'همگام‌سازی فاکتور خرید با انبار', forceHistorical = false) {
  if (!documentId) return null;
  const res = await supabase.rpc('fn_sync_purchase_invoice_inventory', {
    p_document_id: documentId,
    p_reason: reason,
    p_force_historical: !!forceHistorical,
  });
  if (res.error) {
    if (isMissingRpc(res.error)) throw new Error('Migration 130 اجرا نشده است؛ ورود خودکار فاکتور خرید به انبار در دسترس نیست.');
    throw new Error(res.error.message || 'خطا در همگام‌سازی فاکتور خرید و انبار');
  }
  return res.data || null;
}

export async function convertProformaToInvoice(proformaId) {
  const res = await supabase.rpc('fn_convert_finance_proforma_to_invoice', {
    p_proforma_id: proformaId,
  });
  assertNoError(res, 'خطا در تبدیل پیش‌فاکتور به فاکتور');
  return res.data;
}

export async function voidFinanceDocument(documentId, reason) {
  const res = await supabase.rpc('fn_void_finance_document', {
    p_document_id: documentId,
    p_reason: reason,
  });
  assertNoError(res, 'خطا در ابطال سند');
  return res.data;
}

export async function createSalesReturnFromInvoice(invoiceId, reason) {
  const res = await supabase.rpc('fn_create_sales_return_from_invoice', {
    p_invoice_id: invoiceId,
    p_reason: reason,
  });
  assertNoError(res, 'خطا در ایجاد فاکتور برگشتی');
  return res.data;
}


function pad2(value) { return String(value).padStart(2, '0'); }
function gregorianToIso({ gy, gm, gd }) { return `${gy}-${pad2(gm)}-${pad2(gd)}`; }
function previousGregorianDayIso({ gy, gm, gd }) {
  const d = new Date(Date.UTC(Number(gy), Number(gm) - 1, Number(gd)));
  d.setUTCDate(d.getUTCDate() - 1);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}
const FISCAL_MONTH_NAMES_FA = ['فروردین','اردیبهشت','خرداد','تیر','مرداد','شهریور','مهر','آبان','آذر','دی','بهمن','اسفند'];
function buildJalaliFiscalYearPayload(jalaliYear, title) {
  const jy = Number(String(jalaliYear || '').replace(/[^0-9]/g, ''));
  if (!Number.isInteger(jy) || jy < 1300 || jy > 1600) throw new Error('سال مالی باید یک سال شمسی معتبر باشد؛ مثال: ۱۴۰۶');
  const startDate = gregorianToIso(jalaliToGregorian(jy, 1, 1));
  const endDate = previousGregorianDayIso(jalaliToGregorian(jy + 1, 1, 1));
  const periods = FISCAL_MONTH_NAMES_FA.map((name, index) => {
    const jm = index + 1;
    const periodStart = gregorianToIso(jalaliToGregorian(jy, jm, 1));
    const nextStart = jm === 12 ? jalaliToGregorian(jy + 1, 1, 1) : jalaliToGregorian(jy, jm + 1, 1);
    return {
      period_no: jm,
      title_fa: name,
      title_en: `Month ${jm}`,
      start_date: periodStart,
      end_date: previousGregorianDayIso(nextStart),
    };
  });
  return {
    jalaliYear: jy,
    title: title?.trim() || `سال مالی ${toPersianDigits(jy)}`,
    startDate,
    endDate,
    periods,
  };
}

export async function createFinanceFiscalYear({ jalaliYear, title }) {
  const payload = buildJalaliFiscalYearPayload(jalaliYear, title);

  const rpcRes = await supabase.rpc('fn_create_finance_fiscal_year_with_periods', {
    p_title: payload.title,
    p_start_date: payload.startDate,
    p_end_date: payload.endDate,
    p_periods: payload.periods,
  });
  if (!rpcRes.error) return { id: rpcRes.data, ...payload };
  if (!isMissingRpc(rpcRes.error)) throw new Error(rpcRes.error.message || 'خطا در ثبت سال مالی');

  // Backward-compatible fallback until SQL 063 is applied.
  const duplicateRes = await supabase
    .from('finance_fiscal_years')
    .select('id')
    .eq('start_date', payload.startDate)
    .eq('end_date', payload.endDate)
    .maybeSingle();
  if (duplicateRes.error) throw new Error(duplicateRes.error.message || 'خطا در بررسی سال مالی تکراری');
  if (duplicateRes.data?.id) throw new Error('این سال مالی قبلاً ثبت شده است.');

  const yearRes = await supabase
    .from('finance_fiscal_years')
    .insert({ title: payload.title, start_date: payload.startDate, end_date: payload.endDate })
    .select('id')
    .single();
  assertNoError(yearRes, 'خطا در ثبت سال مالی');

  const periodsRes = await supabase
    .from('finance_fiscal_periods')
    .insert(payload.periods.map((period) => ({ ...period, fiscal_year_id: yearRes.data.id })));
  assertNoError(periodsRes, 'سال مالی ثبت شد اما ایجاد ماه‌های مالی با خطا روبه‌رو شد');
  return { id: yearRes.data.id, ...payload };
}


function normalAccountBalance(accountType, debitTotal, creditTotal) {
  if (['asset', 'expense', 'cost_of_goods_sold'].includes(accountType)) return Number(debitTotal || 0) - Number(creditTotal || 0);
  return Number(creditTotal || 0) - Number(debitTotal || 0);
}
function accountTypeLabelFa(type) {
  return ({
    asset: 'دارایی',
    liability: 'بدهی',
    equity: 'حقوق مالکانه',
    revenue: 'درآمد',
    expense: 'هزینه',
    cost_of_goods_sold: 'بهای تمام‌شده',
  }[type] || type || '—');
}
function roundRial(value) { return Math.round(Number(value || 0)); }
function toFlatBalanceLine(row = {}) {
  const account = row.finance_accounts || row.account || {};
  const entry = row.finance_journal_entries || row.entry || {};
  return {
    entry_id: row.entry_id || entry.id || null,
    entry_number: row.entry_number || entry.entry_number || null,
    entry_date: row.entry_date || entry.entry_date || null,
    account_id: row.account_id || account.id || null,
    account_code: row.account_code || account.code || '',
    account_name_fa: row.account_name_fa || account.name_fa || 'بدون عنوان',
    account_name_en: row.account_name_en || account.name_en || '',
    account_type: row.account_type || account.account_type || 'asset',
    debit_amount: Number(row.debit_amount || 0),
    credit_amount: Number(row.credit_amount || 0),
    line_description: row.line_description || row.description || '',
  };
}
async function fetchBalanceSheetLines(asOfDate) {
  const rpcRes = await supabase.rpc('fn_finance_balance_sheet_lines', { p_as_of_date: asOfDate });
  if (!rpcRes.error) return (rpcRes.data || []).map(toFlatBalanceLine);
  if (!isMissingRpc(rpcRes.error)) throw new Error(rpcRes.error.message || 'خطا در دریافت خطوط ترازنامه');

  // Backward-compatible fallback until SQL 064 is applied.
  const all = [];
  const pageSize = 1000;
  let from = 0;
  while (true) {
    const res = await supabase
      .from('finance_journal_lines')
      .select('id, debit_amount, credit_amount, description, account_id, finance_accounts(id, code, name_fa, name_en, account_type), finance_journal_entries!inner(id, entry_number, entry_date, status)')
      .eq('finance_journal_entries.status', 'posted')
      .lte('finance_journal_entries.entry_date', asOfDate)
      .range(from, from + pageSize - 1);
    assertNoError(res, 'خطا در دریافت خطوط اسناد حسابداری برای ترازنامه');
    all.push(...(res.data || []).map(toFlatBalanceLine));
    if (!res.data || res.data.length < pageSize) break;
    from += pageSize;
  }
  return all;
}

export async function fetchFinanceBalanceSheet({ fiscalYear, fiscalYearId, asOfDate } = {}) {
  let year = fiscalYear || null;
  if (!year && fiscalYearId) {
    const yearRes = await supabase
      .from('finance_fiscal_years')
      .select('id, title, start_date, end_date, is_closed')
      .eq('id', fiscalYearId)
      .single();
    assertNoError(yearRes, 'خطا در دریافت سال مالی برای ترازنامه');
    year = yearRes.data;
  }
  if (!year) throw new Error('برای تهیه ترازنامه ابتدا یک سال مالی انتخاب کنید.');

  const reportDate = asOfDate || year.end_date || new Date().toISOString().slice(0, 10);
  const lines = await fetchBalanceSheetLines(reportDate);
  const startDate = year.start_date || '0001-01-01';
  const accountMap = new Map();
  const uniqueEntryIds = new Set();

  for (const line of lines) {
    if (!line.account_id) continue;
    uniqueEntryIds.add(line.entry_id || `${line.entry_number}-${line.entry_date}`);
    const current = accountMap.get(line.account_id) || {
      account_id: line.account_id,
      account_code: line.account_code,
      account_name_fa: line.account_name_fa,
      account_name_en: line.account_name_en,
      account_type: line.account_type,
      account_type_label: accountTypeLabelFa(line.account_type),
      debit_total: 0,
      credit_total: 0,
      period_debit_total: 0,
      period_credit_total: 0,
    };
    current.debit_total += Number(line.debit_amount || 0);
    current.credit_total += Number(line.credit_amount || 0);
    if (String(line.entry_date || '') >= startDate && String(line.entry_date || '') <= reportDate) {
      current.period_debit_total += Number(line.debit_amount || 0);
      current.period_credit_total += Number(line.credit_amount || 0);
    }
    accountMap.set(line.account_id, current);
  }

  const allAccounts = [...accountMap.values()].map((account) => ({
    ...account,
    balance: roundRial(normalAccountBalance(account.account_type, account.debit_total, account.credit_total)),
    period_balance: roundRial(normalAccountBalance(account.account_type, account.period_debit_total, account.period_credit_total)),
  })).sort((a, b) => String(a.account_code).localeCompare(String(b.account_code), 'fa'));

  const visible = (type) => allAccounts.filter((account) => account.account_type === type && Math.abs(Number(account.balance || 0)) > 0);
  const assets = visible('asset');
  const liabilities = visible('liability');
  const equityBase = visible('equity');
  const revenues = allAccounts.filter((account) => account.account_type === 'revenue' && Math.abs(Number(account.period_balance || 0)) > 0);
  const expenses = allAccounts.filter((account) => ['expense', 'cost_of_goods_sold'].includes(account.account_type) && Math.abs(Number(account.period_balance || 0)) > 0);

  const totalAssets = roundRial(assets.reduce((sum, account) => sum + Number(account.balance || 0), 0));
  const totalLiabilities = roundRial(liabilities.reduce((sum, account) => sum + Number(account.balance || 0), 0));
  const totalEquityBase = roundRial(equityBase.reduce((sum, account) => sum + Number(account.balance || 0), 0));
  const totalRevenue = roundRial(revenues.reduce((sum, account) => sum + Number(account.period_balance || 0), 0));
  const totalExpenses = roundRial(expenses.reduce((sum, account) => sum + Number(account.period_balance || 0), 0));
  const netIncome = roundRial(totalRevenue - totalExpenses);
  const equity = [
    ...equityBase,
    {
      account_id: 'current-year-net-income',
      account_code: 'نتیجه',
      account_name_fa: netIncome >= 0 ? 'سود سال جاری' : 'زیان سال جاری',
      account_type: 'equity',
      account_type_label: 'حقوق مالکانه',
      debit_total: 0,
      credit_total: 0,
      balance: netIncome,
      period_balance: netIncome,
      is_result_row: true,
    },
  ].filter((account) => Math.abs(Number(account.balance || 0)) > 0 || account.is_result_row);
  const totalEquity = roundRial(totalEquityBase + netIncome);
  const totalLiabilitiesAndEquity = roundRial(totalLiabilities + totalEquity);
  const difference = roundRial(totalAssets - totalLiabilitiesAndEquity);

  return {
    fiscalYear: year,
    asOfDate: reportDate,
    generatedAt: new Date().toISOString(),
    sourceEntryCount: uniqueEntryIds.size,
    sourceLineCount: lines.length,
    sections: { assets, liabilities, equity, revenues, expenses },
    totals: {
      assets: totalAssets,
      liabilities: totalLiabilities,
      equityBase: totalEquityBase,
      revenue: totalRevenue,
      expenses: totalExpenses,
      netIncome,
      equity: totalEquity,
      liabilitiesAndEquity: totalLiabilitiesAndEquity,
      difference,
      isBalanced: Math.abs(difference) <= 1,
    },
  };
}

export async function closeFiscalPeriod(periodId) {
  const res = await supabase.rpc('fn_close_fiscal_period', {
    p_period_id: periodId,
  });
  assertNoError(res, 'خطا در بستن ماه مالی');
  return res.data;
}

export async function reopenFiscalPeriod(periodId) {
  const res = await supabase.rpc('fn_reopen_fiscal_period', {
    p_period_id: periodId,
  });
  assertNoError(res, 'خطا در بازگشایی ماه مالی');
  return res.data;
}

export async function closeFiscalYear(fiscalYearId) {
  const res = await supabase.rpc('fn_close_fiscal_year', {
    p_fiscal_year_id: fiscalYearId,
  });
  assertNoError(res, 'خطا در بستن سال مالی');
  return res.data;
}

export async function reopenFiscalYear(fiscalYearId) {
  const res = await supabase.rpc('fn_reopen_fiscal_year', {
    p_fiscal_year_id: fiscalYearId,
  });
  assertNoError(res, 'خطا در بازگشایی سال مالی');

  // In older database versions the year RPC reopens only the year row.
  // Reopen all periods as well, while still using the admin-only period RPC.
  const periodsRes = await supabase
    .from('finance_fiscal_periods')
    .select('id')
    .eq('fiscal_year_id', fiscalYearId)
    .eq('is_closed', true);
  assertNoError(periodsRes, 'خطا در دریافت ماه‌های سال مالی برای بازگشایی');
  for (const period of periodsRes.data || []) {
    const periodRes = await supabase.rpc('fn_reopen_fiscal_period', { p_period_id: period.id });
    assertNoError(periodRes, 'خطا در بازگشایی ماه‌های سال مالی');
  }
  return res.data;
}

function normalizeDocumentItems(documentId, items = []) {
  return items
    .filter((item) => item.description_fa && Number(item.quantity) > 0)
    .map((item, index) => ({
      document_id: documentId,
      line_no: index + 1,
      item_type: item.item_type || 'service',
      description_fa: item.description_fa,
      description_en: item.description_en || null,
      quantity: Number(item.quantity || 1),
      unit: item.unit || 'عدد',
      unit_price: Number(item.unit_price || 0),
      discount_amount: Number(item.discount_amount || 0),
      tax_rate: Number(item.tax_rate || 0),
      warehouse_item_id: item.warehouse_item_id || null,
      order_item_id: item.order_item_id || null,
      expense_category_id: item.expense_category_id || null,
      cost_center_id: item.cost_center_id || null,
      price_currency_snapshot: item.price_currency_snapshot || null,
      base_cost_price_snapshot: item.base_cost_price_snapshot ?? null,
      base_sale_price_snapshot: item.base_sale_price_snapshot ?? null,
      exchange_rate_rial_snapshot: item.exchange_rate_rial_snapshot ?? null,
      catalog_cost_rial_snapshot: item.catalog_cost_rial_snapshot ?? null,
      catalog_sale_rial_snapshot: item.catalog_sale_rial_snapshot ?? null,
      price_snapshot_at: item.price_snapshot_at || null,
    }));
}

export async function createSalesInvoiceFromOrder(orderId) {
  const res = await supabase.rpc('fn_create_sales_invoice_from_order', {
    p_order_id: orderId,
  });
  assertNoError(res, 'خطا در ساخت فاکتور از سفارش');
  return res.data;
}

export async function createFinanceDocument({ document, items }) {
  const defaultStatus = document.status || (document.document_type === 'sales_proforma' ? 'sent' : 'approved');
  const docRes = await supabase
    .from('finance_documents')
    .insert({ doc_number: null, ...document, status: defaultStatus })
    .select('id, doc_number')
    .single();
  assertNoError(docRes, 'خطا در ثبت سند مالی');

  const documentId = docRes.data.id;
  const cleanItems = normalizeDocumentItems(documentId, items);

  if (cleanItems.length > 0) {
    const itemsRes = await supabase.from('finance_document_items').insert(cleanItems);
    assertNoError(itemsRes, 'خطا در ثبت اقلام سند مالی');
    const recalcRes = await supabase.rpc('fn_finance_recalculate_document_totals', { p_document_id: documentId });
    assertNoError(recalcRes, 'خطا در محاسبه جمع سند');
  }

  if (document.document_type === 'sales_invoice' && ['approved', 'sent', 'partially_paid', 'paid'].includes(defaultStatus)) {
    await syncReservationForApprovedInvoice(documentId);
  }
  if (document.document_type === 'purchase_invoice' && ['approved', 'sent', 'partially_paid', 'paid'].includes(defaultStatus)) {
    await syncPurchaseInvoiceInventory(documentId, 'ایجاد و تأیید نهایی فاکتور خرید', true);
  }

  return docRes.data;
}

export async function updateFinanceDocument(documentId, { document, items, syncLinkedDocuments = false, edit_reason = '' }) {
  if (syncLinkedDocuments) {
    const cleanItems = normalizeDocumentItems(documentId, items).map(({ document_id: _documentId, ...item }) => item);
    const safeRes = await supabase.rpc('fn_update_confirmed_finance_document', {
      p_document_id: documentId,
      p_document: document || {},
      p_items: cleanItems,
      p_reason: edit_reason || null,
    });
    if (safeRes.error) {
      if (isMissingRpc(safeRes.error)) throw new Error('Migration 127 اجرا نشده است؛ اصلاح اتمیک فاکتور و سند انبار در دسترس نیست.');
      throw new Error(safeRes.error.message || 'خطا در اصلاح اتمیک فاکتور و اسناد مرتبط');
    }
    await syncPurchaseInvoiceInventory(documentId, edit_reason || 'اصلاح فاکتور خرید تأییدشده', true);
    return safeRes.data;
  }

  const docRes = await supabase
    .from('finance_documents')
    .update(document)
    .eq('id', documentId)
    .select('id, doc_number, document_type, status')
    .single();
  assertNoError(docRes, 'خطا در ویرایش سند مالی');

  const deleteRes = await supabase.from('finance_document_items').delete().eq('document_id', documentId);
  assertNoError(deleteRes, 'خطا در حذف اقلام قبلی سند');

  const cleanItems = normalizeDocumentItems(documentId, items);
  if (cleanItems.length > 0) {
    const itemsRes = await supabase.from('finance_document_items').insert(cleanItems);
    assertNoError(itemsRes, 'خطا در ثبت اقلام جدید سند');
  }

  const recalcRes = await supabase.rpc('fn_finance_recalculate_document_totals', { p_document_id: documentId });
  assertNoError(recalcRes, 'خطا در محاسبه جمع سند');

  if (docRes.data.document_type === 'sales_invoice' && ['approved', 'sent', 'partially_paid', 'paid'].includes(docRes.data.status)) {
    await syncReservationForApprovedInvoice(documentId);
  }
  if (docRes.data.document_type === 'purchase_invoice' && ['approved', 'sent', 'partially_paid', 'paid'].includes(docRes.data.status)) {
    await syncPurchaseInvoiceInventory(documentId, edit_reason || 'ویرایش فاکتور خرید', true);
  }

  return docRes.data;
}

export async function postFinanceDocument(documentId) {
  const res = await supabase.rpc('fn_post_finance_document', { p_document_id: documentId });
  assertNoError(res, 'خطا در ثبت سند حسابداری فاکتور');
  await syncReservationForApprovedInvoice(documentId);
  await syncPurchaseInvoiceInventory(documentId, 'تأیید نهایی و ثبت سند حسابداری فاکتور خرید', true);
  return res.data;
}

export async function postFinancePayment(paymentId) {
  const res = await supabase.rpc('fn_post_finance_payment', { p_payment_id: paymentId });
  assertNoError(res, 'خطا در ثبت سند حسابداری پرداخت');
  return res.data;
}


const FINANCE_PAYMENT_COLUMNS = ['direction', 'method', 'status', 'party_id', 'payment_date', 'amount', 'currency', 'bank_account_id', 'cashbox_id', 'related_order_id', 'source_module', 'source_record_id', 'description', 'loan_id', 'category_id', 'category_note', 'transfer_to_bank_account_id'];
const FINANCE_PAYMENT_NULLABLE_COLUMNS = ['party_id', 'bank_account_id', 'cashbox_id', 'related_order_id', 'loan_id', 'category_id', 'category_note', 'transfer_to_bank_account_id', 'source_record_id', 'description'];

// finance_payments must only ever receive its real table columns. Ledger rows
// and form state carry view-only extras (direct_settlement_id, document_id,
// allocation_amount, bank_name, ...); sending them to insert/update makes
// PostgREST reject the whole write with PGRST204, which blocked editing and
// creating transactions from «صندوق و گردش حساب».
export function sanitizeFinancePaymentPayload(payment = {}) {
  const clean = {};
  for (const key of FINANCE_PAYMENT_COLUMNS) {
    if (payment[key] !== undefined) clean[key] = payment[key];
  }
  for (const key of FINANCE_PAYMENT_NULLABLE_COLUMNS) {
    if (clean[key] === '') clean[key] = null;
  }
  return clean;
}

export async function getFinancePaymentForEdit(paymentId) {
  const baseColumns = 'id, payment_number, direction, method, status, party_id, payment_date, amount, currency, bank_account_id, cashbox_id, related_order_id, source_module, source_record_id, description, created_at, transfer_to_bank_account_id';
  let paymentRes = await supabase
    .from('finance_payments')
    .select(`${baseColumns}, category_id, category_note`)
    .eq('id', paymentId)
    .single();
  if (paymentRes.error && isMissingColumn(paymentRes.error)) {
    paymentRes = await supabase
      .from('finance_payments')
      .select(baseColumns)
      .eq('id', paymentId)
      .single();
  }
  assertNoError(paymentRes, 'خطا در دریافت اطلاعات سند دریافت/پرداخت برای ویرایش');

  const allocationsRes = await supabase
    .from('finance_payment_allocations')
    .select('document_id, amount')
    .eq('payment_id', paymentId)
    .order('created_at', { ascending: true });
  assertNoError(allocationsRes, 'خطا در دریافت فاکتور مرتبط با پرداخت');
  const firstAllocation = (allocationsRes.data || [])[0];
  return {
    ...paymentRes.data,
    document_id: firstAllocation?.document_id || '',
    allocation_amount: firstAllocation?.amount || null,
    allocations: allocationsRes.data || [],
  };
}

function createFinanceIdempotencyKey(prefix) {
  return globalThis.crypto?.randomUUID?.() || `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function normalizeDirectTransferLines(lines = []) {
  return lines.map((line) => {
    const lineType = line.line_type === 'party_payment' ? 'party_payment' : 'expense';
    return {
      line_type: lineType,
      category_id: lineType === 'expense' ? (line.category_id || null) : null,
      target_party_id: lineType === 'party_payment' ? (line.target_party_id || null) : null,
      amount: Number(line.amount || 0),
      description: String(line.description || '').trim() || null,
    };
  });
}

export async function createDirectTransfer(payload) {
  const result = await supabase.rpc('fn_create_direct_transfer', {
    p_source_party_id: payload.partyId,
    p_transfer_date: payload.settlementDate,
    p_received_amount: Number(payload.receivedAmount || 0),
    p_lines: normalizeDirectTransferLines(payload.lines),
    p_description: String(payload.description || '').trim() || null,
    p_related_document_id: payload.documentId || null,
    p_related_order_id: payload.relatedOrderId || null,
    p_idempotency_key: payload.idempotencyKey || createFinanceIdempotencyKey('direct-transfer'),
  });
  if (result.error) {
    if (isMissingRpc(result.error)) throw new Error('Migration 137 اجرا نشده است؛ ثبت حواله مستقیم در دسترس نیست.');
    throw new Error(result.error.message || 'خطا در ثبت حواله مستقیم');
  }
  return result.data;
}

export async function reviseDirectTransfer(payload) {
  const result = await supabase.rpc('fn_revise_direct_transfer', {
    p_transfer_id: payload.settlementId,
    p_source_party_id: payload.partyId,
    p_transfer_date: payload.settlementDate,
    p_received_amount: Number(payload.receivedAmount || 0),
    p_lines: normalizeDirectTransferLines(payload.lines),
    p_reason: String(payload.reason || '').trim(),
    p_description: String(payload.description || '').trim() || null,
    p_related_document_id: payload.documentId || null,
    p_related_order_id: payload.relatedOrderId || null,
    p_idempotency_key: payload.idempotencyKey || createFinanceIdempotencyKey('direct-transfer-revision'),
  });
  if (result.error) {
    if (isMissingRpc(result.error)) throw new Error('Migration 137 اجرا نشده است؛ اصلاح نسخه‌دار حواله مستقیم در دسترس نیست.');
    throw new Error(result.error.message || 'خطا در اصلاح امن حواله مستقیم');
  }
  return result.data;
}

export async function voidDirectTransfer(transferId, reason) {
  const result = await supabase.rpc('fn_void_direct_transfer', {
    p_transfer_id: transferId,
    p_reason: String(reason || '').trim(),
  });
  if (result.error) {
    if (isMissingRpc(result.error)) throw new Error('Migration 137 اجرا نشده است؛ ابطال امن حواله مستقیم در دسترس نیست.');
    throw new Error(result.error.message || 'خطا در ابطال حواله مستقیم');
  }
  return result.data;
}

// Compatibility exports for existing callers; public terminology is now
// «حواله مستقیم» and all writes use the migration-137 RPCs above.
export const createDirectExpenseOffset = createDirectTransfer;
export const reviseDirectExpenseOffset = reviseDirectTransfer;
export const voidDirectExpenseOffset = voidDirectTransfer;

export async function createFinancePayment({ payment, allocations = [], rows = [], directExpenseLines = [], post = true }) {
  if (payment?.method === 'direct_expense_offset') {
    const directPayload = {
      settlementId: payment.direct_settlement_id || null,
      partyId: payment.party_id,
      settlementDate: payment.payment_date,
      receivedAmount: Number(payment.amount || 0),
      lines: directExpenseLines,
      description: payment.description,
      documentId: allocations.find((item) => item.document_id)?.document_id || null,
      relatedOrderId: payment.related_order_id || null,
      reason: payment.revision_reason,
      idempotencyKey: payment.idempotency_key,
    };
    return directPayload.settlementId
      ? reviseDirectTransfer(directPayload)
      : createDirectTransfer(directPayload);
  }

  const normalizedRows = rows.length ? rows : [{ amount: payment.amount, description: payment.description }];
  const batchId = normalizedRows.length > 1 ? crypto.randomUUID() : null;
  let firstResult = null;
  for (const row of normalizedRows) {
    const rowPayment = { ...sanitizeFinancePaymentPayload(payment), amount: Number(row.amount || 0), description: row.description || payment.description, batch_id: batchId || null };
    const paymentRes = await supabase.from('finance_payments').insert({ payment_number: null, status: 'draft', ...rowPayment }).select('id, payment_number').single();
    assertNoError(paymentRes, 'خطا در ثبت دریافت/پرداخت');
    if (!firstResult) firstResult = paymentRes.data;
    const paymentId = paymentRes.data.id;
    const cleanAllocations = allocations.filter((a) => a.document_id && Number(a.amount) > 0).map((a) => ({ payment_id: paymentId, document_id: a.document_id, amount: Number(a.amount) }));
    if (cleanAllocations.length > 0) { const allocationRes = await supabase.from('finance_payment_allocations').insert(cleanAllocations); assertNoError(allocationRes, 'خطا در تخصیص پرداخت به فاکتور'); }
    if (post) await postFinancePayment(paymentId);
    if (rowPayment.method === 'loan_payment' && rowPayment.loan_id) {
      const loanRes = await supabase.rpc('fn_finance_apply_loan_payment', { p_loan_id: rowPayment.loan_id, p_start_installment_id: payment.loan_start_installment_id || null, p_paid_amount: Number(rowPayment.amount || 0), p_paid_at: rowPayment.payment_date || new Date().toISOString().slice(0, 10), p_payment_id: paymentId, p_notes: rowPayment.description || 'پرداخت از بخش دریافت/پرداخت حسابداری' });
      assertNoError(loanRes, 'خطا در اتصال پرداخت به وام');
    }
  }
  return firstResult;
}

async function getEditableFinancePayment(paymentId) {
  const res = await supabase
    .from('finance_payments')
    .select('id, payment_number, status, method, loan_id, source_module, source_record_id, description')
    .eq('id', paymentId)
    .single();
  assertNoError(res, 'خطا در دریافت سند دریافت/پرداخت');
  if (['void', 'cancelled'].includes(res.data?.status)) {
    throw new Error('سند باطل‌شده یا لغوشده قابل ویرایش نیست.');
  }
  return res.data;
}

async function recalculateAffectedFinanceDocuments(documentIds = []) {
  const uniqueIds = [...new Set(documentIds.filter(Boolean))];
  for (const documentId of uniqueIds) {
    const recalcRes = await supabase.rpc('fn_finance_update_document_paid_amount', { p_document_id: documentId });
    if (recalcRes.error && !isMissingRpc(recalcRes.error)) {
      throw new Error(recalcRes.error.message || 'خطا در به‌روزرسانی مانده فاکتور مرتبط');
    }
  }
}

export async function updateFinancePayment(paymentId, { payment, allocations = [], post = true, reason = '' }) {
  const existingPayment = await getEditableFinancePayment(paymentId);
  if (existingPayment.method === 'direct_expense_offset') {
    throw new Error('این سند فقط از کارت تخصصی «حواله مستقیم» و به‌صورت اصلاح نسخه‌دار قابل ویرایش است.');
  }

  const oldAllocationsRes = await supabase
    .from('finance_payment_allocations')
    .select('document_id')
    .eq('payment_id', paymentId);
  assertNoError(oldAllocationsRes, 'خطا در دریافت تخصیص‌های قبلی پرداخت');
  const oldDocumentIds = (oldAllocationsRes.data || []).map((a) => a.document_id);

  const voidEntriesRes = await supabase
    .from('finance_journal_entries')
    .update({
      status: 'void',
      description: reason ? `ابطال سند حسابداری قبلی به دلیل ویرایش دریافت/پرداخت: ${reason}` : 'ابطال سند حسابداری قبلی به دلیل ویرایش دریافت/پرداخت',
    })
    .eq('related_payment_id', paymentId)
    .in('status', ['draft', 'posted']);
  assertNoError(voidEntriesRes, 'خطا در ابطال سند حسابداری قبلی پرداخت');

  const paymentRes = await supabase
    .from('finance_payments')
    .update({ ...sanitizeFinancePaymentPayload(payment), status: post ? 'draft' : (payment.status || 'draft') })
    .eq('id', paymentId)
    .select('id, payment_number')
    .single();
  assertNoError(paymentRes, 'خطا در ویرایش دریافت/پرداخت');

  const deleteRes = await supabase.from('finance_payment_allocations').delete().eq('payment_id', paymentId);
  assertNoError(deleteRes, 'خطا در حذف تخصیص‌های قبلی پرداخت');

  const cleanAllocations = allocations
    .filter((a) => a.document_id && Number(a.amount) > 0)
    .map((a) => ({ payment_id: paymentId, document_id: a.document_id, amount: Number(a.amount) }));
  if (cleanAllocations.length > 0) {
    const allocationRes = await supabase.from('finance_payment_allocations').insert(cleanAllocations);
    assertNoError(allocationRes, 'خطا در ثبت تخصیص‌های جدید پرداخت');
  }

  if (post) await postFinancePayment(paymentId);
  await recalculateAffectedFinanceDocuments([...oldDocumentIds, ...cleanAllocations.map((a) => a.document_id)]);
  return paymentRes.data;
}

export async function voidFinancePayment(paymentId, reason = '') {
  const existing = await getEditableFinancePayment(paymentId);

  if (existing.method === 'direct_expense_offset') {
    const transferId = existing.source_record_id;
    if (!transferId) throw new Error('سند مادر حواله مستقیم یافت نشد.');
    return voidDirectTransfer(transferId, reason || 'ابطال از دریافت/پرداخت');
  }

  // Payroll deletion must stay atomic: the payroll payment, cash/bank payment,
  // journal entry and slip balance are voided/recalculated in one database RPC.
  const payrollRes = await supabase
    .from('v_finance_payroll_payments')
    .select('id')
    .eq('payment_id', paymentId)
    .maybeSingle();
  assertNoError(payrollRes, 'خطا در بررسی سند پرداخت حقوق');
  if (payrollRes.data?.id) {
    await voidFinancePayrollPayment(payrollRes.data.id, reason || 'ابطال از صندوق و گردش حساب');
    return { id: paymentId, payment_number: existing.payment_number };
  }

  const oldAllocationsRes = await supabase
    .from('finance_payment_allocations')
    .select('document_id')
    .eq('payment_id', paymentId);
  assertNoError(oldAllocationsRes, 'خطا در دریافت تخصیص‌های پرداخت');

  const voidEntriesRes = await supabase
    .from('finance_journal_entries')
    .update({
      status: 'void',
      description: reason ? `ابطال سند حسابداری دریافت/پرداخت: ${reason}` : 'ابطال سند حسابداری دریافت/پرداخت',
    })
    .eq('related_payment_id', paymentId)
    .in('status', ['draft', 'posted']);
  assertNoError(voidEntriesRes, 'خطا در ابطال سند حسابداری پرداخت');

  const description = [existing.description, reason ? `ابطال/حذف امن: ${reason}` : 'ابطال/حذف امن'].filter(Boolean).join('\n');
  const paymentRes = await supabase
    .from('finance_payments')
    .update({ status: 'void', description })
    .eq('id', paymentId)
    .select('id, payment_number')
    .single();
  assertNoError(paymentRes, 'خطا در ابطال دریافت/پرداخت');
  if (existing.method === 'loan_payment') {
    const reverseRes = await supabase.rpc('fn_finance_reverse_loan_payment', { p_payment_id: paymentId });
    assertNoError(reverseRes, 'خطا در بازگردانی مانده وام پس از ابطال پرداخت');
  }
  if (existing.method === 'loan_receipt') {
    const detachRes = await supabase.rpc('fn_finance_detach_loan_disbursement', { p_payment_id: paymentId });
    assertNoError(detachRes, 'خطا در آزادسازی واریز وام پس از ابطال');
  }

  await recalculateAffectedFinanceDocuments((oldAllocationsRes.data || []).map((a) => a.document_id));
  return paymentRes.data;
}

export async function createFinanceCheck(payload) {
  const res = await supabase
    .from('finance_checks')
    .insert(payload)
    .select('id, internal_check_code')
    .single();
  assertNoError(res, 'خطا در ثبت چک');
  return res.data;
}

export async function updateFinanceCheckStatus(checkId, status) {
  const res = await supabase
    .from('finance_checks')
    .update({ status })
    .eq('id', checkId)
    .select('id')
    .single();
  assertNoError(res, 'خطا در تغییر وضعیت چک');
  return res.data;
}

export async function createAutomationReferral(payload) {
  const res = await supabase
    .from('automation_referrals')
    .insert({ referral_number: null, ...payload })
    .select('id, referral_number')
    .single();
  assertNoError(res, 'خطا در ثبت ارجاع');
  return res.data;
}

export async function createIoDocument(payload) {
  const res = await supabase.from('finance_io_documents').insert({ io_number: null, ...payload }).select('id, io_number').single();
  assertNoError(res, 'خطا در ثبت سند ورودی/خروجی');
  return res.data;
}


export async function createFinanceBankAccount(payload) {
  const res = await supabase.from('finance_bank_accounts').insert({
    account_name: payload.account_name,
    bank_name: payload.bank_name || null,
    account_number: payload.account_number || null,
    iban: payload.iban || null,
    card_number: payload.card_number || null,
    branch_name: payload.branch_name || null,
    account_holder_name: payload.account_holder_name || null,
    notes: payload.notes || null,
    currency: payload.currency || 'IRR',
    account_usage: payload.account_usage || 'official',
    opening_balance: Number(payload.opening_balance || 0),
    is_active: payload.is_active !== false,
  }).select('id').single();
  assertNoError(res, 'خطا در ثبت حساب/کارت بانکی');
  return res.data;
}

export async function updateFinanceBankAccount(id, payload) {
  const res = await supabase.from('finance_bank_accounts').update({
    account_name: payload.account_name,
    bank_name: payload.bank_name || null,
    account_number: payload.account_number || null,
    iban: payload.iban || null,
    card_number: payload.card_number || null,
    branch_name: payload.branch_name || null,
    account_holder_name: payload.account_holder_name || null,
    notes: payload.notes || null,
    currency: payload.currency || 'IRR',
    account_usage: payload.account_usage || 'official',
    opening_balance: Number(payload.opening_balance || 0),
    is_active: payload.is_active !== false,
  }).eq('id', id).select('id').single();
  assertNoError(res, 'خطا در ویرایش حساب/کارت بانکی');
  return res.data;
}


export async function archiveFinanceBankAccount(id, reason = '') {
  const res = await supabase.from('finance_bank_accounts').update({
    is_active: false,
    notes: reason ? `حذف/غیرفعال‌سازی توسط مدیر: ${reason}` : 'حذف/غیرفعال‌سازی توسط مدیر',
  }).eq('id', id).select('id').single();
  assertNoError(res, 'خطا در حذف/غیرفعال‌سازی حساب/کارت بانکی');
  return res.data;
}

export async function updateNumberingRule(ruleKey, patch) {
  const res = await supabase
    .from('finance_numbering_rules')
    .update(patch)
    .eq('rule_key', ruleKey)
    .select('rule_key')
    .single();
  assertNoError(res, 'خطا در ذخیره تنظیمات شماره‌گذاری');
  return res.data;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
}

function brandedReportShell(title, body) {
  const css = `${buildAryamanFontFaceCss()}@page{size:A4;margin:12mm}body{margin:0;background:#f3f5f6;color:#1b2126;direction:rtl;font-family:${ARYAMAN_FONT_FAMILY_CSS};font-synthesis:none;text-rendering:optimizeLegibility;-webkit-font-smoothing:antialiased;padding:22px}.report{background:#fff;border-radius:18px;overflow:hidden;border:1px solid #e7eaec;box-shadow:0 8px 28px rgba(16,36,61,.10)}.brand-head{background:linear-gradient(135deg,#10243d,#1b365d);color:#fff;padding:18px 22px;display:flex;align-items:center;justify-content:space-between;gap:16px}.brand-title{display:flex;align-items:center;gap:12px}.brand-title img{width:54px;height:54px;object-fit:contain;border-radius:14px;background:#fff;padding:5px}.brand-title h1{margin:0;font-size:20px}.brand-title span{display:block;color:#f8d348;font-size:12px;margin-top:4px}.report-date{color:#d8dee3;font-size:12px}.report-body{padding:20px}.report-body h1{margin:0 0 14px;color:#10243d;font-size:20px}.meta{display:grid;grid-template-columns:repeat(2,1fr);gap:10px;margin:16px 0}.meta div{border:1px solid #edf0f2;background:#f8fafb;border-radius:12px;padding:10px}table{width:100%;border-collapse:separate;border-spacing:0;margin-top:12px;overflow:hidden;border:1px solid #e7eaec;border-radius:14px}th{background:#10243d;color:#fff;font-weight:800}td,th{padding:10px;border-bottom:1px solid #edf0f2;text-align:right;font-size:12px}tr:nth-child(even) td{background:#fafafa}.money{direction:ltr}.footer{margin-top:42px;display:flex;justify-content:space-between;gap:16px}.footer span{flex:1;border-top:1px solid #ccd3da;padding-top:10px;text-align:center;color:#5b6670}.print-btn{margin:0 0 12px;background:#a8672e;color:#fff;border:0;border-radius:12px;padding:10px 14px;font-weight:800;cursor:pointer}@media print{body{background:#fff;padding:0}.print-btn{display:none}.report{box-shadow:none;border-radius:0}}`;
  return `<!doctype html><html dir="rtl" lang="fa"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${css}</style></head><body><button class="print-btn" onclick="window.print()">چاپ / ذخیره PDF</button><main class="report"><header class="brand-head"><div class="brand-title"><img src="${ARYAMAN_LOGO_DATA_URI}" alt="Aryaman"><div><h1>${escapeHtml(title)}</h1><span>${ARYAMAN_BRAND_FA}</span></div></div><div class="report-date">گزارش رسمی مالی</div></header><section class="report-body">${body}</section></main></body></html>`;
}


export const FINANCE_PRINT_SETTINGS_STORAGE_KEY = 'aryaman_finance_print_settings_v1';

export const DEFAULT_FINANCE_PRINT_SETTINGS = {
  marginMm: 10,
  fontScale: 1,
  numberScale: 1,
  invoiceOrientation: 'landscape',
  statementOrientation: 'portrait',
  showFooter: true,
};

function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (Number.isNaN(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function getFinancePrintSettings() {
  if (typeof window === 'undefined') return DEFAULT_FINANCE_PRINT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(FINANCE_PRINT_SETTINGS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      ...DEFAULT_FINANCE_PRINT_SETTINGS,
      ...parsed,
      marginMm: clampNumber(parsed.marginMm, 5, 20, DEFAULT_FINANCE_PRINT_SETTINGS.marginMm),
      fontScale: clampNumber(parsed.fontScale, 0.85, 1.45, DEFAULT_FINANCE_PRINT_SETTINGS.fontScale),
      numberScale: clampNumber(parsed.numberScale, 0.85, 1.6, DEFAULT_FINANCE_PRINT_SETTINGS.numberScale),
      invoiceOrientation: ['landscape', 'portrait'].includes(parsed.invoiceOrientation) ? parsed.invoiceOrientation : DEFAULT_FINANCE_PRINT_SETTINGS.invoiceOrientation,
      statementOrientation: ['landscape', 'portrait'].includes(parsed.statementOrientation) ? parsed.statementOrientation : DEFAULT_FINANCE_PRINT_SETTINGS.statementOrientation,
      showFooter: parsed.showFooter !== false,
    };
  } catch {
    return DEFAULT_FINANCE_PRINT_SETTINGS;
  }
}

export function saveFinancePrintSettings(settings = {}) {
  const next = {
    ...DEFAULT_FINANCE_PRINT_SETTINGS,
    ...settings,
    marginMm: clampNumber(settings.marginMm, 5, 20, DEFAULT_FINANCE_PRINT_SETTINGS.marginMm),
    fontScale: clampNumber(settings.fontScale, 0.85, 1.45, DEFAULT_FINANCE_PRINT_SETTINGS.fontScale),
    numberScale: clampNumber(settings.numberScale, 0.85, 1.6, DEFAULT_FINANCE_PRINT_SETTINGS.numberScale),
    invoiceOrientation: ['landscape', 'portrait'].includes(settings.invoiceOrientation) ? settings.invoiceOrientation : DEFAULT_FINANCE_PRINT_SETTINGS.invoiceOrientation,
    statementOrientation: ['landscape', 'portrait'].includes(settings.statementOrientation) ? settings.statementOrientation : DEFAULT_FINANCE_PRINT_SETTINGS.statementOrientation,
    showFooter: settings.showFooter !== false,
  };
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(FINANCE_PRINT_SETTINGS_STORAGE_KEY, JSON.stringify(next));
  }
  return next;
}


export function openOfficialFinancePrint({ title, subtitle = '', body, reportLabel = '', orientation = 'portrait', layout = 'standard', meta = {} }) {
  const safeTitle = escapeHtml(title);
  const printSettings = getFinancePrintSettings();
  const finalOrientation = layout === 'invoice'
    ? (printSettings.invoiceOrientation || orientation)
    : layout === 'statement'
      ? (printSettings.statementOrientation || orientation)
      : orientation;
  const isLandscape = finalOrientation === 'landscape';
  const isInvoice = layout === 'invoice';
  const marginMm = clampNumber(printSettings.marginMm, 5, 20, 10);
  const fontScale = clampNumber(printSettings.fontScale, 0.85, 1.45, 1);
  const numberScale = clampNumber(printSettings.numberScale, 0.85, 1.6, 1);
  const pageSize = isLandscape ? 'A4 landscape' : 'A4 portrait';
  const sheetWidth = `${(isLandscape ? 297 : 210) - (marginMm * 2)}mm`;
  const sheetHeight = `${(isLandscape ? 210 : 297) - (marginMm * 2)}mm`;
  const sheetMinHeight = sheetHeight;
  const printMinHeight = sheetHeight;
  const fs = (value) => `${(Number(value) * fontScale).toFixed(2)}px`;
  const ns = (value) => `${(Number(value) * numberScale).toFixed(2)}px`;
  const css = `
    ${buildAryamanFontFaceCss()}
    @page{size:${pageSize};margin:${marginMm}mm}
    *{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    body{margin:0;background:#eef1f4;color:#050505;direction:rtl;font-family:${ARYAMAN_FONT_FAMILY_CSS};font-synthesis:none;text-rendering:optimizeLegibility;-webkit-font-smoothing:antialiased;padding:${marginMm}mm;font-size:${fs(14)}}
    .print-btn{margin:0 auto 3mm;display:flex;align-items:center;justify-content:center;background:#10243d;color:#fff;border:0;border-radius:10px;padding:8px 14px;font-weight:900;cursor:pointer;box-shadow:0 8px 22px rgba(16,36,61,.20)}
    .official-sheet{width:100%;max-width:${sheetWidth};min-height:${sheetMinHeight};margin:0 auto;background:#fff;border:1.6px solid #151515;padding:0;position:relative;box-shadow:0 12px 34px rgba(15,23,32,.16);overflow:hidden}
    .official-inner{padding:0 0 ${isInvoice ? '2mm' : '7mm'};min-height:inherit;position:relative}
    .official-sheet.invoice-sheet{height:${sheetHeight};min-height:${sheetHeight};max-height:${sheetHeight};overflow:hidden;contain:layout paint}
    .invoice-sheet .official-inner.invoice-content{width:100%;min-height:0;padding-bottom:0;transform-origin:top center;will-change:transform;overflow:visible}
    .official-top{direction:ltr;display:grid;grid-template-columns:38mm 1fr 42mm;align-items:start;gap:4mm;border-bottom:1.6px solid #151515;padding:${isInvoice ? '1.4mm 4mm 1.8mm' : '3mm 4mm 4mm'};min-height:${isInvoice ? '10mm' : '34mm'}}
    .official-top.invoice-top{display:block;min-height:10mm;padding:1.1mm 4mm 1.4mm;position:relative;text-align:center;direction:rtl}.invoice-top .invoice-meta{position:absolute;left:4mm;top:1.6mm;text-align:right;line-height:1.9;font-size:${isInvoice ? ns(11.5) : ns(13.5)};font-weight:850}.invoice-top .invoice-title{font-size:${isInvoice ? fs(17) : fs(22)};font-weight:950;margin:0;text-decoration:underline;text-underline-offset:2px}.invoice-top .invoice-subtitle{font-size:${isInvoice ? fs(9.5) : fs(12.5)};color:#444;margin-top:.8mm}.invoice-top .logo-mini{position:absolute;right:4mm;top:1.6mm;width:28mm;height:13mm;object-fit:contain}
    .page-no{grid-column:1;text-align:left;direction:rtl;font-size:14px;font-weight:850;color:#111;white-space:nowrap;padding-top:1mm}.brand-center{grid-column:2;text-align:center;direction:rtl;padding-top:1mm}.brand-center h1{font-size:18px;margin:0 0 2mm;font-weight:950}.brand-center h2{font-size:24px;margin:0 0 2.5mm;font-weight:950;letter-spacing:-.02em}.brand-center p{font-size:14px;margin:0;line-height:1.75;font-weight:750}.brand-logo{grid-column:3;text-align:center;direction:ltr}.brand-logo img{width:32mm;height:21mm;object-fit:contain;display:block;margin:0 auto .5mm}.brand-logo span{display:block;font-size:${fs(14)};margin-top:0;color:#333;letter-spacing:.03em}
    .section-label{display:block;text-align:center;background:#dddddd;border-top:1.25px solid #151515;border-bottom:1.25px solid #151515;padding:${isInvoice ? '1mm 4mm' : '1.8mm 4mm'};font-size:${isInvoice ? fs(12.2) : fs(16)};font-weight:950;line-height:1.1;color:#111;margin:0}.box-row{border-bottom:1.45px solid #151515;padding:${isInvoice ? '1.5mm 4mm' : '3mm 4mm'};min-height:${isInvoice ? 'auto' : '22mm'}}.compact-box{border-bottom:1.45px solid #151515;padding:${isInvoice ? '1.15mm 4mm' : '2mm 4mm'}}.box-grid{display:grid;grid-template-columns:1fr 1fr 1fr;gap:1.4mm 5mm}.box-grid.two{grid-template-columns:1fr 1fr}.box-grid.four{grid-template-columns:repeat(4,1fr)}.info-grid{display:grid;grid-template-columns:${isLandscape ? '1.15fr 1fr 1fr 1fr' : '1fr 1fr'};gap:${isInvoice ? '.25mm 3mm' : '.7mm 4mm'};align-items:center}.field{font-size:${isInvoice ? fs(11.3) : fs(15)};line-height:${isInvoice ? '1.28' : '2'};min-height:${isInvoice ? '3.7mm' : '6mm'}}.compact-box .field{line-height:${isInvoice ? '1.22' : '1.55'};min-height:${isInvoice ? '3.4mm' : '5mm'}}.field.full{grid-column:1/-1}.field b{font-weight:950;color:#111}.field span[dir="ltr"],.field[dir="ltr"]{font-family:${ARYAMAN_FONT_FAMILY_CSS};font-weight:850;font-variant-numeric:tabular-nums}.highlight-number span,.highlight-number{font-size:${isInvoice ? fs(12.5) : fs(17)};font-weight:950;color:#111}
    .official-table{width:100%;border-collapse:collapse;margin:0;font-size:${isInvoice ? (isLandscape ? fs(9.2) : fs(8.6)) : (isLandscape ? fs(13.6) : fs(14))};table-layout:fixed}.official-table thead{display:table-header-group}.official-table tfoot{display:table-footer-group}.official-table tr{page-break-inside:avoid}.official-table th,.official-table td{border:1.15px solid #151515;padding:${isInvoice ? (isLandscape ? '.75mm .65mm' : '.62mm .55mm') : (isLandscape ? '1.6mm 1.25mm' : '2.1mm 1.5mm')};text-align:center;vertical-align:middle;line-height:1.65;word-break:break-word}.official-table th{background:#d9d9d9!important;color:#111;font-weight:950}.official-table td.desc{text-align:right}.official-table tbody tr:nth-child(even) td,.official-table tr.alt td{background:#f7f7f7!important}.official-table .money,.money{direction:ltr;text-align:left;font-family:${ARYAMAN_FONT_FAMILY_CSS}!important;font-weight:850;white-space:nowrap;font-variant-numeric:tabular-nums}.rial-word{font-family:${ARYAMAN_FONT_FAMILY_CSS};font-weight:800;margin-right:2px}.official-table.compact th,.official-table.compact td{padding:${isInvoice ? '.7mm .6mm' : '1.6mm 1.25mm'};font-size:${isInvoice ? fs(9) : fs(13.5)}}
    .totals-wrap{direction:ltr;display:grid;grid-template-columns:${isInvoice ? (isLandscape ? '48mm' : '42mm') : (isLandscape ? '58mm' : '50mm')} 1fr;gap:0;border-bottom:1.6px solid #151515;min-height:${isInvoice ? 'auto' : (isLandscape ? '25mm' : '34mm')}}.totals-table{direction:rtl;width:${isInvoice ? (isLandscape ? '48mm' : '42mm') : (isLandscape ? '58mm' : '50mm')};border-collapse:collapse;font-size:${isInvoice ? fs(10) : fs(14)};margin:0}.totals-table td{border:1.15px solid #151515;padding:${isInvoice ? '.85mm 1.2mm' : '2mm'};line-height:${isInvoice ? '1.22' : '1.5'}}.totals-table td:first-child{font-weight:950;background:#eeeeee;color:#111}.totals-table td.money{direction:ltr;text-align:left;font-family:${ARYAMAN_FONT_FAMILY_CSS};font-weight:950;font-size:${isInvoice ? ns(10.5) : ns(16)};font-variant-numeric:tabular-nums}.amount-words{direction:rtl;border:1.15px solid #151515;border-left:0;padding:${isInvoice ? '1.6mm 2.4mm' : '3.5mm 4mm'};font-size:${isInvoice ? fs(10.5) : fs(15)};line-height:${isInvoice ? '1.45' : '2.05'};display:flex;flex-direction:column;justify-content:center}.amount-words b{font-weight:950}.notes-box{border-bottom:1.6px solid #151515;min-height:${isInvoice ? 'auto' : (isLandscape ? '15mm' : '18mm')};padding:${isInvoice ? '1.4mm 4mm' : '3.5mm 4mm'};font-size:${isInvoice ? fs(10.2) : fs(15)};line-height:${isInvoice ? '1.35' : '2'}}.notes-box b{font-weight:950}.statement-title{text-align:center;border-bottom:1.6px solid #151515;padding:4mm;margin:0}.statement-title h1{font-size:19px;margin:0 0 2mm;font-weight:950}.statement-title h2{font-size:14px;margin:0;font-weight:900}.statement-summary{display:grid;grid-template-columns:repeat(4,1fr);gap:0;border-bottom:1.6px solid #151515}.statement-summary div{border-left:1.15px solid #151515;padding:3mm;font-size:14px;min-height:18mm}.statement-summary div:nth-child(even){background:#f7f7f7}.statement-summary span{display:block;color:#4b5563;font-weight:800}.statement-summary strong{display:block;margin-top:1.5mm;font-size:16px;color:#111;font-weight:950}.status-cell{font-weight:950}.continued{text-align:left;font-size:${isInvoice ? fs(9.5) : fs(13)};padding:${isInvoice ? '.8mm 4mm' : '2mm 4mm'};color:#555}.signatures{display:grid;grid-template-columns:repeat(3,1fr);gap:14mm;min-height:${isInvoice ? (isLandscape ? '13mm' : '16mm') : (isLandscape ? '28mm' : '48mm')};align-items:end;padding:${isInvoice ? (isLandscape ? '4mm 12mm 3mm' : '5mm 10mm 3mm') : (isLandscape ? '12mm 14mm 8mm' : '18mm 12mm 9mm')};text-align:center;font-size:${isInvoice ? fs(10.5) : fs(15)};page-break-inside:avoid}.signatures span{display:block;font-weight:850}.footer-line{position:absolute;left:4mm;right:4mm;bottom:1.8mm;border-top:1px solid #777;padding:1.5mm 0 0;font-size:${isInvoice ? fs(8.5) : fs(11)};text-align:center;color:#444;display:${printSettings.showFooter === false ? 'none' : 'block'}}.soft-row{background:#f7f7f7!important}.no-print{display:none}
    .invoice-sheet .invoice-items-table th,.invoice-sheet .invoice-items-table td,.invoice-sheet .totals-table td,.invoice-sheet .field{max-width:100%;overflow:hidden}.invoice-sheet .field span{max-width:100%}.invoice-sheet .invoice-items-table .money,.invoice-sheet .totals-table .money{font-variant-numeric:tabular-nums}
    body{font-size:${fs(14)}}.invoice-top .invoice-meta{font-size:${ns(13.5)}}.invoice-top .invoice-title{font-size:${fs(22)}}.invoice-top .invoice-subtitle{font-size:${fs(12.5)}}.page-no{font-size:${ns(14)}}.brand-center h1{font-size:${fs(18)}}.brand-center h2{font-size:${fs(24)}}.brand-center p{font-size:${fs(14)}}.section-label{font-size:${fs(16)}}.field{font-size:${fs(15)}}.official-table{font-size:${fs(isLandscape ? 13.6 : 14)}}.official-table .money,.money{font-size:${ns(15)}}.official-table.compact th,.official-table.compact td{font-size:${fs(13.5)}}.totals-table{font-size:${fs(14)}}.totals-table td.money{font-size:${ns(16)}}.amount-words,.notes-box{font-size:${fs(15)}}.statement-summary div{font-size:${fs(14)}}.statement-summary strong{font-size:${ns(16)}}.continued{font-size:${fs(13)}}.signatures{font-size:${fs(15)}}.footer-line{font-size:${fs(11)}}
    .statement-table{table-layout:fixed;font-size:clamp(9.5px,${fs(12)},12px)!important}.statement-table col.col-row{width:6%}.statement-table col.col-date{width:12%}.statement-table col.col-description{width:27%}.statement-table col.col-debit,.statement-table col.col-credit,.statement-table col.col-balance{width:15%}.statement-table col.col-status{width:10%}.statement-table th,.statement-table td{padding:1.5mm .65mm;line-height:1.45;overflow:hidden;overflow-wrap:anywhere;word-break:normal;min-width:0}.statement-table td.desc{text-align:right;word-break:break-word}.statement-table td.desc small{font-size:clamp(7.5px,${fs(9)},9px);line-height:1.35}.statement-table .statement-date{white-space:normal;font-size:clamp(8.5px,${fs(10.5)},10.5px)}.statement-table .status-cell{white-space:normal;font-size:clamp(8.5px,${fs(10.5)},10.5px)}.statement-money-cell{direction:rtl!important;text-align:center!important;white-space:normal!important;padding-inline:.5mm!important;overflow:hidden!important}.statement-money{width:100%;max-width:100%;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.25mm;overflow:hidden;line-height:1.12}.statement-money-value{display:block;max-width:100%;direction:ltr;unicode-bidi:isolate;white-space:nowrap;font-family:${ARYAMAN_FONT_FAMILY_CSS}!important;font-variant-numeric:tabular-nums;font-weight:900;letter-spacing:-.025em}.statement-money.fit-md .statement-money-value{font-size:clamp(9px,${ns(11.5)},11.5px)}.statement-money.fit-sm .statement-money-value{font-size:clamp(8.4px,${ns(10.4)},10.4px)}.statement-money.fit-xs .statement-money-value{font-size:clamp(7.5px,${ns(9.2)},9.2px);letter-spacing:-.045em}.statement-money.fit-xxs .statement-money-value,.statement-money-value.force-wrap{font-size:7.2px;letter-spacing:-.06em;white-space:normal;overflow-wrap:anywhere;word-break:break-word}.statement-money-unit{display:block;max-width:100%;font-size:clamp(7px,${fs(8.3)},8.3px);font-weight:850;line-height:1;color:#222;white-space:nowrap}.statement-table tfoot td{font-weight:900;background:#eeeeee!important}.statement-table tfoot .statement-money-unit{font-weight:900}.statement-unit-final{margin-top:2.2mm;border:1px solid #111;border-radius:2mm;padding:1.8mm 3mm;text-align:center;font-size:clamp(10px,${fs(12)},12px);font-weight:800;background:#f3f3f3!important;break-inside:avoid}
    @media print{html,body{background:#fff;padding:0;margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}.print-btn{display:none}.official-sheet{border:1.5px solid #151515;max-width:${sheetWidth};width:100%;min-height:${printMinHeight};box-shadow:none;break-inside:avoid;page-break-inside:avoid;page-break-after:avoid}.official-inner{break-inside:avoid;page-break-inside:avoid}.official-top{min-height:${isInvoice ? '12mm' : '31mm'}}.official-table th{background:#d9d9d9!important}.official-table tbody tr:nth-child(even) td,.official-table tr.alt td{background:#f7f7f7!important}.totals-wrap,.notes-box,.signatures{break-inside:avoid;page-break-inside:avoid}body.invoice-print{width:${sheetWidth};height:${sheetHeight};max-height:${sheetHeight};overflow:hidden}.official-sheet.invoice-sheet{width:${sheetWidth};height:${sheetHeight};min-height:${sheetHeight};max-height:${sheetHeight};overflow:hidden}.invoice-sheet .invoice-content{min-height:0;break-inside:avoid;page-break-inside:avoid;page-break-after:avoid}}
  `;
  const standardHeader = `<header class="official-top"><div class="page-no">صفحه ۱ از ۱</div><div class="brand-center"><h1>${escapeHtml(reportLabel || title)}</h1><h2>${FINANCE_LEGAL_NAME_FA}</h2><p>${escapeHtml(subtitle || 'بوشهر، بهمنی، نخلج فارس، پردیس فناوری')}<br>تلفن‌های تماس: 09173742966</p></div><div class="brand-logo"><img src="${ARYAMAN_LOGO_DATA_URI}" alt="Aryaman"><span>aryaman</span></div></header>`;
  const invoiceHeader = `<header class="official-top invoice-top"><img class="logo-mini" src="${ARYAMAN_LOGO_DATA_URI}" alt="Aryaman"><div class="invoice-meta"><div>شماره: ${escapeHtml(meta.number || '—')}</div><div>تاریخ: ${escapeHtml(meta.date || '—')}</div></div><h1 class="invoice-title">${escapeHtml(reportLabel || title)}</h1>${subtitle ? `<div class="invoice-subtitle">${escapeHtml(subtitle)}</div>` : ''}</header>`;
  const autoFitScript = `<script>(function(){
    var calculateSinglePageScale=${calculateSinglePageScale.toString()};
    var resizeTimer=null;
    function fitMoneyValues(valueSelector,boxSelector,minSize,step){
      document.querySelectorAll(valueSelector).forEach(function(value){
        var box=value.closest(boxSelector);
        if(!box)return;
        value.style.fontSize='';
        value.classList.remove('force-wrap');
        var available=Math.max(18,box.clientWidth-2);
        var size=parseFloat(getComputedStyle(value).fontSize)||11;
        while(value.scrollWidth>available&&size>minSize){
          size=Math.max(minSize,size-step);
          value.style.fontSize=size+'px';
        }
        if(value.scrollWidth>available)value.classList.add('force-wrap');
      });
    }
    function fitStatementMoneyCells(){fitMoneyValues('.statement-money-value','.statement-money',6.4,.4)}
    function fitDirectCell(element,minSize,step,keepSingleLine){
      if(!element||element.clientWidth<=0)return;
      element.style.fontSize='';
      element.style.letterSpacing='';
      element.style.overflowWrap='';
      element.style.wordBreak='';
      element.style.whiteSpace=keepSingleLine?'nowrap':'';
      var size=parseFloat(getComputedStyle(element).fontSize)||14;
      var available=Math.max(8,element.clientWidth);
      while(element.scrollWidth>available+1&&size>minSize){
        size=Math.max(minSize,size-step);
        element.style.fontSize=size+'px';
        if(size<8)element.style.letterSpacing='-.025em';
      }
      if(element.scrollWidth>available+1){
        element.style.whiteSpace='normal';
        element.style.overflowWrap='anywhere';
        element.style.wordBreak='break-word';
      }
      element.setAttribute('data-fit-font-size',(parseFloat(getComputedStyle(element).fontSize)||size).toFixed(2));
    }
    function fitInvoiceCells(){
      var sheet=document.querySelector('.invoice-sheet');
      if(!sheet)return;
      sheet.querySelectorAll('.invoice-items-table th').forEach(function(cell){fitDirectCell(cell,6.8,.35,false)});
      sheet.querySelectorAll('.invoice-items-table td:not(.money)').forEach(function(cell){fitDirectCell(cell,6.8,.35,false)});
      sheet.querySelectorAll('.invoice-items-table td.money').forEach(function(cell){fitDirectCell(cell,5.8,.3,true)});
      sheet.querySelectorAll('.totals-table td.money').forEach(function(cell){fitDirectCell(cell,6.2,.3,true)});
      sheet.querySelectorAll('.field').forEach(function(cell){fitDirectCell(cell,7,.35,false)});
      sheet.querySelectorAll('.amount-words,.notes-box').forEach(function(cell){fitDirectCell(cell,7,.35,false)});
      sheet.setAttribute('data-cell-autofit','true');
    }
    function fitInvoiceToSinglePage(){
      var sheet=document.querySelector('.invoice-sheet');
      var content=sheet&&sheet.querySelector('.invoice-content');
      if(!sheet||!content)return 1;
      content.style.transform='none';
      var footer=sheet.querySelector('.footer-line');
      var footerVisible=footer&&getComputedStyle(footer).display!=='none';
      var footerReserve=footerVisible?footer.offsetHeight+8:4;
      var availableWidth=Math.max(1,sheet.clientWidth-4);
      var availableHeight=Math.max(1,sheet.clientHeight-footerReserve-4);
      var naturalWidth=Math.max(content.offsetWidth,content.scrollWidth);
      var naturalHeight=Math.max(content.offsetHeight,content.scrollHeight);
      var scale=calculateSinglePageScale(availableWidth,availableHeight,naturalWidth,naturalHeight);
      if(scale<.999)scale=Math.max(.01,scale*.992);else scale=1;
      content.style.transform='scale('+scale.toFixed(5)+')';
      sheet.setAttribute('data-fit-scale',scale.toFixed(5));
      sheet.setAttribute('data-single-page','true');
      return scale;
    }
    function fitAll(){fitStatementMoneyCells();fitInvoiceCells();fitInvoiceToSinglePage()}
    window.__fitInvoiceCells=fitInvoiceCells;
    window.__fitInvoiceToSinglePage=fitInvoiceToSinglePage;
    window.__printFinanceDocument=function(){
      var ready=document.fonts&&document.fonts.ready?document.fonts.ready:Promise.resolve();
      ready.then(function(){fitAll();requestAnimationFrame(function(){fitAll();window.print()})});
    };
    window.addEventListener('beforeprint',fitAll);
    window.addEventListener('resize',function(){clearTimeout(resizeTimer);resizeTimer=setTimeout(fitAll,60)});
    window.addEventListener('load',fitAll);
    document.querySelectorAll('img').forEach(function(img){if(!img.complete)img.addEventListener('load',fitAll,{once:true})});
    if(document.fonts&&document.fonts.ready)document.fonts.ready.then(function(){requestAnimationFrame(fitAll)});
    requestAnimationFrame(function(){requestAnimationFrame(fitAll)});
  })();<\/script>`;
  const bodyClass = isInvoice ? 'invoice-print' : 'report-print';
  const sheetClass = isInvoice ? 'official-sheet invoice-sheet' : 'official-sheet';
  const innerClass = isInvoice ? 'official-inner invoice-content' : 'official-inner';
  const html = `<!doctype html><html dir="rtl" lang="fa"><head><meta charset="utf-8"><title>${safeTitle}</title><style>${css}</style></head><body class="${bodyClass}"><button class="print-btn" onclick="window.__printFinanceDocument()">چاپ / ذخیره PDF</button><main class="${sheetClass}" data-print-layout="${isInvoice ? 'single-page-invoice' : 'report'}"><section class="${innerClass}">${isInvoice ? invoiceHeader : standardHeader}${body}</section><div class="footer-line">این برگه توسط سامانه اتوماسیون آریامن تولید شده است.</div></main>${autoFitScript}</body></html>`;
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const win = window.open(url, '_blank');
  if (!win) {
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeTitle.replace(/[\\/:*?"<>|\s]+/g, '_')}.html`;
    a.click();
  }
}

export function downloadCsv(filename, rows) {
  const csv = `\ufeff${rows
    .map((row) => row.map((cell) => `"${String(cell ?? '').replaceAll('"', '""')}"`).join(','))
    .join('\n')}`;
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadExcelHtml(filename, headers, rows, title = 'گزارش') {
  const html = brandedExcelTableHtml(title, headers, rows);
  const blob = new Blob([`\ufeff${html}`], { type: 'application/vnd.ms-excel;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function openPrintableDocument(title, html) {
  const printHtml = brandedReportShell(title, html);
  const blob = new Blob([printHtml], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const win = window.open(url, '_blank');
  if (!win) {
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.replace(/[\\/:*?"<>|\s]+/g, '_')}.html`;
    a.click();
  }
}

export async function settleFinanceCheck({ checkId, bankAccountId, status = 'cleared', note, clearedDate }) {
  const res = await supabase.rpc('fn_finance_settle_check', {
    p_check_id: checkId,
    p_bank_account_id: bankAccountId || null,
    p_status: status,
    p_note: note || null,
    p_cleared_date: clearedDate || new Date().toISOString().slice(0, 10),
  });
  assertNoError(res, 'خطا در تسویه/وصول چک');
  return res.data;
}

export async function createFinanceInvestment(payload) {
  const acquisitionMode = payload.acquisition_mode === 'existing_asset' ? 'existing_asset' : 'paid_purchase';
  const account = payload.account || {};
  const res = await supabase.rpc('fn_purchase_finance_investment', {
    p_asset_type: payload.asset_type || 'other',
    p_title_fa: payload.title_fa,
    p_acquisition_date: payload.acquisition_date || new Date().toISOString().slice(0, 10),
    p_quantity: Number(payload.quantity || 1),
    p_unit: payload.unit || 'عدد',
    p_purchase_amount: Number(payload.purchase_amount || 0),
    p_fee_amount: Number(payload.purchase_fee_amount || 0),
    p_current_estimated_value: Number(payload.current_estimated_value ?? payload.purchase_amount ?? 0),
    p_account_kind: acquisitionMode === 'paid_purchase' ? account.account_kind || null : null,
    p_account_id: acquisitionMode === 'paid_purchase' ? account.account_id || null : null,
    p_location: payload.location || null,
    p_notes: payload.notes || null,
    p_idempotency_key: payload.idempotency_key || globalThis.crypto?.randomUUID?.() || `investment-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    p_acquisition_mode: acquisitionMode,
  });
  assertNoError(res, acquisitionMode === 'existing_asset' ? 'خطا در ثبت دارایی از قبل موجود' : 'خطا در ثبت خرید سرمایه‌گذاری');
  return res.data;
}

export async function updateFinanceInvestment(id, payload) {
  const res = await supabase.rpc('fn_update_finance_investment_metadata', {
    p_investment_id: id,
    p_title_fa: payload.title_fa,
    p_current_estimated_value: Number(payload.current_estimated_value || 0),
    p_location: payload.location || null,
    p_notes: payload.notes || null,
  });
  assertNoError(res, 'خطا در ویرایش اطلاعات سرمایه‌گذاری');
  return res.data;
}

export async function sellFinanceInvestmentFull(id, payload) {
  const account = payload.account || {};
  const res = await supabase.rpc('fn_sell_finance_investment_full', {
    p_investment_id: id,
    p_sale_date: payload.sale_date || new Date().toISOString().slice(0, 10),
    p_gross_amount: Number(payload.gross_amount || 0),
    p_fee_amount: Number(payload.fee_amount || 0),
    p_account_kind: account.account_kind || null,
    p_account_id: account.account_id || null,
    p_notes: payload.notes || null,
    p_idempotency_key: payload.idempotency_key || globalThis.crypto?.randomUUID?.() || `investment-sale-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  });
  assertNoError(res, 'خطا در ثبت فروش کامل سرمایه‌گذاری');
  return res.data;
}

export async function archiveFinanceInvestment(id) {
  const res = await supabase.rpc('fn_archive_finance_investment', { p_investment_id: id });
  assertNoError(res, 'خطا در آرشیو سرمایه‌گذاری');
  return res.data;
}

// ---------- دارایی‌های ثابت (ماشین‌آلات / وسایل نقلیه / اثاثه) ----------
export async function createFixedAsset(payload) {
  const acquisitionMode = payload.acquisition_mode === 'existing_asset' ? 'existing_asset' : 'paid_purchase';
  const account = payload.account || {};
  const res = await supabase.rpc('fn_create_fixed_asset', {
    p_title_fa: payload.title_fa,
    p_category: payload.category || 'machinery',
    p_acquisition_mode: acquisitionMode,
    p_acquisition_date: payload.acquisition_date || new Date().toISOString().slice(0, 10),
    p_in_service_date: payload.in_service_date || payload.acquisition_date || new Date().toISOString().slice(0, 10),
    p_cost_rial: Number(payload.cost_rial || 0),
    p_useful_life_months: Number(payload.useful_life_months || 0),
    p_accumulated_opening_rial: acquisitionMode === 'existing_asset' ? Number(payload.accumulated_opening_rial || 0) : 0,
    p_salvage_rial: Number(payload.salvage_rial || 0),
    p_account_kind: acquisitionMode === 'paid_purchase' ? account.account_kind || null : null,
    p_account_id: acquisitionMode === 'paid_purchase' ? account.account_id || null : null,
    p_location: payload.location || null,
    p_notes: payload.notes || null,
    p_idempotency_key: payload.idempotency_key || globalThis.crypto?.randomUUID?.() || `fixed-asset-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  });
  assertNoError(res, acquisitionMode === 'existing_asset' ? 'خطا در ثبت دارایی از قبل موجود' : 'خطا در ثبت خرید دارایی ثابت');
  return res.data;
}

export async function addFixedAssetCapex(assetId, payload) {
  const account = payload.account || {};
  const res = await supabase.rpc('fn_add_fixed_asset_capex', {
    p_asset_id: assetId,
    p_amount_rial: Number(payload.amount_rial || 0),
    p_spent_date: payload.spent_date || new Date().toISOString().slice(0, 10),
    p_account_kind: account.account_kind || null,
    p_account_id: account.account_id || null,
    p_notes: payload.notes || null,
  });
  assertNoError(res, 'خطا در ثبت اصلاح کلی دارایی');
  return res.data;
}

export async function runFixedAssetDepreciation(period) {
  const res = await supabase.rpc('fn_run_asset_depreciation', {
    p_period: period || new Date().toISOString().slice(0, 10),
  });
  assertNoError(res, 'خطا در اجرای استهلاک دوره');
  return res.data;
}

export async function sellFixedAsset(assetId, payload) {
  const account = payload.account || {};
  const res = await supabase.rpc('fn_sell_fixed_asset', {
    p_asset_id: assetId,
    p_sale_date: payload.sale_date || new Date().toISOString().slice(0, 10),
    p_sale_amount_rial: Number(payload.sale_amount_rial || 0),
    p_account_kind: account.account_kind || null,
    p_account_id: account.account_id || null,
    p_notes: payload.notes || null,
  });
  assertNoError(res, 'خطا در ثبت فروش دارایی ثابت');
  return res.data;
}

async function currentFinanceUserId() {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data?.user?.id) throw new Error('نشست کاربر معتبر نیست.');
  return data.user.id;
}


async function updateFinancePartyOfficialFields(partyId, payload = {}) {
  if (!partyId) return;
  const patch = {
    national_id: payload.national_id || null,
    economic_code: payload.economic_code || null,
    registration_number: payload.registration_number || null,
    postal_code: payload.postal_code || null,
  };
  const hasPatch = Object.values(patch).some((value) => value !== null && value !== '');
  if (!hasPatch) return;
  const res = await supabase.from('finance_parties').update(patch).eq('id', partyId);
  if (res.error && !isMissingColumn(res.error)) throw new Error(res.error.message || 'خطا در ثبت اطلاعات رسمی شخص');
}


export async function createFinanceParty(payload) {
  const rpcRes = await supabase.rpc('fn_finance_create_party_and_customer', {
    p_display_name: payload.display_name,
    p_party_type: payload.party_type || 'customer',
    p_phone: payload.phone || null,
    p_email: null,
    p_address: payload.address || null,
    p_opening_balance: Number(payload.opening_balance || 0),
    p_notes: payload.notes || null,
  });
  if (!rpcRes.error) {
    await updateFinancePartyOfficialFields(rpcRes.data, payload);
    return rpcRes.data;
  }

  const userId = await currentFinanceUserId();
  const insertPayload = {
    party_type: payload.party_type || 'customer',
    display_name: payload.display_name,
    phone: payload.phone || null,
    email: null,
    address: payload.address || null,
    national_id: payload.national_id || null,
    economic_code: payload.economic_code || null,
    registration_number: payload.registration_number || null,
    postal_code: payload.postal_code || null,
    opening_balance: Number(payload.opening_balance || 0),
    notes: payload.notes || null,
    created_by: userId,
  };
  let res = await supabase.from('finance_parties').insert(insertPayload).select('id').single();
  if (res.error && isMissingColumn(res.error)) {
    const { registration_number, postal_code, ...fallbackPayload } = insertPayload;
    res = await supabase.from('finance_parties').insert(fallbackPayload).select('id').single();
  }
  assertNoError(res, 'خطا در ثبت شخص مالی');
  return res.data;
}


export async function updateFinanceParty(partyId, payload) {
  const patch = {
    party_type: payload.party_type || 'customer',
    display_name: payload.display_name,
    phone: payload.phone || null,
    email: null,
    address: payload.address || null,
    national_id: payload.national_id || null,
    economic_code: payload.economic_code || null,
    registration_number: payload.registration_number || null,
    postal_code: payload.postal_code || null,
    opening_balance: Number(payload.opening_balance || 0),
    notes: payload.notes || null,
    is_active: payload.is_active !== false,
  };
  let res = await supabase.from('finance_parties').update(patch).eq('id', partyId).select('id').single();
  if (res.error && isMissingColumn(res.error)) {
    const { registration_number, postal_code, ...fallbackPatch } = patch;
    res = await supabase.from('finance_parties').update(fallbackPatch).eq('id', partyId).select('id').single();
  }
  assertNoError(res, 'خطا در ویرایش شخص مالی');
  return res.data;
}

export async function archiveFinanceParty(partyId, reason = '') {
  const res = await supabase.from('finance_parties').update({
    is_active: false,
    notes: reason ? `حذف/غیرفعال‌سازی شخص: ${reason}` : 'حذف/غیرفعال‌سازی شخص',
  }).eq('id', partyId).select('id').single();
  assertNoError(res, 'خطا در حذف/غیرفعال‌سازی شخص مالی');
  return res.data;
}


export async function createFinancePartiesBulk(rows = []) {
  const cleanRows = (rows || []).filter((row) => String(row.display_name || '').trim());
  const results = [];
  for (let i = 0; i < cleanRows.length; i += 1) {
    try {
      const data = await createFinanceParty(cleanRows[i]);
      results.push(data);
    } catch (error) {
      throw new Error(`خطا در ثبت ردیف ${i + 1}: ${error.message || 'خطای نامشخص'}`);
    }
  }
  return { count: results.length, rows: results };
}


function addMonthsIso(date, months) {
  const d = new Date(date || new Date());
  d.setMonth(d.getMonth() + Number(months || 0));
  return d.toISOString().slice(0, 10);
}

export async function createFinanceLoan({ loan, installments = [] }) {
  const userId = await currentFinanceUserId();
  const principal = Number(loan.principal_amount || 0);
  const total = Number(loan.total_payable_amount || principal);
  const count = Number(loan.installment_count || installments.length || 1);
  const monthly = count > 0 ? Math.round(total / count) : total;
  const loanRes = await supabase.from('finance_loans').insert({
    title_fa: loan.title_fa,
    lender_name: loan.lender_name,
    lender_type: loan.lender_type || 'bank',
    bank_name: loan.bank_name || null,
    principal_amount: principal,
    total_payable_amount: total,
    installment_count: count,
    installment_interval_months: Number(loan.installment_interval_months || 1),
    interest_rate: Number(loan.interest_rate || 0),
    received_date: loan.received_date || new Date().toISOString().slice(0, 10),
    first_due_date: loan.first_due_date || new Date().toISOString().slice(0, 10),
    status: loan.status || 'active',
    notes: loan.notes || null,
    created_by: userId,
  }).select('id, loan_number').single();
  assertNoError(loanRes, 'خطا در ثبت وام');

  const loanId = loanRes.data.id;
  const cleanInstallments = (installments.length ? installments : Array.from({ length: count }).map((_, i) => ({
    installment_no: i + 1,
    due_date: addMonthsIso(loan.first_due_date || new Date(), i * Number(loan.installment_interval_months || 1)),
    amount_due: i === count - 1 ? total - monthly * (count - 1) : monthly,
  }))).map((item, index) => ({
    loan_id: loanId,
    installment_no: Number(item.installment_no || index + 1),
    due_date: item.due_date,
    principal_amount: Number(item.principal_amount || item.amount_due || 0),
    interest_amount: Number(item.interest_amount || 0),
    fee_amount: Number(item.fee_amount || 0),
    amount_due: Number(item.amount_due || 0),
    status: item.status || 'pending',
    notes: item.notes || null,
  }));

  if (cleanInstallments.length > 0) {
    const insRes = await supabase.from('finance_loan_installments').insert(cleanInstallments);
    assertNoError(insRes, 'خطا در ثبت اقساط وام');
  }
  return loanRes.data;
}


// واریز وجه وام: ثبت وام + اقساط + دریافت وجه + سند (Dr بانک/صندوق / Cr 2010) در یک تراکنش.
// p_disburse=false همان رفتار قدیمی «فقط برنامهٔ اقساط» است — سازگار با جریان قبلی.
export async function createFinanceLoanWithDisbursement({ loan, disbursement, installments = null }) {
  const payload = {
    title_fa: loan.title_fa,
    lender_name: loan.lender_name,
    lender_type: loan.lender_type || 'bank',
    bank_name: loan.bank_name || '',
    principal_amount: Number(loan.principal_amount || 0),
    total_payable_amount: Number(loan.total_payable_amount || loan.principal_amount || 0),
    installment_count: Number(loan.installment_count || 1),
    installment_interval_months: Number(loan.installment_interval_months || 1),
    interest_rate: Number(loan.interest_rate || 0),
    received_date: loan.received_date || new Date().toISOString().slice(0, 10),
    first_due_date: loan.first_due_date || new Date().toISOString().slice(0, 10),
    notes: loan.notes || '',
  };
  const account = disbursement?.account || {};
  const res = await supabase.rpc('fn_create_loan_with_disbursement', {
    p_loan: payload,
    p_installments: installments,
    p_disburse: true,
    p_disbursement_amount: Number(disbursement?.amount || payload.principal_amount || 0),
    p_disbursement_date: disbursement?.date || payload.received_date,
    p_account_kind: account.account_kind || null,
    p_account_id: account.account_id || null,
    p_idempotency_key: loan.idempotency_key || globalThis.crypto?.randomUUID?.() || `loan-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  });
  assertNoError(res, 'خطا در ثبت وام و واریز وجه آن');
  return res.data;
}

// واریز بعدی برای وام‌های قدیمی/بدون واریز (backfill): فقط با اقدام صریح کاربر.
export async function addLoanDisbursement(loanId, payload) {
  const account = payload.account || {};
  const res = await supabase.rpc('fn_add_loan_disbursement', {
    p_loan_id: loanId,
    p_amount_rial: Number(payload.amount_rial || 0),
    p_disbursement_date: payload.date || new Date().toISOString().slice(0, 10),
    p_account_kind: account.account_kind || null,
    p_account_id: account.account_id || null,
    p_notes: payload.notes || null,
    p_idempotency_key: payload.idempotency_key || globalThis.crypto?.randomUUID?.() || `loan-disb-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  });
  assertNoError(res, 'خطا در ثبت واریز وام');
  return res.data;
}

export async function updateFinanceLoan(loanId, { loan, regenerateInstallments = true }) {
  const rpcRes = await supabase.rpc('fn_finance_update_loan', {
    p_loan_id: loanId,
    p_loan: loan || {},
    p_regenerate_installments: regenerateInstallments,
  });
  if (!rpcRes.error) return rpcRes.data;
  if (!isMissingRpc(rpcRes.error)) throw new Error(rpcRes.error.message || 'خطا در ویرایش وام');

  // Fallback until SQL 053 is applied: edit loan header only. Installment rebuild
  // is handled by the RPC after migration is installed.
  const res = await supabase.from('finance_loans').update({
    title_fa: loan.title_fa,
    lender_name: loan.lender_name,
    lender_type: loan.lender_type || 'bank',
    bank_name: loan.bank_name || null,
    principal_amount: Number(loan.principal_amount || 0),
    total_payable_amount: Number(loan.total_payable_amount || loan.principal_amount || 0),
    installment_count: Number(loan.installment_count || 1),
    installment_interval_months: Number(loan.installment_interval_months || 1),
    interest_rate: Number(loan.interest_rate || 0),
    received_date: loan.received_date || new Date().toISOString().slice(0, 10),
    first_due_date: loan.first_due_date || new Date().toISOString().slice(0, 10),
    status: loan.status || 'active',
    notes: loan.notes || null,
  }).eq('id', loanId).select('id').single();
  assertNoError(res, 'خطا در ویرایش وام');
  return res.data;
}

export async function archiveFinanceLoan(loanId, reason = '') {
  const rpcRes = await supabase.rpc('fn_finance_archive_loan', {
    p_loan_id: loanId,
    p_reason: reason || null,
  });
  if (!rpcRes.error) return rpcRes.data;
  if (!isMissingRpc(rpcRes.error)) throw new Error(rpcRes.error.message || 'خطا در حذف/بایگانی وام');

  const loanRes = await supabase.from('finance_loans').update({
    status: 'archived',
    notes: reason ? `حذف/بایگانی وام: ${reason}` : 'حذف/بایگانی وام',
  }).eq('id', loanId).select('id').single();
  assertNoError(loanRes, 'خطا در حذف/بایگانی وام');
  await supabase.from('finance_loan_installments').update({ status: 'cancelled' }).eq('loan_id', loanId).neq('status', 'paid');
  return loanRes.data;
}


export async function archiveFinanceLoanInstallment(installmentId, reason = '') {
  const res = await supabase.rpc('fn_finance_archive_loan_installment', { p_installment_id: installmentId, p_reason: reason || 'لغو امن قسط' });
  if (!res.error) return res.data;
  if (!isMissingRpc(res.error)) throw new Error(res.error.message || 'خطا در لغو امن قسط وام');

  // Safe fallback for databases where the archive RPC was never created:
  // cancel the unpaid installment without physical delete, keep the reason in
  // notes as audit, then refresh overdue statuses.
  const cancelRes = await supabase
    .from('finance_loan_installments')
    .update({ status: 'cancelled', notes: reason ? `لغو امن قسط: ${reason}` : 'لغو امن قسط' })
    .eq('id', installmentId)
    .neq('status', 'paid')
    .select('id, loan_id')
    .single();
  assertNoError(cancelRes, 'خطا در لغو امن قسط وام');
  const refreshRes = await supabase.rpc('fn_finance_refresh_loan_installment_statuses');
  if (refreshRes.error && !isMissingRpc(refreshRes.error)) throw new Error(refreshRes.error.message || 'خطا در به‌روزرسانی وضعیت اقساط');
  return cancelRes.data;
}

export async function updateFinanceLoanInstallment(installmentId, payload = {}) {
  const res = await supabase.rpc('fn_finance_update_loan_installment', { p_installment_id: installmentId, p_amount_due: Number(payload.amount_due || 0), p_due_date: payload.due_date, p_notes: payload.notes || null });
  assertNoError(res, 'خطا در ویرایش قسط وام');
  return res.data;
}

// ابطال امن سند پرداخت از خودِ قسط؛ همان سند مشترک صندوق/وام باطل می‌شود.
// حذف امن پرداخت قسط؛ هم برای پرداختِ متصل به سند مشترک و هم برای پرداختِ بدون سند.
export async function voidFinanceLoanInstallmentPayment(installmentId, reason = '') {
  const row = await supabase.from('v_finance_loan_installments').select('payment_id').eq('id', installmentId).single();
  assertNoError(row, 'سند پرداخت مرتبط با قسط پیدا نشد');
  if (row.data?.payment_id) {
    return voidFinancePayment(row.data.payment_id, reason || 'ابطال سند پرداخت از جزئیات قسط');
  }
  const res = await supabase.rpc('fn_finance_void_loan_installment_allocation', { p_installment_id: installmentId, p_reason: reason || 'حذف پرداخت بدون سند از جزئیات قسط' });
  if (!res.error) return res.data;
  if (!isMissingRpc(res.error)) throw new Error(res.error.message || 'خطا در حذف پرداخت قسط');
  // Fallback for databases without migration 153: reverse the allocation directly.
  const current = await supabase.from('finance_loan_installments').select('due_date').eq('id', installmentId).single();
  assertNoError(current, 'قسط یافت نشد');
  const overdue = String(current.data?.due_date || '') < new Date().toISOString().slice(0, 10);
  const update = await supabase.from('finance_loan_installments').update({
    paid_amount: 0, paid_at: null, status: overdue ? 'overdue' : 'pending', notes: `حذف پرداخت بدون سند: ${reason || 'ابطال توسط کاربر'}`,
  }).eq('id', installmentId).is('payment_id', null).select('id, loan_id').single();
  assertNoError(update, 'خطا در حذف پرداخت بدون سند قسط');
  return update.data;
}

export async function markFinanceLoanInstallmentPaid({ loanId, installmentId, paymentId, paidAmount, paidAt, notes }) {
  const res = await supabase.rpc('fn_finance_apply_loan_payment', {
    p_loan_id: loanId,
    p_start_installment_id: installmentId,
    p_payment_id: paymentId || null,
    p_paid_amount: Number(paidAmount || 0),
    p_paid_at: paidAt || new Date().toISOString().slice(0, 10),
    p_notes: notes || null,
  });
  assertNoError(res, 'خطا در ثبت پرداخت قسط وام');
  return res.data;
}

// ثبت پرداخت قسط وام به‌صورت متصل به سیستم دریافت/پرداخت:
// سند پرداخت بانک/صندوق ساخته می‌شود، سند حسابداری آن posted می‌شود و تخصیص اقساط
// از قسط انتخاب‌شده شروع می‌شود. همین اتصال باعث می‌شود پرداخت در «صندوق و گردش
// حساب» با روش «پرداخت وام» ظاهر شود و از همان‌جا هم قابل حذف امن باشد.
export async function registerFinanceLoanPayment({ loanId, installmentId, paidAmount, paidAt, bankAccountId, cashboxId, notes }) {
  const amount = Number(paidAmount || 0);
  if (!(amount > 0)) throw new Error('مبلغ پرداخت وام باید بزرگ‌تر از صفر باشد');
  if (!bankAccountId && !cashboxId) throw new Error('حساب بانکی یا صندوق پرداخت را انتخاب کنید');
  return createFinancePayment({
    payment: {
      direction: 'payment',
      method: 'loan_payment',
      loan_id: loanId,
      loan_start_installment_id: installmentId || null,
      bank_account_id: bankAccountId || null,
      cashbox_id: cashboxId || null,
      payment_date: paidAt || new Date().toISOString().slice(0, 10),
      amount,
      description: notes || 'پرداخت قسط وام از بخش وام‌ها',
      source_module: 'accounting',
    },
    post: true,
  });
}

// واکشی سند حسابداری یک پرداخت به‌همراه جریانات (خطوط بدهکار/بستانکار) آن.
export async function fetchFinancePaymentJournal(paymentId) {
  const entryRes = await supabase
    .from('finance_journal_entries')
    .select('id, entry_number, entry_date, description, status, created_at')
    .eq('related_payment_id', paymentId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  assertNoError(entryRes, 'خطا در دریافت سند حسابداری پرداخت');
  const entry = entryRes.data;
  if (!entry) return { entry: null, lines: [] };
  const lines = await fetchJournalLinesWithFallback(entry.id);
  return { entry, lines };
}

// جریانات خط سند: بعد از Migration 154 با line_no مرتب می‌شود؛ اگر ستون هنوز
// اضافه نشده باشد (42703)، بدون خطا با ترتیب درج جبران می‌کنیم تا واچر همیشه باز شود.
async function fetchJournalLinesWithFallback(entryId) {
  const withNo = await supabase
    .from('finance_journal_lines')
    .select('id, line_no, debit_amount, credit_amount, description, party_id, account_id, finance_accounts(id, code, name_fa, name_en, account_type)')
    .eq('entry_id', entryId)
    .order('line_no', { ascending: true });
  if (!withNo.error) return withNo.data || [];
  const missingColumn = withNo.error.code === '42703' || /line_no/.test(withNo.error.message || '');
  if (!missingColumn) { assertNoError(withNo, 'خطا در دریافت جریانات سند حسابداری'); }
  const fallback = await supabase
    .from('finance_journal_lines')
    .select('id, debit_amount, credit_amount, description, party_id, account_id, finance_accounts(id, code, name_fa, name_en, account_type)')
    .eq('entry_id', entryId)
    .order('created_at', { ascending: true });
  assertNoError(fallback, 'خطا در دریافت جریانات سند حسابداری');
  return (fallback.data || []).map((row, index) => ({ ...row, line_no: index + 1 }));
}


// خلاصه سفارش مرتبط در باندل اسناد: بعد از Migration 154 (بخش ۳) ستون‌های تماس
// برگشته‌اند؛ اگر ویو هنوز قدیمی باشد (42703)، بدون خطا با ستون‌های حداقلی جبران می‌شود.
export async function fetchOrderTrackingSummary(orderId) {
  const full = await supabase
    .from('v_order_tracking')
    .select('id, order_code, customer_name, contact_phone, customer_city, title_fa')
    .eq('id', orderId)
    .maybeSingle();
  if (!full.error) return full.data;
  const missing = full.error.code === '42703' && /contact_phone|customer_city/.test(full.error.message || '');
  if (!missing) { assertNoError(full, 'خطا در دریافت سفارش مرتبط سند'); }
  const lite = await supabase
    .from('v_order_tracking')
    .select('id, order_code, customer_name, title_fa')
    .eq('id', orderId)
    .maybeSingle();
  assertNoError(lite, 'خطا در دریافت سفارش مرتبط سند');
  return lite.data;
}

export async function fetchFinanceEntryHead(entryId) {
  const res = await supabase
    .from('finance_journal_entries')
    .select('id, entry_number, entry_date, description, status')
    .eq('id', entryId)
    .maybeSingle();
  assertNoError(res, 'خطا در دریافت سند حسابداری');
  return res.data;
}

export async function fetchFinanceEntryLines(entryId) {
  return fetchJournalLinesWithFallback(entryId);
}

export async function createFinanceOrderCost(payload) {
  const userId = await currentFinanceUserId();
  const res = await supabase.from('finance_order_costs').insert({
    related_order_id: payload.related_order_id || null,
    related_rnd_project_id: payload.related_rnd_project_id || null,
    related_production_order_id: payload.related_production_order_id || null,
    cost_type: payload.cost_type || 'other',
    amount: Number(payload.amount || 0),
    document_id: payload.document_id || null,
    source_module: payload.source_module || 'accounting',
    notes: payload.notes || null,
    created_by: userId,
  }).select('id').single();
  assertNoError(res, 'خطا در ثبت هزینه سفارش');
  return res.data;
}

// -----------------------------------------------------------------------------
// Payroll / حقوق و دستمزد
// -----------------------------------------------------------------------------
function payrollTotalsFromLines(baseSalary = 0, lines = [], paidAmount = 0) {
  const benefits = (lines || []).filter((l) => l.line_type === 'earning').reduce((s, l) => s + Number(l.amount || 0), 0);
  const carried = (lines || []).filter((l) => l.line_type === 'carry').reduce((s, l) => s + Number(l.amount || 0), 0);
  const deductions = (lines || []).filter((l) => l.line_type === 'deduction').reduce((s, l) => s + Number(l.amount || 0), 0);
  const gross = Number(baseSalary || 0) + benefits + carried;
  const net = gross - deductions;
  const paid = Number(paidAmount || 0);
  return { benefits, carried, deductions, gross, net, paid, remaining: net - paid };
}

export async function createFinancePayrollEmployee(payload) {
  const userId = await currentFinanceUserId();
  const res = await supabase.from('finance_payroll_employees').insert({
    employee_code: payload.employee_code || null,
    display_name: payload.display_name,
    role_title: payload.role_title || null,
    department: payload.department || null,
    national_id: payload.national_id || null,
    phone: payload.phone || null,
    bank_account_number: payload.bank_account_number || null,
    bank_iban: payload.bank_iban || null,
    base_salary: Number(payload.base_salary || 0),
    notes: payload.notes || null,
    is_active: payload.is_active !== false,
    created_by: userId,
  }).select('id').single();
  assertNoError(res, 'خطا در ثبت کارمند حقوق و دستمزد');
  return res.data;
}

export async function updateFinancePayrollEmployee(id, payload) {
  const res = await supabase.from('finance_payroll_employees').update({
    employee_code: payload.employee_code || null,
    display_name: payload.display_name,
    role_title: payload.role_title || null,
    department: payload.department || null,
    national_id: payload.national_id || null,
    phone: payload.phone || null,
    bank_account_number: payload.bank_account_number || null,
    bank_iban: payload.bank_iban || null,
    base_salary: Number(payload.base_salary || 0),
    notes: payload.notes || null,
    is_active: payload.is_active !== false,
  }).eq('id', id).select('id').single();
  assertNoError(res, 'خطا در ویرایش کارمند حقوق و دستمزد');
  return res.data;
}

export async function archiveFinancePayrollEmployee(id, reason = '') {
  const res = await supabase.from('finance_payroll_employees').update({
    is_active: false,
    notes: reason ? `حذف/غیرفعال‌سازی کارمند: ${reason}` : 'حذف/غیرفعال‌سازی کارمند',
  }).eq('id', id).select('id').single();
  assertNoError(res, 'خطا در حذف/غیرفعال‌سازی کارمند');
  return res.data;
}

export async function saveFinancePayrollSlip({ slip, lines = [] }) {
  const userId = await currentFinanceUserId();
  const cleanLines = (lines || [])
    .filter((line) => line.title_fa || Number(line.amount || 0) !== 0)
    .map((line, index) => ({
      line_no: index + 1,
      line_type: line.line_type || 'earning',
      title_fa: line.title_fa || 'ردیف حقوق',
      amount: Number(line.amount || 0),
      notes: line.notes || null,
    }));
  const totals = payrollTotalsFromLines(slip.base_salary, cleanLines, slip.paid_amount);
  const payload = {
    employee_id: slip.employee_id,
    payroll_month: slip.payroll_month,
    issue_date: slip.issue_date || new Date().toISOString().slice(0, 10),
    base_salary: Number(slip.base_salary || 0),
    carried_balance: totals.carried,
    benefits_total: totals.benefits,
    deductions_total: totals.deductions,
    gross_amount: totals.gross,
    net_payable: totals.net,
    paid_amount: totals.paid,
    remaining_balance: totals.remaining,
    status: slip.status || (totals.remaining <= 0 ? 'paid' : 'approved'),
    notes: slip.notes || null,
    created_by: userId,
  };

  let slipId = slip.id;
  if (slipId) {
    const updateRes = await supabase.from('finance_payroll_slips').update(payload).eq('id', slipId).select('id').single();
    assertNoError(updateRes, 'خطا در ویرایش فیش حقوقی');
    const delRes = await supabase.from('finance_payroll_lines').delete().eq('slip_id', slipId);
    assertNoError(delRes, 'خطا در پاکسازی ردیف‌های قبلی فیش');
  } else {
    const insertRes = await supabase.from('finance_payroll_slips').insert(payload).select('id').single();
    assertNoError(insertRes, 'خطا در ثبت فیش حقوقی');
    slipId = insertRes.data.id;
  }

  if (cleanLines.length > 0) {
    const lineRes = await supabase.from('finance_payroll_lines').insert(cleanLines.map((line) => ({ ...line, slip_id: slipId })));
    assertNoError(lineRes, 'خطا در ثبت ردیف‌های فیش حقوقی');
  }
  return { id: slipId };
}

export async function archiveFinancePayrollSlip(id, reason = '') {
  const res = await supabase.from('finance_payroll_slips').update({
    status: 'archived',
    notes: reason ? `حذف/بایگانی فیش حقوقی: ${reason}` : 'حذف/بایگانی فیش حقوقی',
  }).eq('id', id).select('id').single();
  assertNoError(res, 'خطا در حذف/بایگانی فیش حقوقی');
  return res.data;
}

export async function registerFinancePayrollPayment({ slipId, paidAmount, paidAt, bankAccountId, cashboxId, notes }) {
  const res = await supabase.rpc('fn_finance_register_payroll_payment', {
    p_slip_id: slipId,
    p_paid_amount: Number(paidAmount || 0),
    p_paid_at: paidAt || new Date().toISOString().slice(0, 10),
    p_bank_account_id: bankAccountId || null,
    p_cashbox_id: cashboxId || null,
    p_notes: notes || null,
  });
  assertNoError(res, 'خطا در ثبت سند پرداخت حقوق');
  return res.data;
}

export async function updateFinancePayrollPayment({ id, paidAmount, paidAt, bankAccountId, cashboxId, notes }) {
  const res = await supabase.rpc('fn_finance_update_payroll_payment', {
    p_payroll_payment_id: id,
    p_paid_amount: Number(paidAmount || 0),
    p_paid_at: paidAt || new Date().toISOString().slice(0, 10),
    p_bank_account_id: bankAccountId || null,
    p_cashbox_id: cashboxId || null,
    p_notes: notes || null,
  });
  assertNoError(res, 'خطا در ویرایش سند پرداخت حقوق');
  return res.data;
}

export async function voidFinancePayrollPayment(id, reason) {
  const res = await supabase.rpc('fn_finance_void_payroll_payment', {
    p_payroll_payment_id: id,
    p_reason: reason || null,
  });
  assertNoError(res, 'خطا در حذف/ابطال سند پرداخت حقوق');
  return res.data;
}

export async function createFinanceIncomeExpenseCategory(payload) {
  const userId = await currentFinanceUserId();
  const res = await supabase.from('finance_income_expense_categories').insert({
    category_type: payload.category_type || 'expense',
    parent_id: payload.parent_id || null,
    code: payload.code || null,
    name_fa: payload.name_fa,
    name_en: payload.name_en || null,
    notes: payload.notes || null,
    created_by: userId,
    is_active: payload.is_active !== false,
  }).select('id').single();
  assertNoError(res, 'خطا در ثبت دسته هزینه/درآمد');
  return res.data;
}

export async function updateFinanceIncomeExpenseCategory(id, payload) {
  const res = await supabase.from('finance_income_expense_categories').update({
    category_type: payload.category_type || 'expense',
    parent_id: payload.parent_id || null,
    code: payload.code || null,
    name_fa: payload.name_fa,
    name_en: payload.name_en || null,
    notes: payload.notes || null,
    is_active: payload.is_active !== false,
  }).eq('id', id).select('id').single();
  assertNoError(res, 'خطا در ویرایش دسته هزینه/درآمد');
  return res.data;
}

export async function archiveFinanceIncomeExpenseCategory(id) {
  const res = await supabase.from('finance_income_expense_categories').update({ is_active: false }).eq('id', id).select('id').single();
  assertNoError(res, 'خطا در حذف/غیرفعال‌سازی دسته هزینه/درآمد');
  return res.data;
}
