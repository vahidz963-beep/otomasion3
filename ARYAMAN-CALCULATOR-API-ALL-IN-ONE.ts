// ============================================================
// ARYAMAN calculator-api — فایل تک‌فایلی برای «ویرایشگر داشبورد سوپابیس»
//
// روش استفاده (بدون ترمینال، بدون CLI):
//   1) در داشبورد سوپابیس: Edge Functions → calculator-api → تب Code
//   2) فایل index.ts را باز کنید، همهٔ محتوای آن را پاک کنید (Ctrl+A سپس Delete)
//   3) کل محتوای همین فایل را کپی و در آنجا بچسبانید
//   4) دکمهٔ سبز «Deploy updates» را بزنید و تا پایان صبر کنید
//
// این فایل فقط یک import دارد: کتابخانهٔ رسمی Supabase (همان‌جا در Deno Deploy دانلود می‌شود).
// موتور محاسبه، سیاست اکشن‌ها و همهٔ توابع کمکی داخل خودِ فایل inline شده‌اند؛
// پس نیازی به فایل‌های _shared یا تنظیم esm.sh نیست.
// نسخهٔ موتور: calculator-engine-1.4.1  |  شامل محاسبه‌گر برد نسخهٔ ۲
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') || '';
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const WORDPRESS_SHARED_SECRET = (Deno.env.get('WORDPRESS_SHARED_SECRET') || '').trim();

// --- سیاست اکشن‌ها (inline شده از supabase/functions/_shared/calculator-policy.js) ---
const ACTION_POLICY = Object.freeze({
  preview_transformer_fill: Object.freeze({ scope: 'internal', persist: false, response: 'fill' }),
  preview_transformer: Object.freeze({ scope: 'internal', persist: false, response: 'full' }),
  confirm_transformer: Object.freeze({ scope: 'internal', persist: true, response: 'full' }),
  // Compatibility contract for clients deployed before the preview/confirm split.
  calculate_transformer: Object.freeze({ scope: 'internal', persist: true, response: 'full', legacy: true }),
  public_quote_preview: Object.freeze({ scope: 'public', persist: false, response: 'full' }),
  public_quote_confirm: Object.freeze({ scope: 'public', persist: true, response: 'full' }),
  // Compatibility contract for connector v1.0.0.
  public_quote: Object.freeze({ scope: 'public', persist: true, response: 'full', legacy: true }),
});

function transformerActionPolicy(action: string): any {
  return (ACTION_POLICY as Record<string, any>)[action] || null;
}

function shouldPersistTransformerAction(action: string): boolean {
  return transformerActionPolicy(action)?.persist === true;
}

export const CALCULATOR_ENGINE_VERSION = 'calculator-engine-1.4.1';

const COLORS = ['#3976e8', '#0b9c91', '#9c5bd6', '#ef8b3c', '#d84e68', '#4c9e52', '#4c7c9e', '#a66b32', '#a44a9b', '#227da3', '#7d6d39', '#b24343'];

