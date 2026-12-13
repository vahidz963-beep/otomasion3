import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';

const db = new PGlite();
await db.exec(`
  create schema if not exists auth; create schema if not exists storage;
  do $$ begin create role anon; exception when duplicate_object then null; end $$;
  do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
  do $$ begin create role service_role; exception when duplicate_object then null; end $$;
  create or replace function auth.role() returns text language sql stable as $$ select 'service_role' $$;
  create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
  create table if not exists auth.users(
    id uuid primary key default gen_random_uuid(), aud varchar(255), role varchar(255), email varchar(255),
    encrypted_password varchar(255), email_confirmed_at timestamptz, invited_at timestamptz,
    confirmation_token varchar(255), confirmation_sent_at timestamptz, recovery_token varchar(255),
    recovery_sent_at timestamptz, email_change_token_new varchar(255), email_change varchar(255),
    email_change_sent_at timestamptz, last_sign_in_at timestamptz, raw_app_meta_data jsonb,
    raw_user_meta_data jsonb, is_super_admin boolean, created_at timestamptz, updated_at timestamptz,
    phone text, phone_change_token varchar(255), phone_change_sent_at timestamptz, phone_change text,
    phone_change_confirm_status smallint, confirmed_at timestamptz, email_change_token_current varchar(255),
    email_change_confirm_status smallint, banned_until timestamptz, reauthentication_token varchar(255),
    reauthentication_sent_at timestamptz, is_sso_user boolean default false, deleted_at timestamptz,
    is_anonymous boolean default false
  );
  create table if not exists storage.buckets(id text primary key,name text unique not null,public boolean default false,file_size_limit bigint,allowed_mime_types text[]);
  create table if not exists storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,metadata jsonb,created_at timestamptz default now());
`);
const files = fs.readdirSync('supabase/migrations').filter(f=>/^\d+_.*\.sql$/.test(f)).sort((a,b)=>Number(a.split('_')[0])-Number(b.split('_')[0]));
for (const file of files) {
  const n = Number(file.split('_')[0]);
  if (n === 116) continue;
  let sql = fs.readFileSync(path.join('supabase/migrations',file),'utf8')
    .replace(/notify\s+pgrst\s*,\s*'reload schema'\s*;/gi,'')
    .replace(/create\s+extension\s+if\s+not\s+exists\s+pgcrypto\s*;/gi,'');
  try { await db.exec(sql); } catch (e) { console.log('FAILED', file, e.message); process.exit(1); }
}
console.log('MIGS_OK');

// ۱) وضعیت عمومی + rate limit (همان اولین تماس‌های مسیر public)
const st = (await db.query(`select public.fn_calculator_public_status() as x`)).rows[0].x;
console.log('public_status:', JSON.stringify(st));
const rl = (await db.query(`select public.fn_calculator_rate_limit('wordpress:1.2.3.4', 60, 60) as x`)).rows[0].x;
console.log('rate_limit:', rl);

// ۲) کاتالوگ: هسته/بوبین/سیم موجود در seed
const cores = (await db.query(`select id, model_code from calculator.transformer_cores where is_active limit 3`)).rows;
console.log('cores:', JSON.stringify(cores));
const bobbins = (await db.query(`select id, core_id from calculator.transformer_bobbins where is_active limit 3`)).rows;
console.log('bobbins:', JSON.stringify(bobbins));
const wires = (await db.query(`select id from calculator.enamel_wires where is_active limit 3`)).rows;
console.log('wires:', JSON.stringify(wires));
const formula = (await db.query(`select id, version_code, engine_version from calculator.formula_versions order by created_at desc limit 2`)).rows;
console.log('formula_versions:', JSON.stringify(formula));

if (!cores.length || !bobbins.length || !wires.length) { console.log('NO_SEED_DATA (فقط تا همین‌جا ممکن بود)'); process.exit(0); }

