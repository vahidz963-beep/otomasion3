import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
// @ts-ignore — shared JS is intentionally consumed by both Deno and Vite tests.
import { CALCULATOR_ENGINE_VERSION, calculateBoardEstimate, calculateTransformerQuote } from '../_shared/calculator-engine.js';
// @ts-ignore — pure action policy is shared with Node tests.
import { shouldPersistTransformerAction, transformerActionPolicy } from '../_shared/calculator-policy.js';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') || '';
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const WORDPRESS_SHARED_SECRET = (Deno.env.get('WORDPRESS_SHARED_SECRET') || '').trim();
const BUILD_TAG = 'calc-api-141E-publicsplit';
const MAX_BODY_BYTES = 64 * 1024;
const INTERNAL_ROLES = new Set(['admin', 'sales', 'sales_manager', 'production', 'warehouse']);
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-aryaman-timestamp, x-aryaman-signature, x-aryaman-event-id',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

const service = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: CORS });
}

function cleanText(value: unknown, max = 200) {
  return String(value ?? '').trim().slice(0, max);
}


// PostgrestError و خطاهای پرتاب‌شدهٔ غیر-Error (شیء ساده) پیامشان در
// `instanceof Error` گم می‌شد و کاربر فقط «خطای پیش‌بینی‌نشده» می‌دید.
// حالا پیام واقعی دیتابیس + کد قید/خطا + نقطهٔ خطا (برچسب scope) نمایش داده می‌شود.
function rawErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string' && error.trim()) return error.trim();
  if (error && typeof error === 'object') {
    const e = error as { message?: unknown; code?: unknown; details?: unknown; hint?: unknown };
    const parts: string[] = [];
    if (typeof e.message === 'string' && e.message.trim()) parts.push(e.message.trim());
    if (typeof e.code === 'string' && e.code.trim()) parts.push('code=' + e.code.trim());
    if (typeof e.details === 'string' && e.details.trim()) parts.push('details=' + e.details.trim());
    if (typeof e.hint === 'string' && e.hint.trim()) parts.push('hint=' + e.hint.trim());
    if (parts.length) return parts.join(' | ');
    try { return JSON.stringify(error).slice(0, 400); } catch { /* غیرقابل سریال‌سازی */ }
  }
  return 'خطای پیش‌بینی‌نشده';
}
function dbError(scope: string, error: unknown): Error {
  return new Error(scope + ': ' + rawErrorMessage(error));
}

function assertConfirmationMetadata(raw: Record<string, unknown>) {
  if (!cleanText(raw.customer_name, 160) || !cleanText(raw.customer_phone, 40) || !cleanText(raw.project_title, 200)) {
    throw new Error('برای تأیید نهایی، نام مشتری، شماره تماس و عنوان پروژه الزامی است');
  }
}

function safeUuid(value: unknown) {
  const text = String(value || '');
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(text) ? text : null;
}

function number(value: unknown, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

const OPTIONAL_TEST_KEYS = [
  'ind_primary', 'ind_primary_condition', 'ind_leakage', 'ind_leakage_condition', 'ind_secondary', 'ind_secondary_condition',
  'turns_ratio', 'turns_ratio_condition', 'hipot', 'hipot_condition',
  'dcr_primary', 'dcr_primary_condition', 'dcr_secondary', 'dcr_secondary_condition', 'dcr_auxiliary', 'dcr_auxiliary_condition',
  'notes',
];
const LONG_TEST_KEYS = ['notes'];
const TEST_TEXT_LIMIT = (key: string) => (LONG_TEST_KEYS.includes(key) ? 500 : 80);

function sanitizeTestData(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const cleaned = {};
  OPTIONAL_TEST_KEYS.forEach((key) => {
    const value = cleanText(source[key] ?? source?.inductance?.[key] ?? '', TEST_TEXT_LIMIT(key));
    if (value) cleaned[key] = value;
  });
  return cleaned;
}

function sanitizePayload(raw: Record<string, unknown>) {
  const windings = Array.isArray(raw.windings) ? raw.windings.slice(0, 12).map((row: any, index) => ({
    name: cleanText(row?.name || `سیم‌پیچ ${index + 1}`, 80),
    start_pin: Math.trunc(number(row?.start_pin ?? row?.startPin)),
    end_pin: Math.trunc(number(row?.end_pin ?? row?.endPin)),
    turns: Math.trunc(number(row?.turns)),
    wire_id: safeUuid(row?.wire_id ?? row?.wireId),
    strands: Math.trunc(number(row?.strands, 1)),
    arrangement: row?.arrangement === 'bundle' ? 'bundle' : 'side',
    layer_mode: row?.layer_mode === 'manual' || row?.layerMode === 'manual' ? 'manual' : 'auto',
    requested_layers: Math.trunc(number(row?.requested_layers ?? row?.layers, 1)),
    insulation_wraps: Math.min(20, Math.max(0, Math.trunc(number(row?.insulation_wraps ?? row?.insulationWraps, 3)))),
    direction: row?.direction === 'ccw' ? 'ccw' : 'cw',
  })) : [];
  return {
    id: safeUuid(raw.id),
    core_id: safeUuid(raw.core_id),
    bobbin_id: safeUuid(raw.bobbin_id),
    order_type: raw.order_type === 'production' ? 'production' : 'sample',
    quantity: Math.max(1, Math.trunc(number(raw.quantity, 1))),
    customer_name: cleanText(raw.customer_name, 160),
    customer_phone: cleanText(raw.customer_phone, 40),
    customer_email: cleanText(raw.customer_email, 160),
    project_title: cleanText(raw.project_title, 200),
    has_gap: Boolean(raw.has_gap),
    gap_value_um: number(raw.gap_value_um) > 0 ? number(raw.gap_value_um) : null,
    site_order_id: cleanText(raw.site_order_id, 120),
    test_data: sanitizeTestData(raw.test_data ?? raw.testData),
    windings,
  };
}

async function internalIdentity(req: Request) {
  const authorization = req.headers.get('authorization') || '';
  if (!authorization.startsWith('Bearer ')) throw new Error('نشست کاربر معتبر نیست');
  const token = authorization.slice(7);
  const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authorization } },
  });
  const { data: userData, error: userError } = await client.auth.getUser(token);
  if (userError || !userData.user) throw new Error('نشست کاربر معتبر نیست');
  const { data: profile, error: profileError } = await service
    .from('profiles')
    .select('id,role,additional_roles,is_active')
    .eq('id', userData.user.id)
    .maybeSingle();
  if (profileError || !profile?.is_active) throw new Error('حساب کاربری فعال نیست');
  const roles = new Set([profile.role, ...(profile.additional_roles || [])].filter(Boolean));
  if (![...roles].some((role) => INTERNAL_ROLES.has(role))) throw new Error('دسترسی به مرکز محاسبه مجاز نیست');
  return { user: userData.user, profile, roles, client };
}

