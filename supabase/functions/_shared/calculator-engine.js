export const CALCULATOR_ENGINE_VERSION = 'calculator-engine-1.4.2';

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
  // Mylar is applied once after each winding; finishing and core wraps are
  // added separately. Roll length defaults to 66m and can be configured.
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
  if (positive(component?.current_sale_rial) <= 0) pushError(errors, `${label.toUpperCase()}_PRICE_MISSING`, `قیمت فروش روز ${faLabel} در انبار ثبت نشده است.`);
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
    if (positive(tape?.current_sale_rial) <= 0) pushError(errors, 'TAPE_PRICE_MISSING', 'قیمت فروش روز چسب انتخابی در انبار ثبت نشده است.');
  } else {
    // Migration 158: tape cost must never silently vanish — a missing tape item is a hard error.
    pushError(errors, 'TAPE_ITEM_MISSING', 'قلم انبار چسب مایلار انتخاب نشده است؛ در تنظیمات نسخه فرمول «قلم پیش‌فرض نوار مایلار» یا در همان بوبین «قلم انبار چسب این بوبین» را ثبت کنید تا هزینه چسب لحاظ شود.');
  }


  geometry.wire_usage.forEach((usage) => {
    const wire = wireMap.get(usage.wire_id);
    if (!wire?.warehouse_item_id) pushError(errors, 'WIRE_WAREHOUSE_UNMAPPED', `سیم ${wireLabel(wire)} به قلم انبار متصل نشده است.`);
    else if (!isGramUnit(wire?.unit)) pushError(errors, 'WIRE_UNIT_INVALID', `واحد قلم انبار سیم ${wireLabel(wire)} باید «گرم» باشد.`);
    if (positive(wire?.current_sale_rial) <= 0) pushError(errors, 'WIRE_PRICE_MISSING', `قیمت فروش روز سیم ${wireLabel(wire)} در انبار ثبت نشده است.`);
  });

  const coreCostRial = positive(core?.current_sale_rial);
  const bobbinCostRial = positive(bobbin?.current_sale_rial);
  // Fresh warehouse sale price is the sole basis; legacy copper override is ignored.
  const copperPricePerG = 0;
  const wireUnitCostRial = (wire) => positive(wire?.current_sale_rial);
  const wireCostRial = geometry.wire_usage.reduce((sum, usage) => sum + usage.required_g / geometry.quantity * wireUnitCostRial(wireMap.get(usage.wire_id)), 0);
  const speed = positive(settings.winding_speed_turns_per_minute);
  if (!speed) pushError(errors, 'WINDING_SPEED_MISSING', 'سرعت دستگاه سیم‌پیچی باید در تنظیمات بیشتر از صفر باشد.');
  if (!positive(settings.labor_hour_rial)) pushError(errors, 'LABOR_RATE_MISSING', 'نرخ دستمزد ساعتی باید در تنظیمات بیشتر از صفر باشد.');
  const machineMinutes = speed > 0 ? geometry.total_turns / speed : 0;
  const setupMinutes = geometry.rows.length * 0.5;
  const windingMinutes = machineMinutes + setupMinutes;
  const assemblyMinutes = 0.5;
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
      unit_cost_source: 'warehouse_sale',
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
  if (tape && !tapeIsMeter && tapeRollLengthM <= 0) pushError(errors, 'TAPE_ROLL_LENGTH_INVALID', 'طول رول مایلار در تنظیمات باید بیشتر از صفر باشد.');
  const tapeItemPriceRial = positive(tape?.current_sale_rial);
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
    // Inventory is expressed in the warehouse item's own unit, never meters
    // against a roll quantity. Non-meter items retain the existing 66m/roll
    // convention used by pricing. Round UP to avoid under-reservation.
    const tapePerUnit = tapeIsMeter ? tapeLengthPerUnitM : (tapeRollLengthM > 0 ? tapeLengthPerUnitM / tapeRollLengthM : 0);
    const ceil9 = (x) => Math.ceil(x * 1e9) / 1e9;
    if (tapePerUnit > 0) requirements.push({ component_role: 'tape', label: tape.model_code || 'چسب/نوار مایلار', warehouse_code: tape.warehouse_code || null, warehouse_item_id: tape.warehouse_item_id, quantity_per_unit: ceil9(tapePerUnit), quantity_total: ceil9(tapePerUnit * geometry.quantity), unit: tape.unit });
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
      if (existing.component_role !== requirement.component_role || normalizedUnit(existing.unit) !== normalizedUnit(requirement.unit)) {
        pushError(errors, 'WAREHOUSE_ITEM_ROLE_CONFLICT', 'یک قلم انبار برای قطعات با نقش یا واحد متفاوت انتخاب شده است؛ اتصال کالاها را اصلاح کنید.');
        continue;
      }
      existing.quantity_per_unit = round(existing.quantity_per_unit + requirement.quantity_per_unit, 9);
      existing.quantity_total = round(existing.quantity_total + requirement.quantity_total, 9);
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
      engine_version: CALCULATOR_ENGINE_VERSION,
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
      machine_minutes: round(machineMinutes),
      setup_minutes: round(setupMinutes),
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

/* ============================================================================
   Board (power-supply) design calculator — ورژن ۲ موتور برد
   فرمول: ساعت مهندسی → بهای طراحی × ضریب ارزش → قیمت طراحی + قیمت هر عدد
   همهٔ اعداد از config فرمول (کلیدهای board_*) خوانده می‌شوند.
   ========================================================================== */
export const BOARD_FEATURES = {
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
export function normalizeBoardOutputs(raw) {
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
export function buildBoardGeometry(model, settings = {}) {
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