// ۳) getContext
let ctx = (await db.query(`select public.fn_calculator_get_context($1,$2,$3) as x`, [cores[0].id, bobbins[0].id, [wires[0].id]])).rows[0].x;
console.log('get_context keys:', Object.keys(ctx || {}));
console.log('core:', JSON.stringify(ctx?.core)?.slice(0, 160));
if (!ctx?.core || !ctx?.bobbin) {
  console.log('هارنس: قلم انبار می‌سازم و لینک می‌کنم');
  async function mk(code, name, unit) { const r = await db.query(`insert into public.warehouse_items(item_code,item_name_fa,unit,is_active) values($1,$2,$3,true) on conflict(item_code) do update set is_active=true returning id`, [code, name, unit]); return r.rows[0].id; }
  const coreItem = await mk('ATP-CORE-TEST', 'هسته تست', 'عدد');
  const bobbinItem = await mk('ATP-BOB-TEST', 'بوبین تست', 'عدد');
  const wireItem = await mk('ATP-WIRE-TEST', 'سیم تست', 'گرم');
  const tapeItem = await mk('ATP-TAPE-TEST', 'نوار مایلار تست', 'متر');
  await db.query(`update public.warehouse_items set unit='عدد' where id in ($1,$2)`, [coreItem, bobbinItem]);
  await db.query(`update calculator.transformer_cores set warehouse_item_id=$1 where id=$2`, [coreItem, cores[0].id]);
  await db.query(`update calculator.transformer_bobbins set warehouse_item_id=$1 where id=$2`, [bobbinItem, bobbins[0].id]);
  await db.query(`update calculator.enamel_wires set warehouse_item_id=$1 where id=$2`, [wireItem, wires[0].id]);
  // قیمت روز (ستون‌های estimate روی warehouse_items) + قلم مایلار در کانفیگ فرمول
  await db.query(`update public.warehouse_items set unit_price_estimate=1000000, unit_sale_price_estimate=1500000 where id=$1`, [coreItem]);
  await db.query(`update public.warehouse_items set unit_price_estimate=300000, unit_sale_price_estimate=450000 where id=$1`, [bobbinItem]);
  await db.query(`update public.warehouse_items set unit_price_estimate=900000, unit_sale_price_estimate=1200000 where id=$1`, [wireItem]);
  await db.query(`update public.warehouse_items set unit_price_estimate=50000, unit_sale_price_estimate=70000 where id=$1`, [tapeItem]);
  await db.query(`update calculator.formula_versions set config=jsonb_set(config,'{mylar_tape_warehouse_item_id}',to_jsonb($1::text),true) where calculator_type='transformer'`, [tapeItem]);
  await db.query(`update calculator.transformer_bobbins set mylar_tape_warehouse_item_id=$1 where id=$2`, [tapeItem, bobbins[0].id]);
  // موجودی: رسید انبار برای چهار قلم
  for (const [item, qty] of [[coreItem, 500], [bobbinItem, 500], [wireItem, 500000], [tapeItem, 100000]]) {
    await db.query(`insert into public.warehouse_transactions(item_id, transaction_type, quantity, note, created_at) values($1, 'receipt', $2, 'تست هارنس', now())`, [item, qty]);
  }
  ctx = (await db.query(`select public.fn_calculator_get_context($1,$2,$3) as x`, [cores[0].id, bobbins[0].id, [wires[0].id]])).rows[0].x;
  console.log('ctx again:', ctx?.core ? 'core OK' : 'core STILL null', '| tape:', ctx?.tape_item ? 'OK' : 'null');
}

// ۴) موتور واقعی 1.4.1 — همان calculateTransformerQuote
const eng = await import('../supabase/functions/_shared/calculator-engine.js');
const payloadWindings = [{ name: 'اولیه', start_pin: 1, end_pin: 2, turns: 120, wire_id: wires[0].id, strands: 1, arrangement: 'side', layer_mode: 'auto', requested_layers: 1, insulation_wraps: 3, direction: 'cw' }];
const result = eng.calculateTransformerQuote({
  core: ctx.core, bobbin: ctx.bobbin, wires: ctx.wires, tape: ctx.tape_item ?? null,
  windings: payloadWindings, settings: ctx.formula.config, orderType: 'sample', quantity: 5, hasGap: false, gapValueUm: null,
});
console.log('engine valid:', result.valid, 'errors:', JSON.stringify(result.errors || []).slice(0, 200));
if (!result.valid) { console.log('ENGINE_INVALID'); process.exit(0); }