function finite(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function positive(value, fallback = 0) {
  return Math.max(0, finite(value, fallback));
}

function round(value, digits = 6) {
  const factor = 10 ** digits;
  return Math.round((finite(value) + Number.EPSILON) * factor) / factor;
}

function roundTo(value, step = 1) {
  const safeStep = Math.max(1, finite(step, 1));
  return Math.round(finite(value) / safeStep) * safeStep;
}

function asId(value) {
  return value === null || value === undefined ? '' : String(value);
}

function normalizedUnit(value) {
  return String(value || '').trim().toLowerCase();
}

function isGramUnit(value) {
  return ['گرم', 'g', 'gr', 'gram', 'grams'].includes(normalizedUnit(value));
}

function isMeterUnit(value) {
  return ['متر', 'm', 'meter', 'meters'].includes(normalizedUnit(value));
}

function isPieceUnit(value) {
  return ['عدد', 'piece', 'pieces', 'pcs', 'pc'].includes(normalizedUnit(value));
}

function wireLabel(wire) {
  const diameter = wire?.diameter_mm ?? '—';
  return `${diameter} mm${wire?.awg ? ` (AWG ${wire.awg})` : ''}`;
}

function pushError(errors, code, message, line = null) {
  errors.push({ code, message, ...(line === null ? {} : { line }) });
}

export function parsePins(value) {
  if (typeof value === 'object' && value) {
    const left = Math.trunc(finite(value.left ?? value.pins_left));
    const right = Math.trunc(finite(value.right ?? value.pins_right));
    return left > 0 && right > 0 ? { left, right, total: left + right } : null;
  }
  const match = /^\s*(\d+)\s*\+\s*(\d+)\s*$/.exec(String(value || ''));
  if (!match) return null;
  const left = Number(match[1]);
  const right = Number(match[2]);
  return left > 0 && right > 0 ? { left, right, total: left + right } : null;
}

export function calculateTransformerGeometry({ core, bobbin, wires = [], windings = [], settings = {}, orderType = 'sample', quantity = 1 } = {}) {
  const errors = [];
  const warnings = [];
  const safeQuantity = Math.max(1, Math.trunc(finite(quantity, 1)));
  const minimumProduction = Math.max(1, Math.trunc(finite(settings.minimum_production_quantity, 100)));
  const maximumSample = Math.max(1, Math.trunc(finite(settings.maximum_sample_quantity, 99)));
  const packingFactor = Math.max(0.05, finite(settings.packing_factor, 0.40));
  const insulationMm = positive(settings.inter_winding_insulation_mm ?? settings.interlayer_insulation_mm, 0.05);
  const density = positive(settings.copper_density_g_cm3, 8.96);
  // Materials — workshop rules (dictated):
  // [1] One Mylar tape roll = 66 m regardless of width (10/12/20mm...);
  //     consumption is metered and priced from the «چسب دوازده» warehouse
  //     item, so partial meters accumulate across many transformers.
  // [2] Insulation after every physical layer = `insulation_wraps_per_layer`
  //     turns (default 3) of tape, each turn `inter_winding_insulation_mm`
  //     (0.05mm) thick → 0.15mm per layer by default, driving BOTH the radial
  //     build and the tape length of that layer.
  // [3] `finishing_tape_wraps` extra turns around the finished transformer.
  const insulationWrapsPerLayer = Math.max(0, Math.trunc(finite(settings.insulation_wraps_per_layer, 3)));
  const tapeRollLengthM = positive(settings.mylar_tape_roll_length_m, 66);
  const finishingTapeWraps = Math.max(0, Math.trunc(finite(settings.finishing_tape_wraps, 3)));
  const coreTapeWraps = Math.max(0, finite(settings.core_tape_wraps, 2)); /* دورهای چسب مایلار حول پایه مرکزی هسته */

  if (!core) pushError(errors, 'CORE_REQUIRED', 'هسته انتخاب نشده است.');
  if (!bobbin) pushError(errors, 'BOBBIN_REQUIRED', 'بوبین سازگار انتخاب نشده است.');
  if (!windings.length) pushError(errors, 'WINDING_REQUIRED', 'حداقل یک سیم‌پیچ لازم است.');
  if (windings.length > 12) pushError(errors, 'WINDING_LIMIT', 'حداکثر ۱۲ سیم‌پیچ مجاز است.');
  if (orderType === 'production' && safeQuantity < minimumProduction) pushError(errors, 'MIN_PRODUCTION_QUANTITY', `حداقل سفارش تولید ${minimumProduction} عدد است.`);
  if (orderType === 'sample' && safeQuantity > maximumSample) pushError(errors, 'MAX_SAMPLE_QUANTITY', `سفارش نمونه حداکثر ${maximumSample} عدد است.`);
  if (!core || !bobbin) return { valid: false, errors, warnings, rows: [], quantity: safeQuantity, orderType };
  if (asId(bobbin.core_id) && asId(core.id) && asId(bobbin.core_id) !== asId(core.id)) pushError(errors, 'CORE_BOBBIN_MISMATCH', 'بوبین با هسته انتخاب‌شده سازگار نیست.');

  const widthMm = positive(bobbin.window_width_mm);
  const heightMm = positive(bobbin.window_height_mm);
  const baseMltMm = positive(bobbin.mean_turn_length_mm);
  if (!widthMm || !heightMm || !baseMltMm) pushError(errors, 'BOBBIN_GEOMETRY_INCOMPLETE', 'BW، HW و MLT واقعی بوبین باید کامل باشند.');

  const pinData = parsePins({ left: bobbin.pins_left, right: bobbin.pins_right });
  if (!pinData || pinData.left > 30 || pinData.right > 30) pushError(errors, 'BOBBIN_PINS_INVALID', 'تعداد پایه‌های بوبین معتبر نیست.');

  const wireMap = new Map(wires.map((wire) => [asId(wire.id), wire]));
  const results = [];
  const usageByWire = new Map();
  let cumulativeBuildMm = 0;
  let totalCopperAreaMm2 = 0;
  let totalInsulationAreaMm2 = 0;
  let totalLengthM = 0;
  let totalWeightKg = 0;
  let totalTurns = 0;
  let totalTapeLengthM = 0;

  windings.forEach((source, index) => {
    const line = index + 1;
    const wire = wireMap.get(asId(source.wire_id ?? source.wireId));
    const turns = Math.trunc(finite(source.turns));
    const strands = Math.max(1, Math.trunc(finite(source.strands, 1)));
    const arrangement = source.arrangement === 'bundle' ? 'bundle' : 'side';
    const layerMode = source.layer_mode === 'manual' || source.layerMode === 'manual' ? 'manual' : 'auto';
    const startPin = Math.trunc(finite(source.start_pin ?? source.startPin));
    const endPin = Math.trunc(finite(source.end_pin ?? source.endPin));

    if (!wire) {
      pushError(errors, 'WIRE_INVALID', `سیم ردیف ${line} معتبر نیست.`, line);
      return;
    }
    if (turns < 1) pushError(errors, 'TURNS_INVALID', `تعداد دور ردیف ${line} باید بیشتر از صفر باشد.`, line);
    if (strands > 20) pushError(errors, 'STRANDS_LIMIT', `تعداد رشته ردیف ${line} حداکثر ۲۰ است.`, line);
    if (!pinData || startPin < 1 || endPin < 1 || startPin > (pinData?.total || 0) || endPin > (pinData?.total || 0) || startPin === endPin) {
      pushError(errors, 'PINS_INVALID', `پایه‌های شروع و پایان ردیف ${line} معتبر نیستند.`, line);
    }

    const diameterMm = positive(wire.diameter_mm);
    if (!diameterMm) {
      pushError(errors, 'WIRE_DIAMETER_INVALID', `قطر سیم ردیف ${line} معتبر نیست.`, line);
      return;
    }
    const bundleDiameterMm = arrangement === 'bundle' ? diameterMm * Math.sqrt(strands) * 1.12 : diameterMm;
    const bundleWidthMm = arrangement === 'side' ? diameterMm * strands : bundleDiameterMm;
    const bundleHeightMm = bundleDiameterMm;
    const turnsPerLayer = Math.max(1, Math.floor(widthMm / bundleWidthMm));
    const automaticLayers = Math.max(1, Math.ceil(Math.max(0, turns) / turnsPerLayer));
    const requestedLayers = Math.max(1, Math.trunc(finite(source.requested_layers ?? source.layers, 1)));
    const calculatedLayers = layerMode === 'manual' ? requestedLayers : automaticLayers;
    if (layerMode === 'manual' && calculatedLayers < automaticLayers) {
      pushError(errors, 'LAYERS_INSUFFICIENT', `ردیف ${line}: ${calculatedLayers} لایه کافی نیست؛ حداقل ${automaticLayers} لایه لازم است.`, line);
    }

    // Insulation (migration 160 / engine 1.4.0 — workshop practice): the mylar
    // tape is applied ONCE per winding, after that winding completes — NOT
    // after every copper layer. Each winding therefore adds copper layers ×
    // bundle height plus a single insulation band of wraps × tape thickness.
    // Default comes from `insulationWrapsPerLayer` (formula), but each winding
    // row may override it with `insulation_wraps` (0-20). The band also acts
    // as the separator before the next winding.
    const windingWraps = source.insulation_wraps == null || source.insulation_wraps === ''
      ? insulationWrapsPerLayer
      : Math.min(20, Math.max(0, Math.trunc(finite(source.insulation_wraps, insulationWrapsPerLayer))));
    const windingInsulationMm = windingWraps * insulationMm;
    const windingBuildMm = calculatedLayers * bundleHeightMm + windingInsulationMm;
    const allocatedBuildMm = windingBuildMm;
    let windingTapeLengthMm = 0;
    let remaining = Math.max(0, turns);
    let lengthM = 0;
    for (let layer = 0; layer < calculatedLayers && remaining > 0; layer += 1) {
      const layerTurns = Math.min(remaining, turnsPerLayer);
      const radialCenterMm = cumulativeBuildMm + layer * bundleHeightMm + bundleHeightMm / 2;
      const adjustedMltMm = baseMltMm + 2 * Math.PI * radialCenterMm;
      lengthM += (layerTurns * adjustedMltMm * strands) / 1000;
      remaining -= layerTurns;
    }
    // Tape length: the per-winding band is wrapped around the finished
    // winding; wrap j sits at the winding's copper outer radius + j×thickness.
    const windingOuterRadiusMm = cumulativeBuildMm + calculatedLayers * bundleHeightMm;
    for (let wrap = 0; wrap < windingWraps; wrap += 1) {
      windingTapeLengthMm += baseMltMm + 2 * Math.PI * (windingOuterRadiusMm + wrap * insulationMm);
    }
    const windingTapeLengthM = windingTapeLengthMm / 1000;
    const copperAreaMm2 = Math.PI * diameterMm ** 2 / 4;
    const weightKg = copperAreaMm2 * lengthM * density / 1000;
    const copperOccupiedAreaMm2 = Math.max(0, turns) * strands * copperAreaMm2;
    const insulationAreaMm2 = widthMm * windingWraps * insulationMm;
    cumulativeBuildMm += allocatedBuildMm;
    totalCopperAreaMm2 += copperOccupiedAreaMm2;
    totalInsulationAreaMm2 += insulationAreaMm2;
    totalLengthM += lengthM;
    totalWeightKg += weightKg;
    totalTurns += Math.max(0, turns);
    totalTapeLengthM += windingTapeLengthM;
    const wireId = asId(wire.id);
    usageByWire.set(wireId, (usageByWire.get(wireId) || 0) + weightKg * 1000 * safeQuantity);

    results.push({
      line_no: line,
      name: String(source.name || `سیم‌پیچ ${line}`),
      start_pin: startPin,
      end_pin: endPin,
      turns,
      wire_id: wireId,
      wire_diameter_mm: diameterMm,
      awg: wire.awg ?? null,
      strands,
      arrangement,
      layer_mode: layerMode,
      requested_layers: layerMode === 'manual' ? requestedLayers : null,
      insulation_wraps: windingWraps,
      calculated_layers: calculatedLayers,
      direction: source.direction === 'ccw' ? 'ccw' : 'cw',
      bundle_width_mm: round(bundleWidthMm),
      bundle_height_mm: round(bundleHeightMm),
      turns_per_layer: turnsPerLayer,
      separator_before_mm: 0,
      winding_insulation_mm: round(windingInsulationMm),
      build_mm: round(windingBuildMm),
      allocated_build_mm: round(allocatedBuildMm),
      length_m: round(lengthM),
      weight_g: round(weightKg * 1000, 6),
      weight_kg: round(weightKg, 9),
      window_share_percent: heightMm > 0 ? round(allocatedBuildMm / heightMm * 100, 4) : 0,
      color: COLORS[index % COLORS.length],
    });
  });

  const usableAreaMm2 = widthMm * heightMm;
  // Migration 158: occupancy compares the physical build against the FULL
  // window. The old formula divided by packing_factor (0.40), inflating every
  // real ~38% fill to ~95-100% on screen; the packing factor stays published
  // as an informational setting only.
  const areaPercent = usableAreaMm2 > 0 ? (totalCopperAreaMm2 + totalInsulationAreaMm2) / usableAreaMm2 * 100 : 0;
  const radialPercent = heightMm > 0 ? cumulativeBuildMm / heightMm * 100 : 0;
  const occupancyPercent = Math.max(areaPercent, radialPercent);
  if (occupancyPercent > 100) pushError(errors, 'WINDOW_OVERFLOW', `پرشدگی پنجره بوبین ${round(occupancyPercent, 1)}٪ است (بیش از ۱۰۰٪) و این ترکیب قابل سیم‌پیچی نیست؛ تعداد دور یا قطر سیم/رشته را کم کنید یا بوبین و هسته بزرگ‌تر انتخاب کنید.`);
  else if (occupancyPercent >= 90) warnings.push({ code: 'WINDOW_HIGH', message: 'اشغال پنجره بین ۹۰ تا ۱۰۰ درصد است و کنترل کارگاه لازم است.' });

  const wireUsage = [...usageByWire.entries()].map(([wireId, requiredG]) => {
    const wire = wireMap.get(wireId);
    const availableG = positive(wire?.available_qty ?? wire?.current_qty);
    if (wire?.warehouse_item_id && requiredG > availableG) warnings.push({ code: 'WIRE_STOCK_LOW', message: `موجودی سیم ${wireLabel(wire)} کافی نیست.`, wire_id: wireId });
    return {
      wire_id: wireId,
      warehouse_item_id: wire?.warehouse_item_id || null,
      diameter_mm: positive(wire?.diameter_mm),
      awg: wire?.awg ?? null,
      required_g: round(requiredG, 6),
      available_g: round(availableG, 6),
      sufficient: availableG >= requiredG,
    };
  });

  // نوار مایلار دور ترانسِ نهایی + دور هسته (همه متر — یک قلم)
  // two core halves — both computed from real geometry, not flat amounts.
  let finishingTapeLengthMm = 0;
  for (let wrap = 0; wrap < finishingTapeWraps; wrap += 1) {
    finishingTapeLengthMm += baseMltMm + 2 * Math.PI * (cumulativeBuildMm + wrap * insulationMm);
  }
  const finishingTapeLengthM = finishingTapeLengthMm / 1000;
  const mylarTapePerUnitM = round(totalTapeLengthM + finishingTapeLengthM);
  const mylarTapeRollsNeeded = tapeRollLengthM > 0 ? Math.ceil((mylarTapePerUnitM * safeQuantity) / tapeRollLengthM) : 0;
  /* چسب هسته: همان نوار مایلار با واحد «متر» — متراژ = محیط پایه مرکزی × دورهای دور هسته */
  const coreLegMm = positive(core?.center_leg_mm);
  const coreTapeLengthMm = coreLegMm > 0 ? 4 * coreLegMm * coreTapeWraps : 0;
  const coreTapeLengthM = coreTapeLengthMm / 1000;

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    orderType,
    quantity: safeQuantity,
    rows: results,
    total_turns: totalTurns,
    total_length_m: round(totalLengthM),
    copper_weight_per_unit_g: round(totalWeightKg * 1000, 6),
    copper_weight_per_unit_kg: round(totalWeightKg, 9),
    total_build_mm: round(cumulativeBuildMm),
    usable_area_mm2: round(usableAreaMm2),
    area_percent: round(areaPercent, 4),
    radial_percent: round(radialPercent, 4),
    occupancy_percent: round(occupancyPercent, 4),
    insulation_mm: round(insulationMm),
    insulation_per_winding_mm: round(insulationWrapsPerLayer * insulationMm),
    insulation_wraps_per_layer: insulationWrapsPerLayer,
    packing_factor: round(packingFactor),
    mylar_tape_length_per_unit_m: mylarTapePerUnitM,
    mylar_tape_rolls_needed: mylarTapeRollsNeeded,
    mylar_tape_roll_length_m: tapeRollLengthM,
    finishing_tape_length_per_unit_m: round(finishingTapeLengthM),
    core_tape_length_per_unit_m: round(coreTapeLengthM, 6),
    wire_usage: wireUsage,
  };
}