async function hmacHex(secret: string, value: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value)));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(value: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function constantTimeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return diff === 0;
}

async function verifyWordPress(req: Request, rawBody: string) {
  if (!WORDPRESS_SHARED_SECRET || WORDPRESS_SHARED_SECRET.length < 32) throw new Error('اتصال WordPress روی سرور پیکربندی نشده است');
  // Timestamp window widened to 24h: many shared hosts run skewed local clocks,
  // and the requestId/idempotency layer below already blocks replayed events.
  // Some shared hosts / firewalls strip custom X- request headers entirely, so
  // timestamp and eventId may also arrive inside the signed JSON body.
  // Hosts that strip custom headers cannot strip URL query params, so the plugin
  // also sends aryaman_ts / aryaman_event / aryaman_sig on the URL itself.
  const url = new URL(req.url);
  const headerTimestamp = (req.headers.get('x-aryaman-timestamp') || url.searchParams.get('aryaman_ts') || '').trim();
  const signature = (req.headers.get('x-aryaman-signature') || url.searchParams.get('aryaman_sig') || '').replace(/^v1=/i, '').trim().toLowerCase();
  const headerEventId = (req.headers.get('x-aryaman-event-id') || url.searchParams.get('aryaman_event') || '').trim();
  let timestamp = headerTimestamp;
  let eventId = headerEventId;
  let bodyApiKey = '';
  try {
    const parsed = JSON.parse(rawBody || '{}');
    timestamp = timestamp || String(parsed.wp_timestamp ?? '');
    eventId = eventId || String(parsed.wp_event_id ?? '');
    bodyApiKey = String(parsed.wp_api_key ?? '').trim();
  } catch { /* body already parsed by the caller; JSON.parse here only for header fallback */ }
  // SIMPLE KEY MODE: some shared hosts strip every custom X- header (including the
  // signature header itself). The key then travels inside the encrypted JSON body
  // (hosts cannot strip or alter bodies) or on the URL query — both survive any host.
  // If it matches the shared secret, the request is authenticated without HMAC checks.
  const apiKey = (bodyApiKey || url.searchParams.get('api_key') || req.headers.get('x-aryaman-api-key') || '').trim();
  if (apiKey && WORDPRESS_SHARED_SECRET && constantTimeEqual(apiKey, WORDPRESS_SHARED_SECRET)) {
    if (!eventId) throw new Error('زمان یا شناسه درخواست سایت معتبر نیست');
    const simpleIp = cleanText(req.headers.get('x-forwarded-for')?.split(',')[0] || 'unknown', 80);
    const { data: simpleAllowed, error: simpleError } = await service.rpc('fn_calculator_rate_limit', { p_bucket_key: `wordpress:${simpleIp}`, p_limit: 60, p_window_seconds: 60 });
    if (simpleError || !simpleAllowed) throw new Error('تعداد درخواست‌های سایت بیش از حد مجاز است');
    return { eventId };
  }
  const unix = Number(timestamp);
  if (!eventId || !Number.isFinite(unix) || Math.abs(Date.now() / 1000 - unix) > 86400) throw new Error('زمان یا شناسه درخواست سایت معتبر نیست');
  const expected = await hmacHex(WORDPRESS_SHARED_SECRET, `${timestamp}.${eventId}.${rawBody}`);
  const signatureHex = signature.toLowerCase().replace(/^v1=/, '');
  if (!/^[a-f0-9]{64}$/.test(signatureHex) || !constantTimeEqual(expected, signatureHex)) {
    const fingerprint = async (value: string) => (await sha256Hex(value)).slice(0, 6);
    console.error('wp-signature-mismatch', {
      timestampFingerprint: await fingerprint(timestamp),
      eventIdFingerprint: await fingerprint(eventId),
      bodyFingerprint: await fingerprint(rawBody),
      expectedPrefix: expected.slice(0, 8),
      receivedPrefix: signature.slice(0, 8),
      bodyLength: rawBody.length,
    });
    throw new Error(`امضای درخواست سایت معتبر نیست (srv=${expected.slice(0, 6)}|rcv=${signature.slice(0, 6)}|ts=${timestamp}|ev=${eventId.slice(0, 12)}|len=${rawBody.length})`);
  }
  const ip = cleanText(req.headers.get('x-forwarded-for')?.split(',')[0] || 'unknown', 80);
  const { data: allowed, error } = await service.rpc('fn_calculator_rate_limit', { p_bucket_key: `wordpress:${ip}`, p_limit: 60, p_window_seconds: 60 });
  if (error || !allowed) throw new Error('تعداد درخواست‌های سایت بیش از حد مجاز است');
  return { eventId };
}