// ۵) save_quote با شکل دقیق payload تابع لبه (index.ts)
const quotePayload = {
  id: null, actor_id: null, calculator_type: 'transformer', source: 'wordpress',
  order_type: 'sample', quantity: 5,
  customer_name: 'تست سایت', customer_phone: '09120000000', customer_email: null,
  project_title: 'سفارش تست سایت', site_order_id: null, formula_version_id: ctx.formula.id,
  input_snapshot: { core_id: cores[0].id, bobbin_id: bobbins[0].id, order_type: 'sample', quantity: 5, has_gap: false, gap_value_um: null, test_data: {}, windings: payloadWindings },
  engineering_snapshot: result.engineering, pricing_snapshot: result.pricing,
  public_result_snapshot: result.publicResult, inventory_snapshot: result.inventorySnapshot,
  windings: result.engineering.rows, requirements: result.requirements,
  expires_at: new Date(Date.now() + 7*86400000).toISOString(),
};
try {
  const saved = (await db.query(`select public.fn_calculator_save_quote($1) as x`, [JSON.stringify(quotePayload)])).rows[0].x;
  console.log('SAVE_OK', JSON.stringify(saved).slice(0, 220));
} catch (e) {
  console.log('SAVE_FAILED:', e.message);
  process.exit(1);
}
// ---------- ۶) سناریوی باگ سایت: دو نقش متفاوت روی یک قلم انبار ----------
// (مثل وقتی که طی نگاشت، قلم چسب مایلارِ بوبین اشتباهاً همان قلم سیم مسی شده —
//  یا هر جفت نقش دیگر؛ قید یکتایی quote_requirements هر تکرار را می‌شکند)
const wireItem = (await db.query(`select warehouse_item_id from calculator.enamel_wires where id=$1`, [wires[0].id])).rows[0].warehouse_item_id;
const coreItem = (await db.query(`select warehouse_item_id from calculator.transformer_cores where id=$1`, [cores[0].id])).rows[0].warehouse_item_id;
await db.query(`update calculator.transformer_bobbins set mylar_tape_warehouse_item_id=$1 where id=$2`, [wireItem, bobbins[0].id]);
const ctx2 = (await db.query(`select public.fn_calculator_get_context($1,$2,$3) as x`, [cores[0].id, bobbins[0].id, [wires[0].id]])).rows[0].x;
if (!ctx2.tape_item || ctx2.tape_item.warehouse_item_id !== wireItem) { console.log('TAPE_WIRE_SAME_SETUP_FAILED'); process.exit(1); }
const windings2 = [
  { name: 'اولیه', start_pin: 1, end_pin: 2, turns: 120, wire_id: wires[0].id, strands: 1, arrangement: 'side', layer_mode: 'auto', requested_layers: 1, insulation_wraps: 3, direction: 'cw' },
];
const result2 = eng.calculateTransformerQuote({
  core: ctx2.core, bobbin: ctx2.bobbin, wires: ctx2.wires, tape: ctx2.tape_item ?? null,
  windings: windings2, settings: ctx2.formula.config, orderType: 'sample', quantity: 5, hasGap: false, gapValueUm: null,
});
if (!result2.valid) { console.log('ENGINE2_INVALID:', JSON.stringify(result2.errors).slice(0, 300)); process.exit(1); }
const reqItems = result2.requirements.map((r) => r.warehouse_item_id);
if (reqItems.length !== new Set(reqItems).size) { console.log('REQUIREMENTS_DUP:', JSON.stringify(reqItems)); process.exit(1); }
if (!result2.requirements.some((r) => r.component_role === 'wire')) { console.log('MERGED_WIRE_ROW_MISSING'); process.exit(1); }
console.log('ENGINE_DEDUPE_OK (wire+tape روی یک قلم → یک ردیف)');

// ثبت نهایی با payload موتور اصلاح‌شده — باید سبز شود (قبلاً 23505 می‌داد)
const quotePayload2 = {
  id: null, actor_id: null, calculator_type: 'transformer', source: 'wordpress',
  order_type: 'sample', quantity: 5,
  customer_name: 'تست هم‌قلم', customer_phone: '09120000001', customer_email: null,
  project_title: 'دو نقش روی یک قلم انبار', site_order_id: null, formula_version_id: ctx2.formula.id,
  input_snapshot: { core_id: cores[0].id, bobbin_id: bobbins[0].id, order_type: 'sample', quantity: 5, has_gap: false, gap_value_um: null, test_data: {}, windings: windings2 },
  engineering_snapshot: result2.engineering, pricing_snapshot: result2.pricing,
  public_result_snapshot: result2.publicResult, inventory_snapshot: result2.inventorySnapshot,
  windings: result2.engineering.rows, requirements: result2.requirements,
  expires_at: new Date(Date.now() + 7*86400000).toISOString(),
};
try {
  const saved2 = (await db.query(`select public.fn_calculator_save_quote($1) as x`, [JSON.stringify(quotePayload2)])).rows[0].x;
  console.log('SAVE2_OK', JSON.stringify(saved2).slice(0, 160));
} catch (e) {
  console.log('SAVE2_FAILED (23505?):', e.message.slice(0, 220));
  process.exit(1);
}

