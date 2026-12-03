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
const BOARD_FEATURE_LABELS = { isolation: 'عایق ایمنی', pfc: 'اصلاح ضریب توان (PFC)', digital: 'کنترل دیجیتال', communication: 'ارتباطات و پایش', protection: 'زنجیره حفاظت', emi: 'سازگاری الکترومغناطیسی (EMI)', thermal: 'مدیریت حرارتی' };
export function calculateBoardEstimate(model = {}, settings = {}, extra = {}) {
  const lines = [];
  const base = positive(settings.board_base_design_rial ?? settings.base_design_rial, 300000000);
  lines.push({ key: 'base', label: 'قیمت پایه طراحی', amount_rial: base });
  let total = base;
  const width = Math.max(1, positive(model.width_mm, 100));
  const height = Math.max(1, positive(model.height_mm, 80));
  const areaCm2 = width * height / 100;
  const areaCost = areaCm2 <= 50 ? 0 : areaCm2 <= 100 ? positive(settings.board_area_cost_1_rial, 30000000) : areaCm2 <= 200 ? positive(settings.board_area_cost_2_rial, 70000000) : positive(settings.board_area_cost_3_rial, 120000000);
  if (areaCost) { lines.push({ key: 'area', label: `اندازه برد (${round(areaCm2, 1)} cm²)`, amount_rial: areaCost }); total += areaCost; }
  const power = Math.max(1, positive(model.power_w, 100));
  const powerCost = power <= 100 ? 0 : power <= 300 ? positive(settings.board_power_cost_1_rial, 50000000) : power <= 700 ? positive(settings.board_power_cost_2_rial, 100000000) : positive(settings.board_power_cost_3_rial, 180000000);
  if (powerCost) { lines.push({ key: 'power', label: `توان ${power} وات`, amount_rial: powerCost }); total += powerCost; }
  const layersCost = [2, 4, 6, 8].includes(Number(model.layers)) && Number(model.layers) > 2 ? Number(model.layers) * positive(settings.board_extra_layer_rial, 0) : 0;
  if (layersCost) { lines.push({ key: 'layers', label: `تعداد لایه برد (${Number(model.layers)} لایه)`, amount_rial: layersCost }); total += layersCost; }
  const complexityCosts = { basic: 0, medium: positive(settings.board_complexity_medium_rial, 80000000), advanced: positive(settings.board_complexity_advanced_rial, 180000000) };
  const complexityCost = complexityCosts[model.complexity] || 0;
  if (complexityCost) { lines.push({ key: 'complexity', label: 'پیچیدگی طراحی', amount_rial: complexityCost }); total += complexityCost; }
  const featureCosts = {
    isolation: positive(settings.board_feature_isolation_rial, 30000000),
    pfc: positive(settings.board_feature_pfc_rial, 70000000),
    digital: positive(settings.board_feature_digital_rial, 80000000),
    communication: positive(settings.board_feature_communication_rial, 50000000),
    protection: positive(settings.board_feature_protection_rial, 40000000),
    emi: positive(settings.board_feature_emi_rial, 50000000),
    thermal: positive(settings.board_feature_thermal_rial, 40000000),
  };
  [...new Set(Array.isArray(model.features) ? model.features : [])].forEach((feature) => { const amount = featureCosts[feature] || 0; if (amount) { lines.push({ key: feature, label: BOARD_FEATURE_LABELS[feature] || feature, amount_rial: amount }); total += amount; } });
  const quantity = Math.max(1, Math.trunc(positive(extra.quantity, 1)));
  const profitPercent = Math.max(0, positive(settings.board_profit_percent, 30));
  const rounding = Math.max(1000, positive(settings.board_price_rounding_rial, 10000));
  const unitSaleRial = roundTo(total * (1 + profitPercent / 100), rounding);
  return {
    valid: true,
    engine_version: CALCULATOR_ENGINE_VERSION,
    area_cm2: round(areaCm2, 2),
    lines,
    total_rial: total,
    sale: {
      quantity,
      profit_percent: profitPercent,
      unit_sale_rial: unitSaleRial,
      total_sale_rial: unitSaleRial * quantity,
    },
  };
}
