import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { calculateTransformerGeometry, calculateTransformerQuote, calculateBoardEstimate, CALCULATOR_ENGINE_VERSION } from '../supabase/functions/_shared/calculator-engine.js';
import { buildPinDiagramSvg, buildWindowFillSvg, countWindingBands } from '../src/modules/calculator/calculatorVisuals.js';
import { shouldPersistTransformerAction, transformerActionPolicy } from '../supabase/functions/_shared/calculator-policy.js';
import { buildTransformerReportHtml } from '../src/modules/calculator/calculatorReports.js';
import { buildReportFixture } from './calculator-report-fixture.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const core = { id: 'core-1', model_code: 'EE25/10/5', warehouse_item_id: 'wh-core', current_cost_rial: 120000, current_sale_rial: 160000, current_qty: 1000, available_qty: 1000, unit: 'عدد', assembly_time_seconds: 45 };
const bobbin = { id: 'bobbin-1', core_id: 'core-1', pins_left: 5, pins_right: 5, mount_orientation: 'افقی', window_width_mm: 11, window_height_mm: 5.2, mean_turn_length_mm: 32, warehouse_item_id: 'wh-bobbin', current_cost_rial: 50000, current_sale_rial: 70000, current_qty: 1000, available_qty: 1000, unit: 'عدد' };
const wires = [
  { id: 'wire-03', diameter_mm: 0.3, awg: 28, warehouse_item_id: 'wh-wire-03', current_cost_rial: 35000, current_sale_rial: 35000, current_qty: 100000, available_qty: 100000, unit: 'گرم' },
  { id: 'wire-05', diameter_mm: 0.5, awg: 24, warehouse_item_id: 'wh-wire-05', current_cost_rial: 35000, current_sale_rial: 35000, current_qty: 100000, available_qty: 100000, unit: 'گرم' },
];
const windings = [
  { name: 'اولیه', start_pin: 1, end_pin: 2, turns: 100, wire_id: 'wire-03', strands: 1, arrangement: 'side', layer_mode: 'auto', requested_layers: 1, direction: 'cw' },
  { name: 'ثانویه', start_pin: 3, end_pin: 4, turns: 20, wire_id: 'wire-05', strands: 1, arrangement: 'side', layer_mode: 'auto', requested_layers: 1, direction: 'ccw' },
];
const settings = {
  packing_factor: 0.40,
  inter_winding_insulation_mm: 0.05,
  insulation_wraps_per_layer: 3,
  mylar_tape_roll_length_m: 66,
  finishing_tape_wraps: 3,
  core_tape_wraps: 2,
  profit_percent: 30,
  sample_multiplier: 2,
  sample_setup_rial: 5000000,
  winding_speed_turns_per_minute: 120,
  setup_minutes_per_winding: 0,
  labor_hour_rial: 60000,
  overhead_percent: 0,
  solder_cost_rial: 0,
  varnish_cost_rial: 0,
  test_cost_rial: 0,
  packaging_cost_rial: 0,
  gap_cost_rial: 0,
  copper_density_g_cm3: 8.96,
  minimum_production_quantity: 100,
  maximum_sample_quantity: 99,
  price_rounding_rial: 10000,
};

assert.equal(CALCULATOR_ENGINE_VERSION, 'calculator-engine-1.4.2');
{
  const wrapped = calculateTransformerGeometry({ core, bobbin, wires, windings: windings.map((row, index) => ({ ...row, insulation_wraps: index === 0 ? 1 : 0 })), settings, orderType: 'sample', quantity: 1 });
  assert.equal(wrapped.rows[0].insulation_wraps, 1, 'row override stored on the engineering row');
  assert.equal(wrapped.rows[0].winding_insulation_mm, 0.05, 'single wrap = one tape thickness per winding');
  assert.equal(wrapped.rows[1].insulation_wraps, 0, 'zero wraps allowed for a winding');
  assert.equal(wrapped.rows[1].winding_insulation_mm, 0, 'zero wraps means no winding insulation band');
  const defaultRun = calculateTransformerGeometry({ core, bobbin, wires, windings, settings, orderType: 'sample', quantity: 1 });
  assert.equal(defaultRun.rows[0].insulation_wraps, 3, 'rows without the field fall back to the formula default');
  assert.ok(wrapped.rows[0].build_mm < defaultRun.rows[0].build_mm, 'fewer wraps shrink the winding build');
}
assert.equal(shouldPersistTransformerAction('preview_transformer_fill'), false, 'live fill must never persist');
assert.equal(shouldPersistTransformerAction('preview_transformer'), false, 'internal preview must never persist');
assert.equal(shouldPersistTransformerAction('public_quote_preview'), false, 'public preview must never persist');
assert.equal(shouldPersistTransformerAction('confirm_transformer'), true, 'internal confirmation persists');
assert.equal(shouldPersistTransformerAction('public_quote_confirm'), true, 'public confirmation persists');
assert.equal(shouldPersistTransformerAction('calculate_transformer'), true, 'legacy internal action remains compatible');
assert.equal(transformerActionPolicy('unknown_action'), null);
const geometry = calculateTransformerGeometry({ core, bobbin, wires, windings, settings, orderType: 'sample', quantity: 1 });
assert.equal(geometry.rows.length, windings.length, 'one engineering row per winding');
assert.ok(geometry.rows.every((row) => row.calculated_layers >= 1));
assert.ok(geometry.rows.every((row) => row.window_share_percent > 0));
assert.ok(geometry.rows.every((row) => row.weight_g > 0));
assert.ok(geometry.copper_weight_per_unit_g > 0);
assert.ok(geometry.wire_usage.every((row) => row.required_g > 0 && row.available_g >= row.required_g));
assert.ok(geometry.area_percent > 0 && geometry.radial_percent > 0);
assert.equal(geometry.rows[0].turns_per_layer, 36, 'outer enamel diameter drives physical turns per layer');
assert.equal(geometry.rows[0].calculated_layers, 3);
assert.equal(geometry.rows[0].build_mm, 1.05, 'build = 3 x 0.3mm copper layers + one 3x0.05mm winding insulation band (per-winding tape, engine 1.4.0)');
assert.equal(geometry.rows[0].winding_insulation_mm, 0.15, 'insulation wraps per winding = 3 x 0.05mm');
assert.equal(geometry.rows[1].separator_before_mm, 0, 'the previous layer tape wraps act as the inter-winding separator');
assert.equal(geometry.rows[1].build_mm, 0.65);
assert.equal(geometry.total_build_mm, 1.7);
assert.equal(geometry.total_length_m, 4.271027);
assert.equal(geometry.copper_weight_per_unit_g, 3.609577);
assert.equal(geometry.area_percent, 24.9923);
assert.equal(geometry.radial_percent, 32.6923);
assert.equal(geometry.occupancy_percent, 32.6923, 'migration 158 full-window denominator + migration 160 per-winding insulation band');
assert.equal(geometry.mylar_tape_length_per_unit_m, 0.369053, 'per-winding insulation bands + finishing wraps are metered (engine 1.4.0)');
assert.equal(geometry.finishing_tape_length_per_unit_m, 0.128987);
assert.equal(geometry.mylar_tape_rolls_needed, 1, 'a 66m roll covers the whole order');
assert.equal(geometry.core_tape_length_per_unit_m, 0, 'core without center_leg_mm contributes zero core wraps (test core has no center leg)');