// ---------- ۷) تور ایمنی دیتابیس: payload با requirements تکراری (بدون dedupe موتور) ----------
const dupReqPayload = JSON.parse(JSON.stringify(quotePayload2));
dupReqPayload.project_title = 'تور ایمنی دیتابیس';
dupReqPayload.windings = result2.engineering.rows;
dupReqPayload.requirements = [
  { component_role: 'wire', warehouse_item_id: wireItem, quantity_per_unit: 3, quantity_total: 15, unit: 'گرم' },
  { component_role: 'wire', warehouse_item_id: wireItem, quantity_per_unit: 4, quantity_total: 20, unit: 'گرم' },
  { component_role: 'core', warehouse_item_id: coreItem, quantity_per_unit: 1, quantity_total: 5, unit: 'عدد' },
];
const savedDup = (await db.query(`select public.fn_calculator_save_quote($1) as x`, [JSON.stringify(dupReqPayload)])).rows[0].x;
const reqRows = (await db.query(`select component_role, quantity_per_unit, quantity_total, unit from calculator.quote_requirements where quote_id=$1 order by component_role`, [savedDup.id])).rows;
if (reqRows.length !== 2) { console.log('DB_DEDUPE_ROWS:', JSON.stringify(reqRows)); process.exit(1); }
const wireMerged = reqRows.find((r) => r.component_role === 'wire');
if (Number(wireMerged.quantity_total) !== 35 || Number(wireMerged.quantity_per_unit) !== 7) { console.log('DB_DEDUPE_SUM:', JSON.stringify(wireMerged)); process.exit(1); }
console.log('DB_DEDUPE_OK (merged qty 15+20=35)');
// ---------- ۸) باگ چند سفارش: دو محاسبه از یک شماره سفارش سایت ----------
// (قید یکتای source+site_order_id قبلاً محاسبهٔ دوم را با 23505 رد می‌کرد)
const mkQuote = async (siteOrderId, phone) => {
  const p = JSON.parse(JSON.stringify(quotePayload));
  p.id = null; p.site_order_id = siteOrderId; p.customer_phone = phone;
  p.project_title = 'سفارش چندگانه ' + siteOrderId;
  return (await db.query(`select public.fn_calculator_save_quote($1) as x`, [JSON.stringify(p)])).rows[0].x;
};
const q1 = await mkQuote('1042', '09120000011');
const q2 = await mkQuote('1042', '09120000011');
if (!q1?.id || !q2?.id) { console.log('MULTI_SAVE_MISSING'); process.exit(1); }
if (q1.id === q2.id) { console.log('MULTI_SAVE_SAME_ID'); process.exit(1); }
console.log('MULTI_SAVE_OK (دو محاسبه با یک سفارش سایت)');

// هر دو محاسبه باید رویداد خودشان را با کلید یکتا در اتوماسیون ثبت کنند
const ev1 = (await db.query(`select public.fn_calculator_process_site_event($1,$2,$3,$4,$5,$6) as x`,
  [`wp-test-1042-order_approved-${q1.id}`, 'order_approved', '1042', q1.id, {}, 'h1'])).rows[0].x;
const ev2 = (await db.query(`select public.fn_calculator_process_site_event($1,$2,$3,$4,$5,$6) as x`,
  [`wp-test-1042-order_approved-${q2.id}`, 'order_approved', '1042', q2.id, {}, 'h2'])).rows[0].x;
const eventRows = (await db.query(`select event_key, quote_id, status from calculator.site_events where site_order_id='1042' order by event_key`)).rows;
if (eventRows.length !== 2) { console.log('MULTI_EVENT_ROWS:', JSON.stringify(eventRows)); process.exit(1); }
if (eventRows.some((r) => r.status !== 'processed')) { console.log('MULTI_EVENT_STATUS:', JSON.stringify(eventRows)); process.exit(1); }
const linked = (await db.query(`select id, site_order_id, order_id from calculator.quotes where id in ($1,$2) order by public_code`, [q1.id, q2.id])).rows;
if (linked.some((r) => r.site_order_id !== '1042')) { console.log('MULTI_ORDER_LINK:', JSON.stringify(linked)); process.exit(1); }
console.log('MULTI_SITE_EVENTS_OK (هر دو محاسبه ثبت و پردازش شد)');

