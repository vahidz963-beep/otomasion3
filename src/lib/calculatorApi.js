import { supabase } from './supabaseClient';

function extractError(error, fallback) {
  const message = error?.context?.body?.error || error?.message || fallback;
  const result = new Error(message);
  result.code = error?.code;
  return result;
}

async function rpc(name, args = {}, fallback = 'خطا در ارتباط با مرکز محاسبه') {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw extractError(error, fallback);
  return data;
}

export async function getCalculatorCatalog() {
  return rpc('fn_calculator_get_catalog', {}, 'دریافت فهرست قطعات ناموفق بود');
}

export async function listCalculatorQuotes(limit = 100) {
  return rpc('fn_calculator_list_quotes', { p_limit: limit }, 'دریافت محاسبات ثبت‌شده ناموفق بود');
}

export async function listTransformerQuotes(limit = 200) {
  try { return await rpc('fn_calculator_list_transformer_quotes', { p_limit: limit }, 'دریافت سفارش‌های ترانس ناموفق بود'); }
  catch (error) {
    if (error.code === 'PGRST202') throw new Error('تابع سفارش‌های ترانس در دیتابیس پیدا نشد؛ فایل SQL نسخه ۱۷۱ را در پروژه صحیح اجرا کنید و دوباره تلاش کنید.');
    throw error;
  }
}

export async function getCalculatorQuote(quoteId, includeCosts = false) {
  return rpc('fn_calculator_get_quote', { p_quote_id: quoteId, p_include_costs: includeCosts }, 'دریافت سند محاسبه ناموفق بود');
}

export async function saveCalculatorComponent(kind, payload, newWarehouseItem = null) {
  const functions = {
    core: 'fn_calculator_save_core',
    bobbin: 'fn_calculator_save_bobbin',
    wire: 'fn_calculator_save_wire',
    tape: 'fn_calculator_save_tape',
  };
  if (!functions[kind]) throw new Error('نوع قطعه معتبر نیست');
  return rpc(functions[kind], { p_payload: payload, p_new_warehouse_item: newWarehouseItem }, 'ثبت قطعه ناموفق بود');
}

export async function runCalculator(action, payload = {}) {
  const { data, error } = await supabase.functions.invoke('calculator-api', {
    body: { action, ...payload },
  });
  if (error) {
    let serverMessage = '';
    try {
      const response = error.context;
      if (response?.json) serverMessage = (await response.json())?.error || '';
    } catch { /* Supabase invocation errors do not always expose a response body. */ }
    throw new Error(serverMessage || error.message || 'اجرای محاسبه امن ناموفق بود');
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

export async function previewTransformerFill(payload) {
  return runCalculator('preview_transformer_fill', { payload });
}

export async function calculateTransformer(payload) {
  return runCalculator('preview_transformer', { payload });
}

export async function confirmTransformer(payload) {
  return runCalculator('confirm_transformer', { payload });
}

export async function calculateBoard(payload) {
  return runCalculator('calculate_board', { payload });
}

export async function reserveCalculatorQuote(quoteId) {
  return runCalculator('workflow', { operation: 'reserve', quote_id: quoteId });
}

export async function releaseCalculatorQuote(quoteId, reason) {
  return runCalculator('workflow', { operation: 'release', quote_id: quoteId, reason });
}

export async function consumeCalculatorQuote(quoteId, productionOrderId = null) {
  return runCalculator('workflow', { operation: 'consume', quote_id: quoteId, production_order_id: productionOrderId });
}

export async function promoteCalculatorQuote(quoteId) {
  return runCalculator('workflow', { operation: 'promote', quote_id: quoteId });
}

export async function convertCalculatorQuoteToAm(quoteId) {
  return rpc('fn_calculator_convert_quote_to_am', { p_quote_id: quoteId }, 'تبدیل شماره سند به AM ناموفق بود');
}

export async function createCalculatorConsumable(kind, payload) {
  return rpc('fn_calculator_save_consumable', { p_kind: kind, p_item: payload }, 'ثبت قلم چسب ناموفق بود');
}

export async function getCalculatorAdminSettings() {
  return rpc('fn_calculator_get_admin_settings', {}, 'دریافت تنظیمات محرمانه ناموفق بود');
}

export async function publishTransformerFormula(versionCode, config, calibrationNotes = '') {
  return rpc('fn_calculator_publish_transformer_formula', { p_version_code: versionCode, p_config: config, p_calibration_notes: calibrationNotes }, 'انتشار نسخه فرمول ناموفق بود');
}

export async function publishBoardFormula(versionCode, config, calibrationNotes = '') {
  return rpc('fn_calculator_publish_board_formula', { p_version_code: versionCode, p_config: config, p_calibration_notes: calibrationNotes }, 'انتشار نسخه فرمول برد ناموفق بود');
}

export async function listBoardQuotes(limit = 200) {
  return rpc('fn_calculator_list_board_quotes', { p_limit: limit }, 'دریافت سفارش‌های برد ناموفق بود');
}

export async function setCalculatorPublicFlag(enabled, calibrated) {
  return rpc('fn_calculator_set_public_flag', { p_enabled: enabled, p_calibrated: calibrated }, 'تغییر وضعیت انتشار ناموفق بود');
}

/* نمایش برد در سایت کلید مستقل دارد (Migration 168) تا خاموش/روشن‌کردن ترانس
   روی محاسبه‌گر برد اثر نگذارد. */
export async function setCalculatorPublicBoardFlag(enabled, calibrated) {
  return rpc('fn_calculator_set_public_board_flag', { p_enabled: enabled, p_calibrated: calibrated }, 'تغییر وضعیت نمایش برد در سایت ناموفق بود');
}

export async function listCalculatorArchives(type, offset = 0) {
  return rpc('fn_calculator_archive_list', { p_type: type, p_limit: 50, p_offset: offset }, 'دریافت بایگانی ناموفق بود');
}
export async function changeCalculatorArchive(id, action, name = null) {
  return rpc('fn_calculator_archive_change', { p_quote_id: id, p_action: action, p_name: name }, 'تغییر بایگانی ناموفق بود');
}