function requireMappedAndPriced(component, label, errors) {
  const faLabel = label === 'core' ? 'هسته' : 'بوبین';
  if (!component?.warehouse_item_id) pushError(errors, `${label.toUpperCase()}_WAREHOUSE_UNMAPPED`, `${faLabel} به قلم انبار متصل نشده است.`);
  else if (!isPieceUnit(component?.unit)) pushError(errors, `${label.toUpperCase()}_UNIT_INVALID`, `واحد قلم انبار ${faLabel} باید «عدد» باشد.`);
  if (positive(component?.current_cost_rial) <= 0) pushError(errors, `${label.toUpperCase()}_PRICE_MISSING`, `بهای روز ${faLabel} در انبار ثبت نشده است.`);
}

export function calculateTransformerQuote(input = {}) {
  const geometry = calculateTransformerGeometry(input);
  const { core, bobbin, wires = [], settings = {}, orderType = 'sample' } = input;
  const tape = input.tape || input.mylarTape || null;
  const errors = [...geometry.errors];
  requireMappedAndPriced(core, 'core', errors);
  requireMappedAndPriced(bobbin, 'bobbin', errors);
  const wireMap = new Map(wires.map((wire) => [asId(wire.id), wire]));
  if (tape?.warehouse_item_id) {
    // بدون گارد واحد — کاربر هر قلم انباری را برای چسب انتخاب می‌کند؛ فقط قیمت لازم است.
    if (positive(tape?.current_cost_rial) <= 0) pushError(errors, 'TAPE_PRICE_MISSING', 'بهای روز چسب انتخابی در انبار ثبت نشده است.');
  } else {
    // Migration 158: tape cost must never silently vanish — a missing tape item is a hard error.
    pushError(errors, 'TAPE_ITEM_MISSING', 'قلم انبار چسب مایلار انتخاب نشده است؛ در تنظیمات نسخه فرمول «قلم پیش‌فرض نوار مایلار» یا در همان بوبین «قلم انبار چسب این بوبین» را ثبت کنید تا هزینه چسب لحاظ شود.');
  }


  geometry.wire_usage.forEach((usage) => {
    const wire = wireMap.get(usage.wire_id);
    if (!wire?.warehouse_item_id) pushError(errors, 'WIRE_WAREHOUSE_UNMAPPED', `سیم ${wireLabel(wire)} به قلم انبار متصل نشده است.`);
    else if (!isGramUnit(wire?.unit)) pushError(errors, 'WIRE_UNIT_INVALID', `واحد قلم انبار سیم ${wireLabel(wire)} باید «گرم» باشد.`);
    if (positive(wire?.current_cost_rial) <= 0) pushError(errors, 'WIRE_PRICE_MISSING', `بهای روز سیم ${wireLabel(wire)} در انبار ثبت نشده است.`);
  });

  const coreCostRial = positive(core?.current_cost_rial);
  const bobbinCostRial = positive(bobbin?.current_cost_rial);
  // Migration 158: formula-level copper gram price overrides every wire's
  // warehouse gram price when configured (> 0).
  const copperPricePerG = positive(settings.copper_price_per_g_rial);
  const wireUnitCostRial = (wire) => (copperPricePerG > 0 ? copperPricePerG : positive(wire?.current_cost_rial));
  const wireCostRial = geometry.wire_usage.reduce((sum, usage) => sum + usage.required_g / geometry.quantity * wireUnitCostRial(wireMap.get(usage.wire_id)), 0);
  const speed = Math.max(1, positive(settings.winding_speed_turns_per_minute, 120));
  const setupMinutes = positive(settings.setup_minutes_per_winding);
  const windingMinutes = geometry.total_turns / speed + geometry.rows.length * setupMinutes;
  const assemblyMinutes = positive(core?.assembly_time_seconds) / 60;
  const laborMinutes = windingMinutes + assemblyMinutes;
  const laborCostRial = laborMinutes / 60 * positive(settings.labor_hour_rial);
  const operationDefinitions = [
    ['varnish_cost_rial', 'شارلاک'],
    ['test_cost_rial', 'آزمون و کنترل کیفیت'],
    ['packaging_cost_rial', 'بسته‌بندی'],
    ...(input.hasGap ? [['gap_cost_rial', 'عملیات گپ هسته']] : []),
  ];
  // Migration 158: tin (solder) cost can be metered — grams per transformer ×
  // gram price; when grams are zero the flat solder_cost_rial fallback applies.
  const tinGramsPerUnit = positive(settings.tin_grams_per_transformer);
  const tinPricePerG = positive(settings.tin_price_per_g_rial);
  const tinFromGramsRial = tinGramsPerUnit > 0 && tinPricePerG > 0 ? tinGramsPerUnit * tinPricePerG : 0;
  const solderAmountRial = tinFromGramsRial > 0 ? tinFromGramsRial : positive(settings.solder_cost_rial);
  const solderLabel = tinFromGramsRial > 0 ? `حوض قلع (${round(tinGramsPerUnit, 2)} گرم × قیمت گرم)` : 'حوض قلع';
  const operationBreakdown = [
    { key: 'solder_cost_rial', label: solderLabel, amount_rial: round(solderAmountRial) },
    ...operationDefinitions.map(([key, label]) => ({ key, label, amount_rial: round(positive(settings[key])) })),
  ];
  const operationCostRial = operationBreakdown.reduce((sum, row) => sum + row.amount_rial, 0);
  const wireCostLines = geometry.wire_usage.map((usage) => {
    const wire = wireMap.get(usage.wire_id);
    const quantityPerUnitG = usage.required_g / geometry.quantity;
    const unitCostRial = wireUnitCostRial(wire);
    return {
      wire_id: usage.wire_id,
      label: wireLabel(wire),
      quantity_per_unit_g: round(quantityPerUnitG, 6),
      unit_cost_rial_per_g: round(unitCostRial, 6),
      unit_cost_source: copperPricePerG > 0 ? 'formula_copper_price' : 'warehouse',
      amount_rial: round(quantityPerUnitG * unitCostRial),
    };
  });
  const directCostBeforeMaterials = coreCostRial + bobbinCostRial + wireCostRial + laborCostRial + operationCostRial;
  // همهٔ چسب‌ها فقط مایلار با واحد «متر»: عایق لایه‌ها + دور ترانس نهایی + دور هسته.
  // یک ردیف BOM واحد «tape» با متراژ کل؛ قیمت از قلم انبار مایلار همان بوبین.
  const tapeLengthPerUnitM = positive(geometry.mylar_tape_length_per_unit_m) + positive(geometry.core_tape_length_per_unit_m);
  // Tape item pricing is unit-aware (engine 1.4.1): a «متر» item is priced per
  // meter directly; ANY other unit (عدد/roll/…) holds the price of ONE roll of
  // `mylar_tape_roll_length_m` meters (default 66), so the per-meter price is
  // item price ÷ roll length. Using the raw item price as a meter price used
  // to overstate tape cost up to 66x on roll-priced items.
  const tapeUnitRaw = String(tape?.unit || '').trim().toLowerCase();
  const tapeIsMeter = ['متر', 'm', 'meter', 'meters'].includes(tapeUnitRaw);
  const tapeRollLengthM = positive(settings.mylar_tape_roll_length_m, 66);
  const tapeItemPriceRial = positive(tape?.current_cost_rial);
  const tapePricePerMeterRial = tapeIsMeter ? tapeItemPriceRial : (tapeRollLengthM > 0 ? tapeItemPriceRial / tapeRollLengthM : 0);
  const tapePriceBasis = tapeIsMeter ? 'per_meter' : 'per_roll';
  const tapeCostPerUnitRial = tapeLengthPerUnitM * tapePricePerMeterRial;
  const tapeCostRial = tapeCostPerUnitRial;
  const directCostRial = directCostBeforeMaterials + tapeCostRial;
  const overheadPercent = positive(settings.overhead_percent);
  const overheadCostRial = directCostRial * overheadPercent / 100;
  const totalCostRial = directCostRial + overheadCostRial;
  const profitPercent = positive(settings.profit_percent, 30);
  const rounding = Math.max(1, positive(settings.price_rounding_rial, 10000));
  const regularUnitSaleRial = roundTo(totalCostRial * (1 + profitPercent / 100), rounding);
  const profitAmountRial = regularUnitSaleRial - totalCostRial;
  const sampleMultiplier = Math.max(1, positive(settings.sample_multiplier, 2));
  const unitSaleRial = orderType === 'sample' ? roundTo(regularUnitSaleRial * sampleMultiplier, rounding) : regularUnitSaleRial;
  const sampleSurchargeRial = unitSaleRial - regularUnitSaleRial;
  const setupFeeRial = orderType === 'sample' ? positive(settings.sample_setup_rial) : 0;
  const totalSaleRial = unitSaleRial * geometry.quantity + setupFeeRial;

  const requirements = [];
  if (core?.warehouse_item_id) requirements.push({ component_role: 'core', label: core.model_code || 'هسته', warehouse_code: core.warehouse_code || null, warehouse_item_id: core.warehouse_item_id, quantity_per_unit: 1, quantity_total: geometry.quantity, unit: core.unit || 'عدد' });
  if (bobbin?.warehouse_item_id) requirements.push({ component_role: 'bobbin', label: `${bobbin.pins_left || '—'}+${bobbin.pins_right || '—'} پین · ${bobbin.mount_orientation || '—'}`, warehouse_code: bobbin.warehouse_code || null, warehouse_item_id: bobbin.warehouse_item_id, quantity_per_unit: 1, quantity_total: geometry.quantity, unit: bobbin.unit || 'عدد' });
  geometry.wire_usage.forEach((usage) => {
    const wire = wireMap.get(usage.wire_id);
    if (usage.warehouse_item_id) requirements.push({ component_role: 'wire', label: wireLabel(wire), warehouse_code: wire?.warehouse_code || null, warehouse_item_id: usage.warehouse_item_id, quantity_per_unit: round(usage.required_g / geometry.quantity, 6), quantity_total: usage.required_g, unit: 'گرم' });
  });
  if (tape?.warehouse_item_id && tapeLengthPerUnitM > 0) {
    requirements.push({ component_role: 'tape', label: tape.model_code || 'چسب/نوار مایلار', warehouse_code: tape.warehouse_code || null, warehouse_item_id: tape.warehouse_item_id, quantity_per_unit: tapeLengthPerUnitM, quantity_total: round(tapeLengthPerUnitM * geometry.quantity, 6), unit: 'متر' });
  }

  // نگاشت انبار می‌تواند دو قطر سیم متفاوت را به «یک قلم انبار واحد» لینک کرده باشد؛
  // قید یکتایی quote_requirements(quote_id, warehouse_item_id) در این حالت درج دوم را
  // با 23505 می‌شکست و «ثبت سفارش نهایی» سایت را می‌انداخت (خطای WP_FAILED).
  // راه‌حل: requirements باید به‌ازای هر قلم انبار فقط یک ردیف داشته باشد؛ مقادیر جمع می‌شوند.
  const requirementsByItem = new Map();
  const mergedRequirements = [];
  for (const requirement of requirements) {
    const key = asId(requirement.warehouse_item_id);
    const existing = requirementsByItem.get(key);
    if (!existing) {
      const row = { ...requirement };
      requirementsByItem.set(key, row);
      mergedRequirements.push(row);
    } else {
      existing.quantity_per_unit = round(existing.quantity_per_unit + requirement.quantity_per_unit, 6);
      existing.quantity_total = round(existing.quantity_total + requirement.quantity_total, 6);
    }
  }
  requirements.length = 0;
  requirements.push(...mergedRequirements);

  const availability = requirements.map((requirement) => {
    let available = 0;
    if (requirement.component_role === 'core') available = positive(core?.available_qty);
    else if (requirement.component_role === 'bobbin') available = positive(bobbin?.available_qty);
    else if (requirement.component_role === 'tape') available = positive(tape?.available_qty);
    else available = positive([...wireMap.values()].find((wire) => asId(wire.warehouse_item_id) === asId(requirement.warehouse_item_id))?.available_qty);
    return { ...requirement, available_qty: round(available, 9), sufficient: available >= requirement.quantity_total };
  });
  availability.filter((row) => !row.sufficient).forEach((row) => errors.push({ code: 'STOCK_INSUFFICIENT', message: `موجودی ${row.component_role === 'core' ? 'هسته' : row.component_role === 'bobbin' ? 'بوبین' : row.component_role === 'tape' ? 'چسب مایلار' : 'سیم'} برای این تعداد کافی نیست.` }));

  const valid = errors.length === 0;
  return {
    valid,
    errors,
    warnings: geometry.warnings,
    engineering: geometry,
    gap_value_um: input.hasGap ? (positive(input.gapValueUm) || null) : null,
    pricing: {
      currency: 'IRR',
      core_cost_rial: round(coreCostRial),
      bobbin_cost_rial: round(bobbinCostRial),
      wire_cost_rial: round(wireCostRial),
      wire_cost_lines: wireCostLines,
      copper_price_per_g_rial: round(copperPricePerG, 6),
      tin_grams_per_transformer: round(tinGramsPerUnit, 4),
      tin_price_per_g_rial: round(tinPricePerG, 6),
      tape_length_per_unit_m: round(tapeLengthPerUnitM, 6),
      tape_cost_rial: round(tapeCostRial),
      tape_item_unit: tape?.unit || null,
      tape_price_basis: tape ? tapePriceBasis : null,
      tape_roll_length_m: tape && !tapeIsMeter ? tapeRollLengthM : null,
      tape_item_price_rial: round(tapeItemPriceRial, 6),
      tape_price_per_meter_rial: round(tapePricePerMeterRial, 6),
      winding_minutes: round(windingMinutes),
      assembly_minutes: round(assemblyMinutes),
      labor_minutes: round(laborMinutes),
      labor_hour_rial: round(positive(settings.labor_hour_rial)),
      labor_cost_rial: round(laborCostRial),
      operation_breakdown: operationBreakdown,
      operation_cost_rial: round(operationCostRial),
      direct_cost_rial: round(directCostRial),
      overhead_percent: round(overheadPercent),
      overhead_cost_rial: round(overheadCostRial),
      total_cost_rial: round(totalCostRial),
      profit_percent: round(profitPercent),
      profit_amount_rial: round(profitAmountRial),
      regular_unit_sale_rial: round(regularUnitSaleRial),
      sample_multiplier: round(sampleMultiplier),
      sample_surcharge_rial: round(sampleSurchargeRial),
      unit_sale_rial: round(unitSaleRial),
      setup_fee_rial: round(setupFeeRial),
      quantity: geometry.quantity,
      total_sale_rial: round(totalSaleRial),
    },
    publicResult: {
      currency: 'IRR',
      status: valid ? 'quotable' : 'needs_review',
      order_type: orderType,
      quantity: geometry.quantity,
      unit_sale_rial: valid ? round(unitSaleRial) : null,
      setup_fee_rial: orderType === 'sample' && valid ? round(setupFeeRial) : 0,
      total_sale_rial: valid ? round(totalSaleRial) : null,
      window_occupancy_percent: round(geometry.occupancy_percent, 1),
      build_status: geometry.occupancy_percent > 100 ? 'invalid' : geometry.occupancy_percent >= 90 ? 'workshop_review' : 'valid',
      availability: availability.map(({ component_role, sufficient }) => ({ component_role, status: sufficient ? 'available' : 'unavailable' })),
    },
    requirements,
    inventorySnapshot: availability,
  };
}