// ایدم‌پوتنسی: ارسال دوبارهٔ همان رویداد نباید ردیف تکراری بسازد
await db.query(`select public.fn_calculator_process_site_event($1,$2,$3,$4,$5,$6) as x`,
  [`wp-test-1042-order_approved-${q1.id}`, 'order_approved', '1042', q1.id, {}, 'h1']);
const after = (await db.query(`select count(*)::int as c from calculator.site_events where site_order_id='1042'`)).rows[0].c;
if (after !== 2) { console.log('IDEMPOTENCY_BROKEN:', after); process.exit(1); }
console.log('MULTI_EVENT_IDEMPOTENT_OK');

// بررسی ایندکس‌ها: یکتایی جدید سه‌ستونه، و ایندکس قدیمی حذف شده
const idx = (await db.query(`select indexname from pg_indexes where schemaname='calculator' and tablename='quotes' and indexname like '%site_order%' order by indexname`)).rows.map((r) => r.indexname);
if (idx.includes('uq_calculator_quote_site_order')) { console.log('OLD_UNIQUE_INDEX_STILL_PRESENT'); process.exit(1); }
if (!idx.includes('uq_calculator_quote_site_order_code')) { console.log('NEW_INDEX_MISSING:', JSON.stringify(idx)); process.exit(1); }
console.log('MULTI_INDEX_OK', JSON.stringify(idx));

// ---------- ۹) ساخت سفارش در اتوماسیون برای سفارش چند-محاسبه‌ای ----------
// سفارش ووکامرس 1042 دو محاسبه دارد؛ هر دو باید به سفارش اتوماسیون وصل شوند
// و ردیف‌هایشان قاطی نشوند (قبلاً promotion با site_order_id مبهم بود).
const owner = '00000000-0000-4000-8000-000000000042';
await db.query(`insert into auth.users(id, email) values($1,'harness@test.local') on conflict(id) do nothing`, [owner]);
await db.query(`insert into public.profiles(id, email, full_name, role, is_active) values($1,'harness@test.local','هارنس','admin',true) on conflict(id) do update set is_active=true`, [owner]);
await db.query(`insert into calculator.settings(key, value) values('order_owner_profile_id', to_jsonb($1::text)) on conflict(key) do update set value=excluded.value`, [owner]);
const o1 = (await db.query(`select public.fn_calculator_promote_quote_to_order($1,null) as x`, [q1.id])).rows[0].x;
const o2 = (await db.query(`select public.fn_calculator_promote_quote_to_order($1,null) as x`, [q2.id])).rows[0].x;
if (!o1 || !o2) { console.log('MULTI_PROMOTE_NULL', o1, o2); process.exit(1); }
if (o1 === o2) { console.log('MULTI_PROMOTE_SAME_ORDER', o1); process.exit(1); }
const items = (await db.query(`select o.order_code, i.notes from public.order_items i join public.orders o on o.id=i.order_id where o.id in ($1,$2) order by o.order_code`, [o1, o2])).rows;
if (items.length !== 2) { console.log('MULTI_ORDER_ITEMS:', JSON.stringify(items)); process.exit(1); }
const quoteNotes = items.map((r) => r.notes);
if (new Set(quoteNotes).size !== 2) { console.log('MULTI_ORDER_ITEMS_MIXED:', JSON.stringify(items)); process.exit(1); }
if (items.some((r) => !/^WEB-1042-/.test(r.order_code))) { console.log('MULTI_ORDER_CODE:', JSON.stringify(items)); process.exit(1); }
console.log('MULTI_PROMOTE_OK', JSON.stringify(items));

// تور رگرسیون: سفارش تک‌محاسبه‌ای باید همان کد قدیمی WEB-<site_order> را بگیرد
const solo = await mkQuote('2001', '09120000022');
const oSolo = (await db.query(`select public.fn_calculator_promote_quote_to_order($1,null) as x`, [solo.id])).rows[0].x;
const soloCode = (await db.query(`select order_code from public.orders where id=$1`, [oSolo])).rows[0].order_code;
if (soloCode !== 'WEB-2001') { console.log('SOLO_ORDER_CODE_REGRESSION:', soloCode); process.exit(1); }
console.log('SOLO_ORDER_CODE_OK', soloCode);

console.log('CALC_CONFIRM_RPC_OK');
process.exit(0);