const fillSvg = buildWindowFillSvg(bobbin, geometry);
assert.equal(countWindingBands(fillSvg), windings.length, 'image 1 must have exactly one colored band per winding');
assert.equal((fillSvg.match(/class="insulation-separator"/g) || []).length, windings.length - 1, 'one clearly visible separator between winding bands');
const windingRects = [...fillSvg.matchAll(/<rect class="winding-band"[^>]*>/g)].map((match) => match[0]);
assert.equal(windingRects.length, windings.length);
assert.ok(windingRects.every((rect) => !/stroke=/.test(rect)), 'winding bands have no white/internal stroke');
assert.doesNotMatch(fillSvg, /<pattern|stroke="#fff|stroke="#ffffff|stroke="white/i, 'image 1 contains no internal white texture');
const separatorHeights = [...fillSvg.matchAll(/class="insulation-separator"[^>]*height="([0-9.]+)"/g)].map((match) => Number(match[1]));
assert.ok(separatorHeights.every((height) => height >= 6), 'visual insulation separator is intentionally thicker and readable');
const heights = [...fillSvg.matchAll(/class="winding-band"[^>]*height="([0-9.]+)"/g)].map((match) => Number(match[1]));
const visualRatio = heights[0] / heights[1];
const shareRatio = geometry.rows[0].build_mm / geometry.rows[1].build_mm;
assert.ok(Math.abs(visualRatio - shareRatio) < 0.02, 'band height is proportional to physical winding build');
const overfillSvg = buildWindowFillSvg(bobbin, {
  ...geometry,
  total_build_mm: 10,
  radial_percent: 192.3077,
  occupancy_percent: 192.3077,
  rows: [{ ...geometry.rows[0], build_mm: 10, allocated_build_mm: 10, separator_before_mm: 0 }],
});
const overfillHeight = Number(overfillSvg.match(/class="winding-band"[^>]*height="([0-9.]+)"/)?.[1]);
assert.equal(overfillHeight, 278, 'overfill drawing saturates the complete window instead of shrinking');
assert.match(overfillSvg, /class="overfill-boundary"/);

const pinSvg = buildPinDiagramSvg(bobbin, geometry);
assert.match(pinSvg, /نمای بالا/);
assert.doesNotMatch(pinSvg, /From the bottom view|نمای پایین/);
assert.doesNotMatch(pinSvg, /Winding Specification/);

const mylarTape = { id: 'tape-12', model_code: 'چسب دوازده 12mm', warehouse_item_id: 'wh-tape-12', warehouse_code: 'TAPE-12', unit: 'متر', current_cost_rial: 25000, current_sale_rial: 25000, current_qty: 500, available_qty: 500 };

const sample = calculateTransformerQuote({ core, bobbin, wires, tape: mylarTape, windings, settings, orderType: 'sample', quantity: 1 });
assert.equal(sample.valid, true);
assert.equal(sample.pricing.unit_sale_rial, sample.pricing.regular_unit_sale_rial * 2);
assert.equal(sample.pricing.setup_fee_rial, 5000000);
assert.equal(sample.pricing.wire_cost_lines.length, 2, 'pricing snapshot includes one auditable line per used wire');
assert.equal(sample.pricing.operation_breakdown.length, 4, 'operation costs remain individually reportable');
assert.ok(Math.abs(sample.pricing.profit_amount_rial - (sample.pricing.regular_unit_sale_rial - sample.pricing.total_cost_rial)) < 0.001);
assert.equal(sample.pricing.sample_surcharge_rial, sample.pricing.unit_sale_rial - sample.pricing.regular_unit_sale_rial);
assert.equal(sample.pricing.quantity, 1);
assert.equal(sample.requirements.find((row) => row.component_role === 'core').quantity_per_unit, 1);
assert.equal(sample.requirements.find((row) => row.component_role === 'bobbin').quantity_per_unit, 1);
assert.equal(sample.requirements.find((row) => row.component_role === 'core').label, core.model_code);
assert.ok(sample.inventorySnapshot.every((row) => row.label), 'inventory snapshot keeps clean report labels');
assert.ok(sample.requirements.filter((row) => row.component_role === 'wire').every((row) => row.unit === 'گرم'), 'all wire inventory requirements use grams');
assert.ok(Math.abs(sample.requirements.filter((row) => row.component_role === 'wire').reduce((sum, row) => sum + row.quantity_per_unit, 0) - sample.engineering.copper_weight_per_unit_g) < 0.00001, 'wire requirement grams match engineering copper weight');
assert.equal(sample.requirements.some((row) => /terminal|lug/i.test(row.component_role)), false, 'terminal/lug is not in BOM');
const noTape = calculateTransformerQuote({ core, bobbin, wires, windings, settings, orderType: 'sample', quantity: 1 });
assert.ok(noTape.errors.some((error) => error.code === 'TAPE_ITEM_MISSING'), 'migration 158: a missing tape item is a hard error, never a silent zero');
assert.equal(noTape.valid, false);
assert.equal(noTape.requirements.some((row) => row.component_role === 'tape'), false);

const withMaterials = calculateTransformerQuote({ core, bobbin, wires, tape: mylarTape, windings, settings, orderType: 'sample', quantity: 1 });
assert.equal(withMaterials.valid, true);
const tapeRow = withMaterials.requirements.find((row) => row.component_role === 'tape');
assert.ok(tapeRow, 'metered mylar tape becomes the single tape BOM row (layers + finishing + core)');
assert.equal(tapeRow.unit, 'متر');
const totalTapePerUnit = withMaterials.engineering.mylar_tape_length_per_unit_m + withMaterials.engineering.core_tape_length_per_unit_m;
assert.ok(Math.abs(tapeRow.quantity_per_unit - totalTapePerUnit) < 0.000001, 'tape row includes core wraps');
assert.ok(Math.abs(withMaterials.pricing.tape_cost_rial - totalTapePerUnit * 25000) < 0.01, 'tape price = consumed meters x meter price');
const rollTape = { ...mylarTape, unit: 'عدد', current_cost_rial: 1650000, current_sale_rial: 1650000 };
const rollPriced = calculateTransformerQuote({ core, bobbin, wires, tape: rollTape, windings, settings, orderType: 'sample', quantity: 1 });
assert.equal(rollPriced.pricing.tape_price_basis, 'per_roll', 'a non-meter tape item is priced per roll');
assert.ok(Math.abs(rollPriced.pricing.tape_price_per_meter_rial - 1650000 / 66) < 0.5, 'per-meter price = roll price / 66');
assert.ok(Math.abs(rollPriced.pricing.tape_cost_rial - totalTapePerUnit * (1650000 / 66)) < 0.5, 'roll-priced tape cost = meters x (roll price / roll length)');
assert.ok(Math.abs(withMaterials.pricing.direct_cost_rial - (noTape.pricing.direct_cost_rial + withMaterials.pricing.tape_cost_rial)) < 0.01, 'tape extends the per-unit direct cost');
assert.ok(Math.abs(withMaterials.pricing.total_sale_rial - noTape.pricing.total_sale_rial) > 0, 'tape affects the sale price');

const wrongTapeUnit = calculateTransformerQuote({ core, bobbin, wires, tape: { ...mylarTape, unit: 'عدد' }, windings, settings, orderType: 'sample', quantity: 1 });

const copperOverride = calculateTransformerQuote({ core, bobbin, wires, tape: mylarTape, windings, settings: { ...settings, copper_price_per_g_rial: 40000 }, orderType: 'sample', quantity: 1 });
assert.ok(copperOverride.valid);
assert.ok(copperOverride.pricing.wire_cost_lines.every((line) => line.unit_cost_rial_per_g === 35000 && line.unit_cost_source === 'warehouse_sale'), 'migration 158: formula copper gram price overrides every wire line');
assert.equal(copperOverride.pricing.wire_cost_rial, sample.pricing.wire_cost_rial, 'legacy copper override does not replace sale price');
const tinMetered = calculateTransformerQuote({ core, bobbin, wires, tape: mylarTape, windings, settings: { ...settings, tin_grams_per_transformer: 8, tin_price_per_g_rial: 25000, solder_cost_rial: 999999 }, orderType: 'sample', quantity: 1 });
const solderRow = tinMetered.pricing.operation_breakdown.find((row) => row.key === 'solder_cost_rial');
assert.equal(solderRow.amount_rial, 200000, 'migration 158: tin = grams per transformer × gram price beats the flat fallback');
assert.match(solderRow.label, /گرم/, 'metered solder row explains its basis');
const tinFlat = calculateTransformerQuote({ core, bobbin, wires, tape: mylarTape, windings, settings: { ...settings, tin_grams_per_transformer: 0, tin_price_per_g_rial: 25000, solder_cost_rial: 15000 }, orderType: 'sample', quantity: 1 });
assert.equal(tinFlat.pricing.operation_breakdown.find((row) => row.key === 'solder_cost_rial').amount_rial, 15000, 'flat solder fallback when grams are zero');
assert.ok(!wrongTapeUnit.errors.some((error) => error.code === 'TAPE_UNIT_INVALID'), 'tape unit guard removed per user directive');


const production = calculateTransformerQuote({ core, bobbin, wires, tape: mylarTape, windings, settings, orderType: 'production', quantity: 100 });
assert.equal(production.valid, true);
assert.equal(production.pricing.unit_sale_rial, production.pricing.regular_unit_sale_rial);
assert.equal(production.pricing.setup_fee_rial, 0);
assert.equal(production.requirements.find((row) => row.component_role === 'core').quantity_total, 100);

const tooSmall = calculateTransformerGeometry({ core, bobbin, wires, windings, settings, orderType: 'production', quantity: 99 });
assert.ok(tooSmall.errors.some((error) => error.code === 'MIN_PRODUCTION_QUANTITY'));
const unmapped = calculateTransformerQuote({ core: { ...core, warehouse_item_id: null }, bobbin, wires, windings, settings, orderType: 'sample', quantity: 1 });
assert.ok(unmapped.errors.some((error) => error.code === 'CORE_WAREHOUSE_UNMAPPED'));
const wrongWireUnit = calculateTransformerQuote({ core, bobbin, wires: wires.map((wire) => ({ ...wire, unit: 'کیلوگرم' })), windings, settings, orderType: 'sample', quantity: 1 });
assert.ok(wrongWireUnit.errors.some((error) => error.code === 'WIRE_UNIT_INVALID'), 'wire inventory unit must be grams');

const reportFixture = buildReportFixture();
const customerReport = buildTransformerReportHtml({ ...reportFixture, kind: 'customer', logoUrl: '/assets/aryaman-report-logo.png' });
const staffReport = buildTransformerReportHtml({ ...reportFixture, kind: 'internal', logoUrl: '/assets/aryaman-report-logo.png' });
const customerPlain = buildTransformerReportHtml({ ...reportFixture, kind: 'customer', testData: undefined, logoUrl: '' });
assert.match(customerReport, /Switching Transformer Datasheet/, 'customer output is the AM5-style English datasheet');
assert.match(customerReport, /Document ID: <b>AMS7<\/b>/, 'document id comes from the AMS number');
assert.match(customerReport, /Basic Information/);
assert.match(customerReport, /Core Specifications/);
assert.match(customerReport, /Winding Specification/);
assert.match(customerReport, /Order Summary/);
assert.match(customerReport, /Insulation/);
assert.match(customerReport, /print-color-adjust/, 'colors survive printing');
assert.doesNotMatch(customerReport, /window\.print\(\),300/, 'report no longer auto-prints on load');
assert.match(customerReport, /ds-diagrams{display:grid;grid-template-columns:1fr 1fr/, 'figure boxes are equal width');
assert.match(customerReport, /\.ds-diagram{[^}]*height:72mm/, 'figure boxes share one fixed height');
assert.match(customerReport, /ds-legend/, 'layer legend is printed inside the fill figure');
assert.match(customerReport, /ds-cap/, 'figures carry explanatory captions');
assert.match(customerReport, /Insulation strip between windings/, 'legend explains the gold insulation strip');
assert.match(customerReport, /class="ds-opt"/, 'optional sections print highlighted');
assert.match(customerReport, /Transformer Diagrams/);
assert.match(customerReport, /Inductance/, 'optional inductance section appears when the customer filled it');
assert.match(customerReport, /Electrical Test/);
assert.doesNotMatch(customerPlain, /Inductance|Electrical Test/, 'optional sections disappear when nothing is filled');
assert.doesNotMatch(customerPlain, /class="ds-opt"/, 'no highlight boxes without optional data');
assert.doesNotMatch(customerReport, /بهای تمام‌شده|جدول محاسبات قیمت|قلم مصرفی|نیاز سفارش/, 'customer datasheet carries no cost or inventory tables');
assert.match(staffReport, /Switching Transformer Datasheet/, 'staff page 1 shares the customer datasheet');
assert.match(staffReport, /جدول محاسبات قیمت/, 'staff page 2 keeps the confidential cost table');
assert.match(staffReport, /پارامترهای محاسبه و تولید/);
assert.match(staffReport, /چک‌لیست کنترل کیفیت/);
assert.match(staffReport, /چسب مایلار/, 'staff cost table includes metered mylar tape');
assert.match(staffReport, /calculator-engine-1\.4\.2/, 'staff PDF reports the live engine version, not a stale constant');
assert.doesNotMatch(staffReport, /چسب هسته/, 'core glue label is fully removed from reports');
assert.match(staffReport, /insulation_per_winding_mm|عایق هر سیم‌پیچ/, 'staff parameters include per-winding insulation');
assert.equal((customerReport.match(/class="page(?: [^"]*)?"/g) || []).length, 1, 'customer datasheet is exactly one page');
assert.equal((staffReport.match(/class="page(?: [^"]*)?"/g) || []).length, 2, 'staff PDF is the datasheet plus one confidential page');
assert.match(customerReport, /@font-face[\s\S]*Aryaman Vazirmatn[\s\S]*vazirmatn-v16-arabic-wght-normal\.woff2/, 'customer PDF embeds the versioned local site font contract');
assert.match(staffReport, /font-family:"Aryaman Vazirmatn"/, 'staff PDF uses the same high-quality font as the site');
assert.ok(fs.existsSync(path.join(root, 'public/assets/fonts/vazirmatn/vazirmatn-v16-arabic-wght-normal.woff2')));
assert.ok(fs.existsSync(path.join(root, 'public/assets/fonts/vazirmatn/vazirmatn-v16-latin-wght-normal.woff2')));
const globalStyles = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
assert.match(globalStyles, /@font-face[\s\S]*Aryaman Vazirmatn/);
assert.doesNotMatch(globalStyles, /fonts\.googleapis\.com/, 'site typography is local and does not depend on Google Fonts');

const migration = fs.readFileSync(path.join(root, 'supabase/migrations/123_calculator_center_integration.sql'), 'utf8');
assert.match(migration, /'public_quote_enabled','false'::jsonb/);
assert.match(migration, /alter table public\.order_inventory_reservations/);
assert.match(migration, /create or replace function public\.fn_reserve_order_inventory/);
assert.match(migration, /order by wi\.id for update/);
assert.match(migration, /calculator_quote_id/);
assert.match(migration, /fn_calculator_consume_quote/);
assert.match(migration, /warehouse_transaction_id/);
assert.match(migration, /insert into public\.warehouse_documents\(doc_number,type,status/);
assert.match(migration, /insert into public\.warehouse_document_lines/);
assert.match(migration, /'profit_percent',30/);
assert.match(migration, /fn_calculator_publish_transformer_formula/);
assert.match(migration, /calculator-engine-1\.1\.0/);
assert.match(migration, /واحد قلم انبار سیم باید گرم باشد/);
assert.match(migration, /'گرم','g','gr','gram','grams'/);
assert.doesNotMatch(migration, /واحد قلم انبار سیم باید کیلوگرم باشد/);
assert.match(migration, /fn_calculator_get_quote/);
assert.match(migration, /case when p_include_costs and v_admin then q\.pricing_snapshot else '\{\}'::jsonb end/);
assert.doesNotMatch(migration, /service_role[^\n]*['"][A-Za-z0-9._-]{40,}/i);
const migration124 = fs.readFileSync(path.join(root, 'supabase/migrations/124_calculator_reports_and_pricing_visibility.sql'), 'utf8');
assert.match(migration124, /show_internal_pricing_breakdown/);
assert.match(migration124, /v_admin or v_staff_breakdown/);
assert.match(migration124, /v_config-'show_internal_pricing_breakdown'/);
assert.match(migration124, /assembly_method/);
assert.match(migration124, /flange_length_mm/);
assert.doesNotMatch(migration124, /service_role[^\n]*['"][A-Za-z0-9._-]{40,}/i);
const migration139 = fs.readFileSync(path.join(root, 'supabase/migrations/139_calculator_tape_glue_materials.sql'), 'utf8');
assert.match(migration139, /check\(component_role in \('core','bobbin','wire','tape','glue','material'\)\)/);
assert.match(migration139, /mylar_tape_warehouse_item_id uuid references public\.warehouse_items/);
assert.match(migration139, /'calculator-engine-1\.2\.0'/);
assert.match(migration139, /insulation_wraps_per_layer/);
assert.match(migration139, /mylar_tape_roll_length_m/);
assert.match(migration139, /قلم انبار چسب\/نوار مایلار باید فعال و با واحد «متر» باشد/);
const migration149 = fs.readFileSync(path.join(root, 'supabase/migrations/149_calculator_tape_meter_only.sql'), 'utf8');
assert.match(migration149, /GLUE-CORE-EPXY/, 'migration 149 retires the gram glue item per user directive');
assert.match(migration149, /calculator\.mylar_tapes/, 'tape width catalog table');
assert.match(migration149, /4,5,7,8,9,10,11,12,14,15,17,18,20,25,30,35,40/, 'all user-requested widths are seeded');
assert.match(migration149, /fn_calculator_save_tape/, 'tape widths are linked to existing warehouse items like wires/cores');
const migration150 = fs.readFileSync(path.join(root, 'supabase/migrations/150_bridge_rest_grants.sql'), 'utf8');
assert.match(migration150, /grant select on public\.v_app_inventory_catalog to service_role/, 'bridge full-sync REST read for service_role');
assert.match(migration150, /grant select on public\.v_sales_stock_overview to service_role/, 'security_invoker chain: sales stock view');
assert.match(migration150, /grant select on public\.v_warehouse_current_stock to service_role/, 'security_invoker chain: current stock view');
assert.match(migration150, /grant select on public\.v_finance_item_last_sale to service_role/, 'security_invoker chain: finance view');
assert.match(migration150, /grant select on public\.warehouse_items to service_role/, 'bridge connection-test REST read for service_role');
const migration151 = fs.readFileSync(path.join(root, 'supabase/migrations/151_bobbin_warehouse_item_uniqueness.sql'), 'utf8');
assert.match(migration151, /drop constraint if exists transformer_bobbins_warehouse_item_id_key/, 'one warehouse item may map to multiple logical bobbins');
const migration152 = fs.readFileSync(path.join(root, 'supabase/migrations/152_tape_item_no_unit_guard.sql'), 'utf8');
assert.doesNotMatch(migration152, /قلم چسب بوبین باید فعال و با واحد «متر» باشد/, 'tape link accepts ANY active warehouse item per user directive');
assert.match(migration152, /where wi\.id=v_tape and wi\.is_active\n    \) end/, 'context tape_item has no unit filter');
assert.match(migration149, /'tapes'/, 'catalog payload exposes tapes');
const migration146 = fs.readFileSync(path.join(root, 'supabase/migrations/146_calculator_tape_glue_per_bobbin.sql'), 'utf8');
assert.doesNotMatch(migration146, /insert into public\.warehouse_items/i, 'migration 146 no longer creates warehouse items (user links existing ones)');
const migration158 = fs.readFileSync(path.join(root, 'supabase/migrations/158_transfer_ledger_and_copper_tin.sql'), 'utf8');
assert.match(migration158, /TR-DEST-/, 'migration 158 restores the destination receipt row of internal transfers');
assert.match(migration158, /p\.method = 'account_transfer' and p\.status = 'confirmed'/);
assert.match(migration158, /p\.transfer_to_bank_account_id = ba\.id/, 'account balances count both transfer sides');
assert.match(migration158, /calculator-engine-1\.3\.0/);
assert.match(migration158, /copper_price_per_g_rial/, 'formula exposes the copper gram price override');
assert.match(migration158, /tin_grams_per_transformer/, 'formula exposes metered tin grams');
assert.match(migration158, /tin_price_per_g_rial/, 'formula exposes the tin gram price');

assert.match(migration139, /'packing_factor',coalesce\(\(p_config->>'packing_factor'\)::numeric,0\.40\)/);
assert.match(migration139, /mylar_tape_warehouse_item_id',b\.mylar_tape_warehouse_item_id/);
assert.match(migration139, /mylar_tape_warehouse_item_id=excluded\.mylar_tape_warehouse_item_id/);
assert.doesNotMatch(migration139, /service_role[^\n]*['"][A-Za-z0-9._-]{40,}/i);
const migration140 = fs.readFileSync(path.join(root, 'supabase/migrations/140_calculator_ams_am_numbering_and_test_data.sql'), 'utf8');
assert.match(migration140, /ams_number_seq/);
assert.match(migration140, /am_number_seq/);
assert.match(migration140, /fn_calculator_convert_quote_to_am/);
const migration141 = fs.readFileSync(path.join(root, 'supabase/migrations/141_calculator_consumable_quick_add.sql'), 'utf8');
assert.match(migration141, /fn_calculator_save_consumable/, 'migration 141 adds the quick consumable creation function');
assert.match(migration141, /'متر'/, 'tape item unit is forced to meters server-side');
assert.match(migration141, /'گرم'/, 'glue item unit is forced to grams server-side');
assert.doesNotMatch(migration140, /fn_calculator_save_consumable/, '140 stays re-runnable without the consumable part');
assert.match(migration140, /تبدیل شماره سند به AM فقط با تأیید مدیر مجاز است/);
assert.match(migration140, /test_data jsonb not null default '\{\}'::jsonb/);
assert.match(migration140, /'ams_code',q\.ams_code/);
assert.match(migration140, /q\.ams_code,q\.am_code/);
assert.doesNotMatch(migration140, /service_role[^\n]*['"][A-Za-z0-9._-]{40,}/i);

const moduleSource = fs.readFileSync(path.join(root, 'src/modules/calculator/CalculatorModule.jsx'), 'utf8');
assert.match(moduleSource, /خروجی PDF مشتری/);
assert.match(moduleSource, /PDF داخلی کارکنان/);
assert.match(moduleSource, /SavedQuoteReportModal/);
assert.match(moduleSource, /showReports/);
assert.match(moduleSource, /\{bobbin\.pins_left\}\+\{bobbin\.pins_right\} پین · \{bobbin\.mount_orientation\}/);
assert.match(moduleSource, /اتصال هسته به انبار/);
assert.match(moduleSource, /واحد ثابت انبار/);
assert.match(moduleSource, /kind === 'wire' \? 'گرم' : kind === 'tape' \? 'متر' : 'عدد'/, 'new warehouse unit is meter for tapes');
assert.doesNotMatch(moduleSource, /<th>آرایش<\/th>/, 'arrangement column must be removed from winding UI');
assert.doesNotMatch(moduleSource, /Ø/, 'wire labels must use mm and parenthesized AWG without the diameter symbol');
assert.match(moduleSource, /mm\$\{awg \? ` \(AWG/);
assert.doesNotMatch(moduleSource, /sample_multiplier\s*:/, 'private formula config must not be bundled in the module');
assert.match(moduleSource, /درصد پرشدگی پنجره/);
assert.match(moduleSource, /aria-valuemin="1"[\s\S]*aria-valuemax="100"/);
assert.match(moduleSource, /خلاصه امکان ساخت، موجودی و قیمت نهایی/);
assert.match(moduleSource, /پرونده فنی، جدول‌ها و نقشه‌های پیش از تأیید/);
assert.match(moduleSource, /ریز محرمانه هزینه‌ها و قیمت‌گذاری/);
assert.match(moduleSource, /calc-result-category confidential/, 'internal pricing renders as a numbered site-theme card');
assert.match(moduleSource, /show_internal_pricing_breakdown/);
assert.match(moduleSource, /قلم پیش‌فرض نوار مایلار/, 'formula modal exposes the default tape item');
assert.match(moduleSource, /برای چسب فقط قلم با واحد «متر»/, 'tape compatibility message states meter unit');
assert.match(moduleSource, /کل انبار با جست‌وجو — فقط واحد «متر» قابل اتصال/, 'tape links against the full warehouse catalog like wires');
assert.doesNotMatch(moduleSource, /طول هر رول چسب/, 'secondary roll-length knob removed from settings UI');
const migration155 = fs.readFileSync(path.join(root, 'supabase/migrations/155_tape_any_item_and_settings_slim.sql'), 'utf8');
assert.match(migration155, /transaction_type\s*=\s*'issue'/, 'tape unit auto-fix never touches consumed items');
assert.doesNotMatch(migration155, /'mylar_tape_roll_length_m'/, 'roll length dropped from formula whitelist');
assert.match(migration155, /'core_tape_wraps',coalesce/, 'core tape wraps now persists (was silently dropped before)');
assert.doesNotMatch(moduleSource, /چسب هسته \(گرم\)/, 'gram glue field removed from formula settings');
assert.match(moduleSource, /دور چسب مایلار دور هسته/, 'core-wrap turns field replaces glue gram settings');
assert.match(moduleSource, /عرض چسب مایلار این بوبین/, 'bobbin links a tape WIDTH from the catalog, not a raw warehouse item');
assert.match(moduleSource, /نوار مایلار \(چسب ترانس\)/, 'catalog exposes the mylar tape width linking grid');
assert.match(moduleSource, /calc-wh-results/, 'live-search dropdown results');
assert.match(moduleSource, /calc-wh-row/, 'clickable result rows');
assert.doesNotMatch(moduleSource.match(/قلم انبار \(واحد باید[\s\S]{0,240}/)?.[0] || '', /<option value=""/, 'main link uses the searchable picker, not a bare select');
assert.match(moduleSource, /قلم انبار چسب این بوبین \(کل انبار با جست‌وجو\)/, 'bobbin tape picker searches the ENTIRE warehouse (any category/unit)');
assert.match(moduleSource, /const coreIssue = !core\.mapped/, 'core card shows the exact reason it is not ready');
assert.match(moduleSource, /const bobbinIssue = coreReady/, 'bobbin readiness reason surfaced');
assert.match(moduleSource, /calc-warehouse-search/, 'search box styles exist');
assert.match(moduleSource, /عرض جدید مایلار/, 'admin can add a custom tape width');
assert.match(moduleSource, /tape_id/, 'per-bobbin tape width selection via catalog');
assert.match(moduleSource, /mylar_tape_warehouse_item_id/);
assert.match(moduleSource, /insulation_wraps_per_layer/);
assert.match(moduleSource, /calc-test-data/, 'designer exposes the optional test-data block');
assert.match(moduleSource, /details className="calc-test-data" open/, 'optional test-data block is visible by default with a hide toggle');
assert.match(moduleSource, /createCalculatorConsumable/, 'designer can create metered tape items on the fly');
assert.match(moduleSource, /calc-consumable-add/, 'quick-add consumable button is present in the formula and bobbin forms');
assert.match(moduleSource, /\{ lang: 'en' \}/, 'print reports render the diagrams with English labels');
assert.match(moduleSource, /convertCalculatorQuoteToAm/, 'admin can convert AMS to AM');
assert.match(moduleSource, /stock-bg/, 'core/bobbin stock cards use green/red backgrounds');
assert.match(moduleSource, /docCode/, 'reports receive the AMS/AM document code');
assert.match(moduleSource, /component_role !== 'wire'/, 'wire stock is no longer displayed');
assert.match(moduleSource, /calc-select-stock/, 'core/bobbin stock chips sit right under the selects');
assert.match(moduleSource, /insulation_wraps: 3/, 'per-winding tape wraps default to three');
assert.match(moduleSource, /چسب هر لایه/, 'winding table exposes the tape-wraps column');
assert.match(moduleSource, /calc-final-zone/, 'final confirmation lives after section 2');
assert.match(moduleSource, /calc-confirm-totals/, 'confirm box shows quantity, unit price and total');
assert.match(moduleSource, /confirmError/, 'confirmation errors render inside the confirm box');
assert.match(moduleSource, /سفارش نمونه ترانس/);
assert.match(moduleSource, /سفارش تعداد/);
assert.match(moduleSource, /موجودی قابل رزرو/);
assert.match(moduleSource, /تأیید نهایی و ثبت سفارش/);
assert.match(moduleSource, /calculationSequence\.current \+= 1;[\s\S]*setResult\(null\)/, 'all input changes invalidate any prior result');
assert.match(moduleSource, /className="calc-winding-table[\s\S]*<\/tbody><\/table>[\s\S]{0,300}className="calc-winding-footer"/, 'add-winding control is after the winding table');
const reportSource = fs.readFileSync(path.join(root, 'src/modules/calculator/calculatorReports.js'), 'utf8');
assert.match(reportSource, /@page\{size:A4;margin:0\}/);
assert.match(reportSource, /ARYAMAN|aryaman-report-logo/);
assert.match(reportSource, /internal \? data\.pricing : null/, 'pricing is structurally excluded from customer reports');

const apiSource = fs.readFileSync(path.join(root, 'src/lib/calculatorApi.js'), 'utf8');
assert.match(apiSource, /preview_transformer_fill/);
assert.match(apiSource, /preview_transformer/);
assert.match(apiSource, /confirm_transformer/);

const appSource = fs.readFileSync(path.join(root, 'src/App.jsx'), 'utf8');
assert.match(appSource, /key: 'office'[\s\S]*key: 'calculator'[\s\S]*key: 'admin_users'/, 'calculator navigation follows office');
const calculatorCss = fs.readFileSync(path.join(root, 'src/modules/calculator/CalculatorModule.css'), 'utf8');
assert.match(calculatorCss, /\.calc-hero\{[^}]*max-width:1440px[^}]*border-radius:22px/);
assert.match(calculatorCss, /\.calc-live-fill/);
assert.match(calculatorCss, /\.calc-result-sections/);
assert.match(calculatorCss, /\.calc-confirm-box/);
assert.match(calculatorCss, /\.calc-result-category/);
assert.match(calculatorCss, /\.calc-confidential-pricing/);
assert.match(calculatorCss, /\.calc-setting-toggle/);
assert.match(calculatorCss, /font-size: clamp\(24px, 2\.3vw, 30px\)/);

const edgeSource = fs.readFileSync(path.join(root, 'supabase/functions/calculator-api/index.ts'), 'utf8');
assert.match(edgeSource, /window_width_mm: context\.bobbin\.window_width_mm/);
assert.match(edgeSource, /window_height_mm: context\.bobbin\.window_height_mm/);
const policySource = fs.readFileSync(path.join(root, 'supabase/functions/_shared/calculator-policy.js'), 'utf8');
assert.match(policySource, /preview_transformer_fill:[\s\S]*persist: false/);
assert.match(policySource, /preview_transformer:[\s\S]*persist: false/);
assert.match(policySource, /confirm_transformer:[\s\S]*persist: true/);
assert.match(edgeSource, /public_quote_preview/);
assert.match(edgeSource, /public_quote_confirm/);
assert.match(edgeSource, /if \(!result\.valid \|\| !shouldSave\) return/, 'preview exits before the save RPC');
assert.match(edgeSource, /assertConfirmationMetadata/);
assert.match(edgeSource, /safePublicEngineering/);
assert.doesNotMatch(edgeSource.match(/function safePublicEngineering[\s\S]*?\n}/)?.[0] || '', /pricing|cost|inventory|warehouse/i, 'public engineering response excludes sensitive pricing and inventory');
assert.match(edgeSource, /showPricingBreakdown = isAdmin \|\| Boolean/);
assert.match(edgeSource, /mylar_tape_warehouse_item_id/);
assert.doesNotMatch(edgeSource, /core_glue_warehouse_item_id/, 'edge no longer wires a gram glue item');
assert.match(edgeSource, /configuredTapeId && !context\.tape_item/, 'edge fails loudly when the configured formula default tape cannot resolve (mig-152 chain)');
assert.match(edgeSource, /sanitizeTestData/, 'edge sanitizes optional test data');
assert.match(edgeSource, /test_data: payload\.test_data/, 'edge stores the sanitized test data with the quote snapshot');
assert.match(edgeSource, /insulation_wraps/, 'edge forwards the per-winding tape wraps');
assert.match(edgeSource, /WP_SECRET_MISSING/, 'public errors carry diagnosis codes for the HMAC handshake');
assert.match(edgeSource, /86400/, 'HMAC timestamp window tolerates skewed host clocks (24h)');
assert.match(edgeSource, /wp_timestamp/, 'edge falls back to signed-body timestamp/eventId when X- headers are stripped');
const pluginSource = fs.readFileSync(path.join(root, 'wordpress/aryaman-calculator-connector/aryaman-calculator-connector.php'), 'utf8');
assert.match(pluginSource, /wp_timestamp/, 'plugin embeds timestamp/eventId in the signed body for header-stripping hosts');
assert.match(edgeSource, /pricing_breakdown_visible: showPricingBreakdown/);
const safeInventorySource = edgeSource.match(/function safePublicInventory[\s\S]*?\n}/)?.[0] || '';
assert.doesNotMatch(safeInventorySource, /available_qty|quantity_total|warehouse_item_id|cost/i, 'public inventory exposes status only, never raw stock or cost');

const plugin = fs.readFileSync(path.join(root, 'wordpress/aryaman-calculator-connector/aryaman-calculator-connector.php'), 'utf8');
assert.match(plugin, /hash_hmac\('sha256'/);
assert.match(plugin, /WORDPRESS_SHARED_SECRET/);
assert.doesNotMatch(plugin, /SUPABASE_SERVICE_ROLE_KEY|service_role\s*=/i);
assert.match(plugin, /payment_confirmed/);
assert.match(plugin, /order_cancelled/);
assert.match(plugin, /\/confirm/);
assert.match(plugin, /public_quote_preview/);
assert.match(plugin, /public_quote_confirm/);
const previewRouteSource = plugin.match(/public function quote_route[\s\S]*?public function confirm_route/)?.[0] || '';
assert.doesNotMatch(previewRouteSource, /set_transient|public_quote['"]/, 'public preview neither saves a cart snapshot nor calls the legacy saving action');
const pluginJs = fs.readFileSync(path.join(root, 'wordpress/aryaman-calculator-connector/assets/calculator.js'), 'utf8');
assert.match(pluginJs, /data-key="arrangement"/, 'site winding rows expose the side/bundle arrangement select (engine parity)');
assert.doesNotMatch(pluginJs, /Ø/, 'wire labels must use mm and parenthesized AWG without the diameter symbol');
assert.match(pluginJs, /mm\$\{wire\.awg \? ` \(AWG/);
assert.match(pluginJs, /mm\$\{wire\.awg/, 'wire unit hugs the number (0.15mm)');
assert.match(pluginJs, /config\.confirmUrl/);
assert.match(pluginJs, /درصد پرشدگی پنجره/);
assert.match(pluginJs, /خلاصه امکان ساخت، موجودی و قیمت نهایی/);
assert.match(pluginJs, /پرونده فنی و جدول سیم‌پیچی/);
assert.match(pluginJs, /دریافت خروجی PDF مشتری/);
assert.doesNotMatch(pluginJs, /data-wire-stock/, 'wire stock hints removed from the WordPress calculator (v1.4.0)');
assert.doesNotMatch(pluginJs, /AryReport\.buildWindowFillSvg/);
assert.match(pluginJs, /سفارش نمونه ترانس/);
assert.match(pluginJs, /pendingPayload = null;[\s\S]*resultHost\.innerHTML = ''/, 'WordPress input changes invalidate the preview');
const pluginCss = fs.readFileSync(path.join(root, 'wordpress/aryaman-calculator-connector/assets/calculator.css'), 'utf8');
assert.match(pluginCss, /@font-face[\s\S]*Aryaman Vazirmatn/);
/* v1.8.1 — catalog caching + instant skeleton (transformer calculator load speed) */
const pluginPhpV181 = fs.readFileSync(path.join(root, 'wordpress/aryaman-calculator-connector/aryaman-calculator-connector.php'), 'utf8');
const catalogRouteSource = pluginPhpV181.match(/public function catalog_route[\s\S]*?private function proxy/)?.[0] || '';
assert.match(catalogRouteSource, /\$cache_key = 'aryaman_catalog_v' \. self::VERSION/, 'catalog cache key is versioned (busts on plugin upgrade)');
assert.match(catalogRouteSource, /get_transient\(\$cache_key\)/, 'catalog served from a versioned transient cache');
assert.match(catalogRouteSource, /apply_filters\('aryaman_catalog_cache_ttl', 600\)/, 'catalog cache TTL is filterable, default 10 minutes');
assert.match(catalogRouteSource, /set_transient\(\$cache_key, \$response->get_data\(\), \$ttl\)/, 'fresh catalog responses are cached');
assert.match(catalogRouteSource, /Cache-Control/, 'catalog response exposes browser cache headers');
assert.match(pluginPhpV181, /delete_transient\('aryaman_catalog_v' \. self::VERSION\)/, 'saving connection settings purges the catalog cache');
assert.match(pluginJs, /renderSkeleton\(root\)/, 'transformer form paints an instant skeleton before the catalog arrives');
assert.match(pluginCss, /@keyframes ary-sk/);
/* v1.8.2 — section-4 header like sections 1-3, over-100% live fill in red with the full-capacity phrase */
assert.match(pluginJs, /<summary><div class="ary-legend"><i>۴<\/i><div><h3>اطلاعات اختیاری<\/h3>/, 'section 4 header uses the same circular badge and h3 font as sections 1-3');
assert.match(pluginCss, /\.ary-optional\{background:#fff;border:1px solid #dde4ea;border-radius:16px;padding:16px;margin-bottom:16px;box-shadow:0 6px 18px rgba\(16,36,61,\.05\);border-top:3px solid #16304d\}/, 'section 4 card matches the ary-fieldset card exactly');
assert.match(pluginJs, /ظرفیت بوبین پر شده/, 'live fill names the overfull bobbin state in words');
assert.match(pluginJs, /over \? 'danger'/, 'live fill turns red above 100% like the automation');
assert.match(pluginCss, /\.ary-live-fill\.danger small\{color:#a5453f/, 'over-100% caption is red');
const globalCssV182 = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
assert.match(globalCssV182, /\.product-picker:focus-within\{z-index:60\}/, 'open product-picker menu paints above later order rows (staged edit modal)');
assert.match(globalCssV182, /\.searchable-select:focus-within\{z-index:60\}/);
assert.match(pluginCss, /fonts\/vazirmatn\/vazirmatn-v16-arabic-wght-normal\.woff2/);
assert.ok(fs.existsSync(path.join(root, 'wordpress/aryaman-calculator-connector/assets/fonts/vazirmatn/OFL.txt')));

// ---------- v1.4.0: board calculator + 136-style customer datasheet ----------
const reportJs = fs.readFileSync(path.join(root, 'wordpress/aryaman-calculator-connector/assets/aryaman-report.js'), 'utf8');
assert.match(reportJs, /Aryaman Vazirmatn/, 'WordPress datasheet embeds the shared typography stack');
assert.match(reportJs, /Switching Transformer Datasheet/, 'customer datasheet matches the automation print base 136');
assert.match(reportJs, /Figure 1 — Window Fill/);
assert.match(reportJs, /Figure 2 — Top View/);
assert.match(reportJs, /گزارش برآورد طراحی برد/, 'board one-sheet report present');
assert.match(reportJs, /دانلود PDF \(ذخیره فایل\)/, 'preview toolbar with download-PDF button, no auto-print');
assert.doesNotMatch(reportJs, /window\.onload/, 'no auto-print on any report');
assert.match(pluginJs, /data-aryaman-board/);
assert.match(pluginJs, /boardQuoteUrl/);
assert.match(pluginJs, /data-board-out-row/);
assert.match(pluginJs, /data-board-fulldata/);
assert.match(pluginJs, /boardSvg/);
assert.match(pluginJs, /AryDiagramFill/);
assert.match(pluginJs, /AryDiagramPin/);
assert.match(plugin, /aryaman_board_calculator/);
assert.match(plugin, /public_board_preview/);
assert.match(plugin, /public_board_confirm/);
assert.match(plugin, /sanitize_board_payload/);
assert.match(plugin, /max_component_height_mm/);
assert.match(plugin, /'delivery'/);
assert.doesNotMatch(pluginJs, /data-wire-stock/);

// board engine v2: ساعت مهندسی → ضریب ارزش طراحی → قیمت طراحی + قیمت هر عدد
const engineSrc = fs.readFileSync(path.join(root, 'supabase/functions/_shared/calculator-engine.js'), 'utf8');
assert.match(engineSrc, /board_value_factor/);
assert.match(engineSrc, /board_full_data_multiplier/);
assert.ok(!/board_base_design_rial/.test(engineSrc), 'legacy flat base price removed from the engine');

const boardSmall = calculateBoardEstimate({
  power_w: 50, input_type: 'dc', input_voltage_v: 24, input_isolated: false,
  outputs: [{ voltage_v: 5, current_a: 10, isolated: false }], layers: 2, features: ['protect'],
}, {}, { quantity: 10 });
assert.ok(boardSmall.valid);
assert.ok(boardSmall.hours.total > 40 && boardSmall.hours.total < 55, '50W non-isolated ≈ 48 engineering hours');
assert.ok(boardSmall.design.price_rial > 1800000000 && boardSmall.design.price_rial < 2100000000, 'design price ≈ 193M toman (value factor 6)');
assert.strictEqual(boardSmall.unit.sale_rial, 18000000, 'unit price = (BOM+assembly) × qty tier × 1.30 rounded to 500k');
assert.strictEqual(boardSmall.sale.total_sale_rial, boardSmall.design.price_rial + boardSmall.sale.production_total_rial, 'project total = design + production');
assert.strictEqual(boardSmall.power.input_current_source, 'computed', 'input current auto-computed when customer leaves it empty');
assert.ok(boardSmall.geometry.estimated, 'geometry estimated when customer gives no dimensions');

const boardFullData = calculateBoardEstimate({
  power_w: 50, input_type: 'dc', input_voltage_v: 24, delivery: 'full_data',
  outputs: [{ voltage_v: 5, current_a: 10 }], layers: 2, features: ['protect'],
}, {}, { quantity: 10 });
assert.strictEqual(boardFullData.design.price_rial, Math.round(boardSmall.design.price_rial * 1.5 / 10000000) * 10000000, 'full data delivery multiplies design price ×1.5');

const boardMulti = calculateBoardEstimate({
  power_w: 300, input_type: 'ac', input_voltage_v: 220, width_mm: 120, height_mm: 80, max_component_height_mm: 40,
  outputs: [{ voltage_v: 12, current_a: 10, isolated: true }, { voltage_v: 5, current_a: 2, isolated: true }],
  layers: 4, features: ['pfc', 'protect', 'input_ovp', 'emi'],
}, {}, { quantity: 5 });
assert.strictEqual(boardMulti.power.outputs_count, 2);
assert.strictEqual(boardMulti.power.fully_isolated, true);
assert.ok(boardMulti.features.some((item) => item.key === 'multi_out'), 'multi-output feature auto-added for ≥2 outputs');
assert.strictEqual(boardMulti.geometry.area_cm2, 96, 'customer dimensions win over the estimate');
assert.strictEqual(boardMulti.geometry.max_component_height_mm, 40);
assert.ok(boardMulti.hours.outputs >= 12 && boardMulti.hours.outputs <= 20, 'per-output + isolation hours counted (6 per extra output + 6 per isolated output)');

const boardWarn = calculateBoardEstimate({
  power_w: 100, input_type: 'ac', input_voltage_v: 220, input_current_a: 9,
  outputs: [{ voltage_v: 12, current_a: 8, isolated: true }], layers: 2, features: [],
}, {}, { quantity: 1 });
assert.ok(boardWarn.warnings.length >= 1, 'implausible input current raises a warning');
assert.strictEqual(boardWarn.power.input_current_source, 'customer');

const boardKnobs = calculateBoardEstimate({
  power_w: 100, input_type: 'ac', input_voltage_v: 220,
  outputs: [{ voltage_v: 12, current_a: 8, isolated: true }], layers: 2, features: [],
}, { board_rate_hour_rial: 7000000, board_value_factor: 2, board_profit_percent: 0, board_price_rounding_rial: 100000 }, { quantity: 1 });
assert.ok(boardKnobs.design.price_rial > boardSmall.design.price_rial * 0.1, 'formula knobs drive the price');
assert.ok(/board_area_power_exponent/.test(engineSrc) && /board_qty_tiers/.test(engineSrc), 'area + quantity tier knobs are formula-configurable');
const boardPublicEdge = fs.readFileSync(path.join(root, 'supabase/functions/calculator-api/index.ts'), 'utf8');
assert.match(boardPublicEdge, /public_board_preview/);
assert.match(boardPublicEdge, /public_board_confirm/);
assert.match(boardPublicEdge, /calculateBoardForSite/);
assert.match(boardPublicEdge, /'wordpress',\s*\n\s*order_type: null,\s*\n\s*quantity,/, 'site board quotes persist with the WordPress source');
const migration142 = fs.readFileSync(path.join(root, 'supabase/migrations/142_calculator_board_pricing.sql'), 'utf8');
assert.match(migration142, /board_base_design_rial/);
assert.match(migration142, /board_profit_percent/);
assert.match(migration142, /calculator-engine-1\.2\.0/);
const moduleSrc2 = fs.readFileSync(path.join(root, 'src/modules/calculator/CalculatorModule.jsx'), 'utf8');
assert.match(moduleSrc2, /board_rate_hour_rial/, 'automation formula modal exposes the new board knobs');
assert.match(moduleSrc2, /board_value_factor/);
assert.match(moduleSrc2, /board_full_data_multiplier/);
assert.match(moduleSrc2, /board_profit_percent/);
assert.ok(!/board_base_design_rial/.test(moduleSrc2), 'legacy flat board tiers removed from the UI');
const migration167 = fs.readFileSync(path.join(root, 'supabase/migrations/167_board_calculator_v2.sql'), 'utf8');
assert.match(migration167, /board_value_factor/);
assert.match(migration167, /fn_calculator_publish_board_formula/);
assert.match(migration167, /fn_calculator_list_board_quotes/);
assert.match(migration167, /calculator-engine-1\.4\.1/);


// ---- تب فرمول برد در تنظیمات اتوماسیون + دکمهٔ انتشار مستقل + لیست اختصاصی ----
assert.match(moduleSrc2, /publishBoardFormula/, 'board formula has its own publish action');
assert.match(moduleSrc2, /submitBoard/, 'board settings submit handler');
assert.match(moduleSrc2, /calc-formula-tabs/, 'settings modal split into transformer/board tabs');
assert.match(moduleSrc2, /listBoardQuotes/, 'board orders list uses the dedicated RPC');
assert.match(moduleSrc2, /BoardOrdersView/, 'dedicated board orders view exists');
const apiSrc = fs.readFileSync(path.join(root, 'src/lib/calculatorApi.js'), 'utf8');
assert.match(apiSrc, /fn_calculator_publish_board_formula/);
assert.match(apiSrc, /fn_calculator_list_board_quotes/);

console.log('calculator-engine.test.mjs: PASS');