/* Board design estimate — every price knob is formula-configurable (Migration 142
   exposes them in the automation UI); defaults keep the pre-142 baseline intact. */
/* ============================================================================
   Board (power-supply) design calculator — ورژن ۲ موتور برد
   فرمول: ساعت مهندسی → بهای طراحی × ضریب ارزش → قیمت طراحی + قیمت هر عدد
   همهٔ اعداد از config فرمول (کلیدهای board_*) خوانده می‌شوند.
   ========================================================================== */
const BOARD_FEATURES = {
  pfc:       { label: 'اصلاح ضریب توان (PFC)', hours: 16, components: 25 },
  sync:      { label: 'یکسوسازی سنکرون', hours: 10, components: 12 },
  digital:   { label: 'کنترل دیجیتال / میکروکنترلر', hours: 24, components: 18 },
  comm:      { label: 'ارتباطی (RS485/CAN/Modbus/BLE)', hours: 18, components: 14 },
  protect:   { label: 'حفاظت‌ها (OVP/OCP/OTP/SCP)', hours: 8, components: 10 },
  input_ovp: { label: 'حفاظت ولتاژ ورودی', hours: 6, components: 8 },
  emi:       { label: 'فیلتر EMI', hours: 12, components: 12 },
  thermal:   { label: 'طراحی حرارتی (هیت‌سینک/فن)', hours: 10, components: 8 },
  cc_ctrl:   { label: 'کنترل جریان خروجی (CC)', hours: 10, components: 8 },
  lownoise:  { label: 'دقت بالا در نویز و ریپل خروجی', hours: 14, components: 14 },
  adj_vout:  { label: 'ولتاژ خروجی قابل تنظیم', hours: 8, components: 8 },
  multi_out: { label: 'چند خروجی (۲ و بیشتر)', hours: 10, components: 12 },
  battery:   { label: 'شارژر باتری (CC-CV)', hours: 14, components: 16 },
  display:   { label: 'نمایشگر / رابط کاربری', hours: 8, components: 10 },
};
/* کلیدهای قدیمی فرم سایت که هنوز ممکن است ارسال شوند */
const BOARD_FEATURE_ALIASES = { isolation: 'emi', communication: 'comm', protection: 'protect' };
const BOARD_QTY_TIERS = [[1, 1], [10, 0.96], [50, 0.9], [200, 0.84], [1000, 0.78]];
const BOARD_LAYER_FACTORS = { 2: 1, 4: 1.6, 6: 2.1, 8: 2.6 };