/*
 * وضعیت «نمایش در سایت» برای هر نوع محاسبه مستقل است (Migration 168):
 *   ترانس‌فرمر: public_quote_enabled + public_quote_calibrated
 *   برد:        public_board_enabled + public_board_calibrated
 */
async function publicStatus() {
  const { data, error } = await service.rpc('fn_calculator_public_status');
  if (error) throw dbError('public_status', error);
  return {
    transformer_visible: Boolean(data?.enabled) && Boolean(data?.calibrated),
    board_visible: Boolean(data?.board_enabled) && Boolean(data?.board_calibrated),
  };
}

async function publicEnabled(kind: 'transformer' | 'board' = 'transformer') {
  const status = await publicStatus();
  return kind === 'board' ? status.board_visible : status.transformer_visible;
}

async function getContext(payload: ReturnType<typeof sanitizePayload>) {
  if (!payload.core_id || !payload.bobbin_id || payload.windings.some((row) => !row.wire_id)) throw new Error('شناسه هسته، بوبین یا سیم معتبر نیست');
  const wireIds = [...new Set(payload.windings.map((row) => row.wire_id))];
  const { data, error } = await service.rpc('fn_calculator_get_context', {
    p_core_id: payload.core_id,
    p_bobbin_id: payload.bobbin_id,
    p_wire_ids: wireIds,
  });
  if (error) throw dbError('get_context', error);
  if (!data?.core || !data?.bobbin) throw new Error('هسته یا بوبین معتبر و سازگار یافت نشد');
  if ((data.wires || []).length !== wireIds.length) throw new Error('یکی از سیم‌های انتخاب‌شده معتبر نیست');
  return data;
}