function num(value, fallback = 0) { return Number.isFinite(Number(value)) ? Number(value) : fallback; }
function pos(value, fallback = 0) { return Math.max(0, num(value, fallback)); }

function boardQtyFactor(quantity, settings) {
  const tiers = Array.isArray(settings.board_qty_tiers) && settings.board_qty_tiers.length
    ? settings.board_qty_tiers.map((row) => [num(row.min, 1), num(row.factor, 1)])
    : BOARD_QTY_TIERS;
  let factor = 1;
  tiers.slice().sort((a, b) => a[0] - b[0]).forEach(([min, f]) => { if (quantity >= min) factor = f; });
  return factor;
}

/* خروجی‌های مشتری → مدل نرمال‌شده (ولتاژ/جریان/ایزولاسیون) */
function normalizeBoardOutputs(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const outputs = list.slice(0, 6).map((row, index) => {
    const item = row && typeof row === 'object' ? row : {};
    return {
      index: index + 1,
      voltage_v: pos(item.voltage_v, 0),
      current_a: pos(item.current_a, 0),
      isolated: item.isolated === true || item.isolated === 'true' || item.isolated === 1 || item.isolated === '1',
    };
  }).filter((row) => row.voltage_v > 0 && row.current_a > 0);
  if (outputs.length) return outputs;
  return [{ index: 1, voltage_v: 0, current_a: 0, isolated: false }];
}

/* هندسهٔ نقشهٔ ابعادی — همان چیزی که سایت و PDF رسم می‌کنند */
function buildBoardGeometry(model, settings = {}) {
  const outputs = normalizeBoardOutputs(model.outputs);
  const width = pos(model.width_mm, 0);
  const height = pos(model.height_mm, 0);
  const power = Math.max(1, pos(model.power_w, 0) || outputs.reduce((sum, o) => sum + o.voltage_v * o.current_a, 0));
  const isolated = model.input_isolated === true || outputs.every((o) => o.isolated);
  const pfc = (Array.isArray(model.features) ? model.features : []).includes('pfc');
  let areaCm2 = width && height ? (width * height) / 100 : 0;
  let estimated = false;
  if (!areaCm2) {
    const a = isolated ? num(settings.board_area_iso_a, 10) : num(settings.board_area_noniso_a, 7);
    const b = isolated ? num(settings.board_area_iso_b, 4.2) : num(settings.board_area_noniso_b, 3.2);
    const exp = num(settings.board_area_power_exponent, 0.62);
    areaCm2 = a + b * Math.pow(power, exp);
    if (model.input_type !== 'ac') areaCm2 *= num(settings.board_area_dc_factor, 0.92);
    if (pfc) areaCm2 *= num(settings.board_area_pfc_factor, 1.15);
    areaCm2 *= 1 + num(settings.board_area_per_output, 0.08) * (outputs.length - 1);
    estimated = true;
  }
  const mm2 = areaCm2 * 100;
  const ratio = 1.6;
  const finalHeight = estimated ? Math.sqrt(mm2 / ratio) : height;
  const finalWidth = estimated ? finalHeight * ratio : width;
  return {
    width_mm: round(finalWidth, 1),
    height_mm: round(finalHeight, 1),
    area_cm2: round(areaCm2, 1),
    estimated,
    max_component_height_mm: round(pos(model.max_component_height_mm, 0), 1),
    shape: model.board_shape === 'square' ? 'square' : 'rect',
    mounting_holes: 4,
    isolated,
    outputs: outputs.length,
    blocks: [
      { key: 'input', label: model.input_type === 'ac' ? 'ورودی AC' : 'ورودی DC', side: 'left', share: 0.22 },
      { key: 'transformer', label: 'ترانس / ایزولاسیون', side: 'center', share: 0.2, visible: isolated },
      { key: 'switch', label: 'سوئیچینگ', side: 'center', share: 0.28 },
      { key: 'outputs', label: `خروجی ×${outputs.length}`, side: 'right', share: 0.3 },
    ],
  };
}