async function calculateAndMaybeSave(raw: Record<string, unknown>, actorId: string | null, source: 'internal' | 'wordpress' | 'api', shouldSave = true) {
  const payload = sanitizePayload(raw);
  const context = await getContext(payload);
  if (context.formula?.engine_version !== CALCULATOR_ENGINE_VERSION) throw new Error('نسخه موتور و فرمول هم‌خوان نیست؛ استقرار را کامل کنید');
  // Meter-priced Mylar tape (only material for layer insulation, finishing and core wraps) is optional formula-
  // configured warehouse items; when configured they must resolve to a valid
  // active item with the correct unit (guaranteed by fn_calculator_get_context).
  // Tape resolution follows the full migration-152 chain inside
  // fn_calculator_get_context: bobbin catalog tape → bobbin direct warehouse
  // item → formula default. context.tape_item is the already-resolved item;
  // the engine's TAPE_ITEM_MISSING only fires when nothing resolves at all.
  const configuredTapeId = safeUuid(context.formula?.config?.mylar_tape_warehouse_item_id);
  if (configuredTapeId && !context.tape_item) throw new Error('قلم پیش‌فرض چسب مایلار در نسخهٔ فرمول فعال نیست؛ در تنظیمات نسخه فرمول اصلاح یا خالی کنید');
  const result = calculateTransformerQuote({
    core: context.core,
    bobbin: context.bobbin,
    wires: context.wires,
    tape: context.tape_item ?? null,
    windings: payload.windings,
    settings: context.formula.config,
    orderType: payload.order_type,
    quantity: payload.quantity,
    hasGap: payload.has_gap,
    gapValueUm: payload.gap_value_um || null,
  });
  if (!result.valid || !shouldSave) return { saved: null, payload, context, result };
  const inputSnapshot = {
    core_id: payload.core_id,
    core_model: context.core.model_code,
    core: {
      id: context.core.id, model_code: context.core.model_code, family: context.core.family, material: context.core.material,
      effective_area_mm2: context.core.effective_area_mm2, center_leg_mm: context.core.center_leg_mm, weight_g: context.core.weight_g,
      assembly_time_seconds: context.core.assembly_time_seconds, assembly_method: context.core.assembly_method,
      warehouse_code: context.core.warehouse_code, warehouse_name: context.core.warehouse_name,
    },
    bobbin_id: payload.bobbin_id,
    bobbin_label: `${context.bobbin.pins_left}+${context.bobbin.pins_right} · ${context.bobbin.mount_orientation}`,
    bobbin: {
      id: context.bobbin.id, core_id: context.bobbin.core_id, pins_left: context.bobbin.pins_left, pins_right: context.bobbin.pins_right,
      mount_orientation: context.bobbin.mount_orientation, window_width_mm: context.bobbin.window_width_mm,
      window_height_mm: context.bobbin.window_height_mm, mean_turn_length_mm: context.bobbin.mean_turn_length_mm,
      flange_length_mm: context.bobbin.flange_length_mm, flange_width_mm: context.bobbin.flange_width_mm, weight_g: context.bobbin.weight_g,
      warehouse_code: context.bobbin.warehouse_code, warehouse_name: context.bobbin.warehouse_name,
    },
    order_type: payload.order_type,
    quantity: payload.quantity,
    has_gap: payload.has_gap,
    gap_value_um: payload.gap_value_um || null,
    test_data: payload.test_data,
    mylar_tape: context.tape_item ? {
      warehouse_item_id: context.tape_item.warehouse_item_id,
      warehouse_code: context.tape_item.warehouse_code,
      warehouse_name: context.tape_item.warehouse_name,
      unit: context.tape_item.unit,
    } : null,
    formula_version_code: context.formula.version_code,
    pricing_breakdown_visible: Boolean(context.formula.config?.show_internal_pricing_breakdown),
    windings: payload.windings,
  };
  const quotePayload = {
    id: payload.id,
    actor_id: actorId,
    calculator_type: 'transformer',
    source,
    order_type: payload.order_type,
    quantity: payload.quantity,
    customer_name: payload.customer_name,
    customer_phone: payload.customer_phone,
    customer_email: payload.customer_email,
    project_title: payload.project_title,
    site_order_id: payload.site_order_id || null,
    formula_version_id: context.formula.id,
    input_snapshot: inputSnapshot,
    engineering_snapshot: result.engineering,
    pricing_snapshot: result.pricing,
    public_result_snapshot: result.publicResult,
    inventory_snapshot: result.inventorySnapshot,
    windings: result.engineering.rows,
    requirements: result.requirements,
    expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
  };
  const { data: saved, error } = await service.rpc('fn_calculator_save_quote', { p_payload: quotePayload });
  if (error) throw dbError('save_quote', error);
  return { saved, payload, context, result };
}

async function calculateAndSaveBoard(raw: Record<string, unknown>, actorId: string) {
  /* 168: داشبورد دیگر مدل قدیمی v141 را حساب نمی‌کند — دقیقاً همان مدل v2 سایت
     (ساعت مهندسی + NRE + ضریب ارزش + پلهٔ تعداد) با همان sanitizeBoardModel اجرا
     می‌شود تا «همان ورودی، همان خروجی» در دو محیط تضمین شود. */
  const model = sanitizeBoardModel(raw);
  if (!model.outputs.length && model.power_w <= 0) throw new Error('حداقل یک خروجی (ولتاژ و جریان) یا توان مبدل لازم است');
  if (model.input_voltage_v <= 0) throw new Error('ولتاژ ورودی الزامی است');
  const quantity = Math.max(1, Math.min(9999, Math.trunc(boardNumber(raw.quantity, 1))));
  const { data: formula, error: formulaError } = await service.rpc('fn_calculator_get_board_context');
  if (formulaError) throw dbError('board_context', formulaError);
  /* اگر نسخهٔ فعال فرمول برد منتشر نشده باشد، پیام سرگردان «null» به کاربر نشان
     ندهیم؛ صریح بگوییم چه کاری لازم است. */
  if (!formula || !formula.config) {
    throw new Error('نسخهٔ فرمول برد هنوز منتشر نشده است؛ در اتوماسیون → مرکز محاسبه → نسخه فرمول و هزینه‌ها → تب «فرمول طراحی برد» → «انتشار نسخه فرمول برد»');
  }
  const result = calculateBoardEstimate(model, formula.config, { quantity });
  const { data: saved, error } = await service.rpc('fn_calculator_save_quote', { p_payload: {
    actor_id: actorId,
    calculator_type: 'board',
    source: 'internal',
    order_type: null,
    quantity,
    customer_name: cleanText(raw.customer_name, 160) || null,
    customer_phone: cleanText(raw.customer_phone, 40) || null,
    customer_email: cleanText(raw.customer_email, 200) || null,
    project_title: model.project_title,
    site_order_id: null,
    formula_version_id: formula.id,
    input_snapshot: { ...model, quantity },
    engineering_snapshot: {
      area_cm2: result.geometry.area_cm2,
      geometry: result.geometry,
      hours: result.hours,
      power: result.power,
      features: result.features,
      layers: model.layers,
      lines: result.lines,
    },
    pricing_snapshot: { currency: 'IRR', total_rial: result.total_rial, sale: result.sale, design: result.design, unit: result.unit },
    public_result_snapshot: { currency: 'IRR', status: 'estimate', quantity, unit_sale_rial: result.sale.unit_sale_rial, total_sale_rial: result.sale.total_sale_rial, design_sale_rial: result.design.price_rial, lines: result.lines, geometry: result.geometry },
    inventory_snapshot: [],
    windings: [],
    requirements: [],
    expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
  } });
  if (error) throw dbError('board_save', error);
  return { model, result, saved };
}