export function calculateBoardEstimate(model = {}, settings = {}, extra = {}) {
  const warnings = [];
  const outputs = normalizeBoardOutputs(model.outputs);
  const nOutputs = Math.max(1, outputs.length);
  const outputPower = outputs.reduce((sum, o) => sum + o.voltage_v * o.current_a, 0);
  const declaredPower = pos(model.power_w, 0);
  const power = Math.max(1, declaredPower || outputPower || 100);
  const inputType = model.input_type === 'dc' ? 'dc' : 'ac';
  const inputVoltage = pos(model.input_voltage_v, 0);
  const isolatedCount = outputs.filter((o) => o.isolated).length;
  const fullyIsolated = isolatedCount === nOutputs;
  const inputIsolated = model.input_isolated === true;

  /* ---- راندمان و جریان ورودی ---- */
  const etaTable = settings.board_eta || {};
  const eta = !fullyIsolated && !inputIsolated
    ? num(etaTable.non_isolated, 0.92)
    : power <= 100 ? num(etaTable.isolated_le_100, 0.85) : power <= 300 ? num(etaTable.isolated_le_300, 0.88) : num(etaTable.isolated_gt_300, 0.90);
  const inputCurrentComputed = inputVoltage > 0 ? outputPower / (eta * inputVoltage) : power / eta / (inputType === 'ac' ? 220 : 24);
  const declaredInputCurrent = pos(model.input_current_a, 0);
  const inputCurrent = declaredInputCurrent > 0 ? declaredInputCurrent : inputCurrentComputed;
  if (declaredInputCurrent > 0 && inputCurrentComputed > 0
    && Math.abs(declaredInputCurrent - inputCurrentComputed) / inputCurrentComputed > 0.25) {
    warnings.push(`جریان ورودی واردشده (${round(declaredInputCurrent, 2)}A) با توان و ولتاژ ورودی نمی‌خواند؛ عدد محاسبه‌شده ${round(inputCurrentComputed, 2)}A است.`);
  }
  if (outputPower > 0 && declaredPower > 0 && Math.abs(outputPower - declaredPower) / declaredPower > 0.15) {
    warnings.push(`جمع توان خروجی‌ها (${round(outputPower, 1)}W) با توان مبدل (${round(declaredPower, 1)}W) اختلاف بیش از ۱۵٪ دارد.`);
  }

  /* ---- ترتیب‌بندی: کاتالوگ خروجی و ویژگی‌ها ---- */
  const features = [...new Set((Array.isArray(model.features) ? model.features : [])
    .map((item) => BOARD_FEATURE_ALIASES[String(item)] || String(item))
    .filter((item) => BOARD_FEATURES[item]))];
  if (nOutputs >= 2 && !features.includes('multi_out')) features.push('multi_out');

  /* ---- هندسه ---- */
  const geometry = buildBoardGeometry({ ...model, outputs, power_w: power }, settings);
  const areaCm2 = geometry.area_cm2;

  /* ---- ساعت مهندسی ---- */
  const topoFactor = !fullyIsolated && !inputIsolated
    ? num(settings.board_topo_non_isolated, 0.8)
    : power <= 150 ? num(settings.board_topo_isolated_small, 1) : power <= 400 ? num(settings.board_topo_isolated_medium, 1.2) : num(settings.board_topo_isolated_large, 1.35);
  const hoursPower = Math.min(num(settings.board_power_hours_max, 90), (num(settings.board_power_hours_base, 6) + num(settings.board_power_hours_per_watt, 0.05) * power) * topoFactor);
  const hoursInput = (inputType === 'ac' ? num(settings.board_input_hours_ac, 14) : num(settings.board_input_hours_dc, 2))
    + (model.wide_input === true ? num(settings.board_input_hours_wide, 4) : 0);
  const hoursOutputs = num(settings.board_output_hours_per_extra, 6) * (nOutputs - 1)
    + num(settings.board_output_hours_per_isolated, 6) * isolatedCount
    + num(settings.board_output_hours_high_current, 4) * outputs.filter((o) => o.current_a > num(settings.board_high_current_a, 10)).length;
  const layerFactor = (settings.board_layer_factors && num(settings.board_layer_factors[String(model.layers)], 0)) || BOARD_LAYER_FACTORS[Number(model.layers)] || 1.6;
  const hoursLayout = (areaCm2 / num(settings.board_layout_area_divisor, 50)) * num(settings.board_layout_multiplier, 4) * layerFactor;
  const featureHoursConfig = settings.board_feature_hours || {};
  const hoursFeatures = features.reduce((sum, key) => sum + num(featureHoursConfig[key], BOARD_FEATURES[key].hours), 0);
  const hoursCore = num(settings.board_base_hours, 12) + hoursPower + hoursInput + hoursOutputs + hoursLayout + hoursFeatures;
  const validationFactor = num(settings.board_validation_factor, 1.3);
  const riskFactor = num(settings.board_risk_factor, 1.15);
  const hoursTotal = hoursCore * validationFactor * riskFactor;

  /* ---- بهای طراحی (NRE) ---- */
  const rateHour = pos(settings.board_rate_hour_rial, 3500000);
  const nreRial = hoursTotal * rateHour;
  const fixtureRial = pos(settings.board_fixture_base_rial, 30000000) + pos(settings.board_fixture_per_output_rial, 4000000) * nOutputs;
  const bomRial = (pos(settings.board_bom_fixed_rial, 3000000) + pos(settings.board_bom_per_watt_rial, 120000) * power)
    * (fullyIsolated || inputIsolated ? 1 : num(settings.board_bom_non_isolated_factor, 0.85))
    * (1 + num(settings.board_bom_per_output, 0.12) * (nOutputs - 1));
  const featureComponents = features.reduce((sum, key) => sum + num((settings.board_feature_components || {})[key], BOARD_FEATURES[key].components), 0);
  const components = pos(settings.board_components_base, 30) + num(settings.board_components_per_watt, 0.18) * power
    + num(settings.board_components_per_output, 12) * (nOutputs - 1) + featureComponents;
  const assemblyRial = pos(settings.board_assembly_fixed_rial, 4000000) + pos(settings.board_assembly_per_component_rial, 60000) * components;
  const samplesCount = Math.max(0, num(settings.board_samples_count, 3));
  const samplesRial = samplesCount * (bomRial * num(settings.board_sample_bom_multiplier, 1.15) + assemblyRial);
  const rawDesignCost = nreRial + fixtureRial + samplesRial;

  const designProfit = num(settings.board_profit_percent, 30);
  const valueFactor = Math.max(1, num(settings.board_value_factor, 6));
  const lightFactor = Math.max(0.1, num(settings.board_light_design_factor, 4));
  const fullDataMultiplier = Math.max(1, num(settings.board_full_data_multiplier, 1.5));
  const designRounding = Math.max(1000, num(settings.board_price_rounding_rial, 10000000));
  const delivery = model.delivery === 'full_data' ? 'full_data' : 'standard';
  const designCost = rawDesignCost * valueFactor;
  const designPriceStandard = roundTo(designCost * (1 + designProfit / 100), designRounding);
  const designPrice = delivery === 'full_data' ? roundTo(designPriceStandard * fullDataMultiplier, designRounding) : designPriceStandard;
  const designPriceLight = roundTo(rawDesignCost * lightFactor * (1 + designProfit / 100), designRounding);

  /* ---- قیمت هر عدد ---- */
  const quantity = Math.max(1, Math.min(9999, Math.trunc(pos(extra.quantity, 1) || 1)));
  const qtyFactor = boardQtyFactor(quantity, settings);
  const unitCost = (bomRial + assemblyRial) * qtyFactor;
  const unitRounding = Math.max(1000, num(settings.board_unit_rounding_rial, 500000));
  const unitSale = roundTo(unitCost * (1 + num(settings.board_prod_profit_percent, designProfit) / 100), unitRounding);
  const productionTotal = unitSale * quantity;
  const totalSale = designPrice + productionTotal;

  const lines = [
    { key: 'design', label: delivery === 'full_data' ? 'طراحی برد + تحویل کامل دیتا و دایاگرام' : 'طراحی برد (NRE)', amount_rial: designPrice, kind: 'design' },
    { key: 'production', label: `ساخت ${quantity} عدد برد`, amount_rial: productionTotal, kind: 'production' },
  ];

  return {
    valid: true,
    engine_version: CALCULATOR_ENGINE_VERSION,
    calculator_type: 'board',
    delivery,
    power: {
      output_power_w: round(outputPower, 2),
      declared_power_w: round(power, 2),
      eta: round(eta, 3),
      input_type: inputType,
      input_voltage_v: round(inputVoltage, 2),
      input_current_a: round(inputCurrent, 2),
      input_current_computed_a: round(inputCurrentComputed, 2),
      input_current_source: declaredInputCurrent > 0 ? 'customer' : 'computed',
      input_isolated: inputIsolated,
      fully_isolated: fullyIsolated,
      isolated_outputs: isolatedCount,
      outputs: outputs.map((o) => ({ ...o, power_w: round(o.voltage_v * o.current_a, 2) })),
      outputs_count: nOutputs,
    },
    hours: {
      base: num(settings.board_base_hours, 12),
      power: round(hoursPower, 2),
      input: round(hoursInput, 2),
      outputs: round(hoursOutputs, 2),
      layout: round(hoursLayout, 2),
      features: round(hoursFeatures, 2),
      core: round(hoursCore, 2),
      total: round(hoursTotal, 2),
      rate_hour_rial: rateHour,
    },
    features: features.map((key) => ({ key, label: BOARD_FEATURES[key].label, hours: num(featureHoursConfig[key], BOARD_FEATURES[key].hours) })),
    layers: [2, 4, 6, 8].includes(Number(model.layers)) ? Number(model.layers) : 2,
    layer_factor: layerFactor,
    design: {
      nre_rial: round(nreRial),
      fixture_rial: round(fixtureRial),
      samples_rial: round(samplesRial),
      samples_count: samplesCount,
      raw_cost_rial: round(rawDesignCost),
      value_factor: valueFactor,
      light_factor: lightFactor,
      full_data_multiplier: fullDataMultiplier,
      cost_rial: round(designCost),
      price_standard_rial: designPriceStandard,
      price_light_rial: designPriceLight,
      price_rial: designPrice,
      profit_percent: designProfit,
      rounding_rial: designRounding,
    },
    unit: {
      bom_rial: round(bomRial),
      assembly_rial: round(assemblyRial),
      components: round(components, 0),
      qty_factor: qtyFactor,
      cost_rial: round(unitCost),
      sale_rial: unitSale,
      rounding_rial: unitRounding,
      profit_percent: num(settings.board_prod_profit_percent, designProfit),
    },
    geometry,
    lines,
    total_rial: totalSale,
    sale: {
      quantity,
      qty_factor: qtyFactor,
      design_sale_rial: designPrice,
      unit_sale_rial: unitSale,
      production_total_rial: productionTotal,
      total_sale_rial: totalSale,
      profit_percent: designProfit,
    },
    warnings,
  };
}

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
 * هر دو باید true باشند؛ در غیر این صورت پیام دقیق برمی‌گردانیم تا کاربر
 * نداند کدام کلید خاموش است و مدیر با یک نگاه بفهمد.
 */
async function publicStatus() {
  const { data, error } = await service.rpc('fn_calculator_public_status');
  if (error) throw dbError('public_status', error);
  const enabled = Boolean(data?.enabled);
  const calibrated = Boolean(data?.calibrated);
  const boardEnabled = Boolean(data?.board_enabled);
  const boardCalibrated = Boolean(data?.board_calibrated);
  return {
    transformer_visible: enabled && calibrated,
    board_visible: boardEnabled && boardCalibrated,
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
     می‌شود تا «همان ورودی، همان خروجی» در هر دو محیط تضمین شود. */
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