/* Public (WordPress) board estimate — same engine and formula knobs as the
   internal designer; the sale price comes from the server-side formula only. */
const BOARD_FEATURE_KEYS = ['pfc', 'sync', 'digital', 'comm', 'protect', 'input_ovp', 'emi', 'thermal', 'cc_ctrl', 'lownoise', 'adj_vout', 'battery', 'display', 'isolation', 'communication', 'protection'];

function boardNumber(value: unknown, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function boardOutputsPayload(raw: unknown) {
  const rows = Array.isArray(raw) ? raw.slice(0, 6) : [];
  const outputs = rows.map((row: any) => ({
    voltage_v: Math.max(0, boardNumber(row?.voltage_v ?? row?.voltage ?? row?.['ولتاژ'], 0)),
    current_a: Math.max(0, boardNumber(row?.current_a ?? row?.current ?? row?.['جریان'], 0)),
    isolated: row?.isolated === true || row?.isolated === 'true' || row?.isolated === 1 || row?.isolated === '1',
  })).filter((row) => row.voltage_v > 0 && row.current_a > 0);
  return outputs;
}

function sanitizeBoardModel(raw: Record<string, unknown>) {
  const outputs = boardOutputsPayload(raw.outputs ?? raw.output_rows);
  const features = Array.isArray(raw.features)
    ? (raw.features as unknown[]).map((item) => String(item)).filter((item) => BOARD_FEATURE_KEYS.includes(item))
    : [];
  return {
    project_title: cleanText(raw.project_title, 200),
    power_w: Math.max(0, boardNumber(raw.power_w, 0)),
    input_type: String(raw.input_type ?? 'ac') === 'dc' ? 'dc' : 'ac',
    input_voltage_v: Math.max(0, boardNumber(raw.input_voltage_v, 0)),
    input_current_a: Math.max(0, boardNumber(raw.input_current_a, 0)),
    input_isolated: raw.input_isolated === true || raw.input_isolated === 'true' || raw.input_isolated === 1,
    wide_input: raw.wide_input === true || raw.wide_input === 'true' || raw.wide_input === 1,
    outputs,
    layers: [2, 4, 6, 8].includes(Number(raw.layers)) ? Number(raw.layers) : 2,
    features,
    width_mm: Math.max(0, boardNumber(raw.width_mm, 0)),
    height_mm: Math.max(0, boardNumber(raw.height_mm, 0)),
    max_component_height_mm: Math.max(0, boardNumber(raw.max_component_height_mm, 0)),
    board_shape: String(raw.board_shape ?? '') === 'square' ? 'square' : 'rect',
    delivery: String(raw.delivery ?? '') === 'full_data' ? 'full_data' : 'standard',
    notes: cleanText(raw.notes, 500) || null,
  };
}

function publicBoardResult(result: any) {
  return {
    valid: true,
    delivery: result.delivery,
    power: result.power,
    features: result.features,
    layers: result.layers,
    geometry: result.geometry,
    design: {
      price_rial: result.design.price_rial,
      price_standard_rial: result.design.price_standard_rial,
      price_light_rial: result.design.price_light_rial,
      profit_percent: result.design.profit_percent,
      full_data_multiplier: result.design.full_data_multiplier,
    },
    unit: { sale_rial: result.unit.sale_rial, components: result.unit.components, qty_factor: result.unit.qty_factor },
    sale: result.sale,
    lines: result.lines,
    warnings: result.warnings,
  };
}

async function calculateBoardForSite(raw: Record<string, unknown>, shouldSave: boolean) {
  if (!cleanText(raw.customer_name, 160) || !cleanText(raw.customer_phone, 40) || !cleanText(raw.project_title, 200)) {
    throw new Error('نام مشتری، شماره تماس و عنوان پروژه برای ثبت برد الزامی است');
  }
  const model = sanitizeBoardModel(raw);
  if (!model.outputs.length && model.power_w <= 0) throw new Error('حداقل یک خروجی (ولتاژ و جریان) یا توان مبدل لازم است');
  if (model.input_voltage_v <= 0) throw new Error('ولتاژ ورودی الزامی است');
  const quantity = Math.max(1, Math.min(9999, Math.trunc(boardNumber(raw.quantity, 1))));
  const { data: formula, error: formulaError } = await service.rpc('fn_calculator_get_board_context');
  if (formulaError) throw dbError('board_context', formulaError);
  const result = calculateBoardEstimate(model, formula.config, { quantity });
  if (!shouldSave) return { model, result, saved: null };
  const { data: saved, error } = await service.rpc('fn_calculator_save_quote', { p_payload: {
    actor_id: null,
    calculator_type: 'board',
    source: 'wordpress',
    order_type: null,
    quantity,
    customer_name: cleanText(raw.customer_name, 160),
    customer_phone: cleanText(raw.customer_phone, 40),
    customer_email: cleanText(raw.customer_email, 200) || null,
    project_title: model.project_title,
    site_order_id: null,
    formula_version_id: formula.id,
    input_snapshot: { ...model, quantity },
    engineering_snapshot: {
      area_cm2: result.geometry.area_cm2,
      geometry: result.geometry,
      hours: result.hours,
      power: result.power,
      features: result.features,
      layers: model.layers,
      lines: result.lines,
    },
    pricing_snapshot: { currency: 'IRR', total_rial: result.total_rial, sale: result.sale, design: result.design, unit: result.unit },
    public_result_snapshot: { currency: 'IRR', status: 'estimate', quantity, unit_sale_rial: result.sale.unit_sale_rial, total_sale_rial: result.sale.total_sale_rial, design_sale_rial: result.design.price_rial, lines: result.lines, geometry: result.geometry },
    inventory_snapshot: [],
    windings: [],
    requirements: [],
    expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
  } });
  if (error) throw dbError('board_save', error);
  return { model, result, saved };
}

function safePublicEngineering(engineering: any) {
  return {
    occupancy_percent: engineering?.occupancy_percent,
    area_percent: engineering?.area_percent,
    radial_percent: engineering?.radial_percent,
    total_length_m: engineering?.total_length_m,
    copper_weight_per_unit_g: engineering?.copper_weight_per_unit_g,
    total_build_mm: engineering?.total_build_mm,
    insulation_mm: engineering?.insulation_mm,
    insulation_wraps_per_layer: engineering?.insulation_wraps_per_layer,
    rows: (engineering?.rows || []).map((row: any) => ({
      line_no: row.line_no, name: row.name, start_pin: row.start_pin, end_pin: row.end_pin,
      turns: row.turns, wire_diameter_mm: row.wire_diameter_mm, awg: row.awg,
      strands: row.strands, calculated_layers: row.calculated_layers, direction: row.direction,
      window_share_percent: row.window_share_percent,
      // geometry for the customer datasheet diagrams (colors/builds are not secret)
      color: row.color, build_mm: row.build_mm,
      allocated_build_mm: row.allocated_build_mm, separator_before_mm: row.separator_before_mm,
    })),
  };
}

function internalComponents(context: any) {
  return {
    core: {
      model_code: context.core?.model_code, family: context.core?.family, material: context.core?.material,
      effective_area_mm2: context.core?.effective_area_mm2, center_leg_mm: context.core?.center_leg_mm, weight_g: context.core?.weight_g,
      assembly_method: context.core?.assembly_method, warehouse_code: context.core?.warehouse_code,
      available_qty: context.core?.available_qty, unit: context.core?.unit,
    },
    bobbin: {
      pins_left: context.bobbin?.pins_left, pins_right: context.bobbin?.pins_right, mount_orientation: context.bobbin?.mount_orientation,
      window_width_mm: context.bobbin?.window_width_mm, window_height_mm: context.bobbin?.window_height_mm,
      mean_turn_length_mm: context.bobbin?.mean_turn_length_mm, flange_length_mm: context.bobbin?.flange_length_mm,
      flange_width_mm: context.bobbin?.flange_width_mm, weight_g: context.bobbin?.weight_g,
      warehouse_code: context.bobbin?.warehouse_code, available_qty: context.bobbin?.available_qty, unit: context.bobbin?.unit,
    },
    wires: (context.wires || []).map((wire: any) => ({
      id: wire.id, diameter_mm: wire.diameter_mm, awg: wire.awg, wire_type: wire.wire_type,
      warehouse_code: wire.warehouse_code, available_qty: wire.available_qty, unit: wire.unit,
    })),
    mylar_tape: context.tape_item ? {
      warehouse_code: context.tape_item.warehouse_code, available_qty: context.tape_item.available_qty, unit: context.tape_item.unit,
    } : null,
  };
}

/* Human-readable first validation message (e.g. window overfill) for site visitors. */
function publicValidationMessage(errors: any) {
  const messages = (Array.isArray(errors) ? errors : []).map((item: any) => String(item?.message || (typeof item === 'string' ? item : '')).trim()).filter(Boolean);
  return messages.join(' | ') || 'محاسبه ناموفق بود؛ مشخصات را بررسی و دوباره تلاش کنید.';
}

function safePublicComponents(context: any) {
  return {
    core: {
      model_code: context.core?.model_code, family: context.core?.family, material: context.core?.material,
      effective_area_mm2: context.core?.effective_area_mm2,
      available: Number(context.core?.available_qty) > 0,
    },
    bobbin: {
      pins: `${context.bobbin?.pins_left || '—'}+${context.bobbin?.pins_right || '—'}`,
      pins_left: context.bobbin?.pins_left, pins_right: context.bobbin?.pins_right,
      mount_orientation: context.bobbin?.mount_orientation, window_width_mm: context.bobbin?.window_width_mm,
      window_height_mm: context.bobbin?.window_height_mm, mean_turn_length_mm: context.bobbin?.mean_turn_length_mm,
      available: Number(context.bobbin?.available_qty) > 0,
    },
    wires: (context.wires || []).map((wire: any) => ({
      diameter_mm: wire.diameter_mm, awg: wire.awg, available: Number(wire.available_qty) > 0,
    })),
  };
}

function safePublicInventory(inventory: any[]) {
  return (inventory || []).map((row: any) => ({
    component_role: row.component_role,
    label: row.label,
    unit: row.unit,
    status: row.sufficient ? 'available' : 'unavailable',
  }));
}

function safeCatalog(catalog: any) {
  const mappedCoreIds = new Set((catalog.bobbins || []).filter((row: any) => row.calculable).map((row: any) => row.core_id));
  return {
    cores: (catalog.cores || []).map((row: any) => ({ id: row.id, model_code: row.model_code, family: row.family, available: row.calculable && mappedCoreIds.has(row.id) && Number(row.available_qty) > 0, available_qty: Math.max(0, Math.trunc(Number(row.available_qty) || 0)), calculable: row.calculable && mappedCoreIds.has(row.id) })),
    bobbins: (catalog.bobbins || []).filter((row: any) => row.calculable).map((row: any) => ({ id: row.id, core_id: row.core_id, pins: `${row.pins_left}+${row.pins_right}`, pins_left: row.pins_left, pins_right: row.pins_right, mount_orientation: row.mount_orientation, window_width_mm: row.window_width_mm, window_height_mm: row.window_height_mm, mean_turn_length_mm: row.mean_turn_length_mm, available: Number(row.available_qty) > 0, available_qty: Math.max(0, Math.trunc(Number(row.available_qty) || 0)) })),
    wires: (catalog.wires || []).filter((row: any) => row.calculable).map((row: any) => ({ id: row.id, diameter_mm: row.diameter_mm, awg: row.awg, available: Number(row.available_qty) > 0 })),
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return response({ error: 'Method not allowed' }, 405);
  let publicRequest = false;
  try {
    const rawBody = await req.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) return response({ error: 'حجم درخواست بیش از حد مجاز است' }, 413);
    let body: any;
    try { body = JSON.parse(rawBody || '{}'); } catch { return response({ error: 'JSON معتبر نیست' }, 400); }
    const action = cleanText(body.action, 50);

    if (['public_catalog', 'public_quote', 'public_quote_preview', 'public_quote_confirm', 'public_board_preview', 'public_board_confirm', 'site_event'].includes(action)) {
      publicRequest = true;
      const { eventId } = await verifyWordPress(req, rawBody);
      const isBoardAction = action === 'public_board_preview' || action === 'public_board_confirm';
      const isTransformerAction = action === 'public_quote' || action === 'public_quote_preview' || action === 'public_quote_confirm';
      if (isBoardAction || isTransformerAction) {
        const allowed = await publicEnabled(isBoardAction ? 'board' : 'transformer');
        if (!allowed) {
          return response({
            error: isBoardAction
              ? 'محاسبه برد در سایت موقتاً غیرفعال است'
              : 'محاسبه و قیمت عمومی تا پایان کالیبراسیون غیرفعال است',
            code: isBoardAction ? 'PUBLIC_BOARD_DISABLED' : 'PUBLIC_QUOTE_DISABLED',
          }, 503);
        }
      }
      if (action === 'public_catalog') {
        const { data, error } = await service.rpc('fn_calculator_get_catalog');
        if (error) throw dbError('catalog', error);
        return response({ catalog: safeCatalog(data), build: BUILD_TAG });
      }
      if (action === 'public_quote_preview') {
        const output = await calculateAndMaybeSave(body.payload || {}, null, 'wordpress', shouldPersistTransformerAction(action));
        if (!output.result.valid) return response({ valid: false, error: publicValidationMessage(output.result.errors), errors: output.result.errors, warnings: output.result.warnings, engineering: safePublicEngineering(output.result.engineering), components: safePublicComponents(output.context), inventory: safePublicInventory(output.result.inventorySnapshot) }, 422);
        return response({ valid: true, result: output.result.publicResult, engineering: safePublicEngineering(output.result.engineering), components: safePublicComponents(output.context), inventory: safePublicInventory(output.result.inventorySnapshot), warnings: output.result.warnings });
      }
      if (action === 'public_quote' || action === 'public_quote_confirm') {
        if (action === 'public_quote_confirm') assertConfirmationMetadata(body.payload || {});
        const output = await calculateAndMaybeSave(body.payload || {}, null, 'wordpress', shouldPersistTransformerAction(action));
        if (!output.result.valid) return response({ valid: false, error: publicValidationMessage(output.result.errors), errors: output.result.errors, warnings: output.result.warnings }, 422);
        return response({ valid: true, quote_id: output.saved.id, quote_code: output.saved.public_code, ams_code: output.saved.ams_code, result: output.result.publicResult, engineering: safePublicEngineering(output.result.engineering), components: safePublicComponents(output.context), inventory: safePublicInventory(output.result.inventorySnapshot) });
      }
      if (action === 'public_board_preview' || action === 'public_board_confirm') {
        const output = await calculateBoardForSite(body.payload || {}, action === 'public_board_confirm');
        if (action === 'public_board_preview') return response({ valid: true, result: publicBoardResult(output.result) });
        return response({ valid: true, quote_id: output.saved.id, quote_code: output.saved.public_code, result: publicBoardResult(output.result) });
      }
      const eventType = cleanText(body.event_type, 50);
      if (!['payment_confirmed', 'order_approved', 'order_cancelled'].includes(eventType)) return response({ error: 'نوع رویداد سایت مجاز نیست' }, 400);
      const quoteId = safeUuid(body.quote_id);
      if (!quoteId) return response({ error: 'شناسه محاسبه معتبر نیست' }, 400);
      const hash = await sha256Hex(rawBody);
      const { data, error } = await service.rpc('fn_calculator_process_site_event', {
        p_event_key: eventId,
        p_event_type: eventType,
        p_site_order_id: cleanText(body.site_order_id, 120),
        p_quote_id: quoteId,
        p_payload: { reason: cleanText(body.reason, 300), status: cleanText(body.status, 50) },
        p_payload_hash: hash,
      });
      if (error) throw dbError('site_event', error);
      return response({ ok: true, result: data });
    }

    const identity = await internalIdentity(req);
    const actionPolicy = transformerActionPolicy(action);
    if (actionPolicy?.scope === 'internal' && actionPolicy.response === 'fill') {
      const output = await calculateAndMaybeSave(body.payload || {}, identity.user.id, 'internal', actionPolicy.persist);
      return response({
        occupancy_percent: output.result.engineering?.occupancy_percent ?? null,
        radial_percent: output.result.engineering?.radial_percent ?? null,
        valid: output.result.valid,
        errors: output.result.errors,
      });
    }
    if (actionPolicy?.scope === 'internal' && actionPolicy.response === 'full') {
      if (action === 'confirm_transformer') assertConfirmationMetadata(body.payload || {});
      const output = await calculateAndMaybeSave(body.payload || {}, identity.user.id, 'internal', actionPolicy.persist);
      const isAdmin = identity.roles.has('admin');
      const showPricingBreakdown = isAdmin || Boolean(output.context.formula?.config?.show_internal_pricing_breakdown);
      return response({
        valid: output.result.valid,
        errors: output.result.errors,
        warnings: output.result.warnings,
        engineering: output.result.engineering,
        public_result: output.result.publicResult,
        inventory: output.result.inventorySnapshot,
        components: internalComponents(output.context),
        formula_version: output.context.formula?.version_code || null,
        pricing_breakdown_visible: showPricingBreakdown,
        quote: output.saved ? { id: output.saved.id, public_code: output.saved.public_code, status: output.saved.status } : null,
        ...(showPricingBreakdown ? { pricing: output.result.pricing } : {}),
      });
    }
    if (action === 'calculate_board') {
      const output = await calculateAndSaveBoard(body.payload || {}, identity.user.id);
      return response({ valid: true, quote: { id: output.saved.id, public_code: output.saved.public_code, status: output.saved.status }, result: output.result });
    }
    if (action === 'workflow') {
      const quoteId = safeUuid(body.quote_id);
      if (!quoteId) return response({ error: 'شناسه محاسبه معتبر نیست' }, 400);
      const operation = cleanText(body.operation, 30);
      const calls: Record<string, [string, Record<string, unknown>]> = {
        reserve: ['fn_calculator_reserve_quote', { p_quote_id: quoteId, p_idempotency_key: `internal:${crypto.randomUUID()}` }],
        release: ['fn_calculator_release_quote', { p_quote_id: quoteId, p_reason: cleanText(body.reason, 300) }],
        consume: ['fn_calculator_consume_quote', { p_quote_id: quoteId, p_production_order_id: safeUuid(body.production_order_id) }],
        promote: ['fn_calculator_promote_quote_to_order', { p_quote_id: quoteId, p_actor_id: identity.user.id }],
      };
      if (!calls[operation]) return response({ error: 'عملیات گردش کار معتبر نیست' }, 400);
      const [name, args] = calls[operation];
      const { data, error } = await identity.client.rpc(name, args);
      if (error) throw dbError('workflow_' + operation, error);
      return response({ ok: true, result: data });
    }
    return response({ error: 'عملیات ناشناخته است' }, 400);
  } catch (error) {
    const message = rawErrorMessage(error);
    console.error('calculator-api', { message });
    const status = /دسترسی|نشست|حساب کاربری|امضا/.test(message) ? 403 : 400;
    if (publicRequest) {
      // Diagnosis codes keep the generic Persian message for visitors while
      // telling the site owner exactly which side of the HMAC handshake failed.
      const code = message.includes('پیکربندی نشده') ? 'WP_SECRET_MISSING'
        : message.includes('زمان یا شناسه') ? 'WP_TIMESTAMP'
        : message.includes('امضا') ? 'WP_SIGNATURE'
        : message.includes('بیش از حد مجاز') ? 'WP_RATE_LIMIT' : 'WP_FAILED';
      // Config/engine failures carry no secrets; surfacing them helps the site owner fix deployment issues fast.
      return response({ error: 'پردازش امن درخواست سایت ناموفق بود.', code, diag: code === 'WP_FAILED' ? message : undefined, build: BUILD_TAG }, status);
    }
    return response({ error: message }, status);
  }
});
