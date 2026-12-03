import { calculateTransformerGeometry, calculateTransformerQuote } from '/home/user/Otomasion2/supabase/functions/_shared/calculator-engine.js';
const core = { id: 'c1', model_code: 'EE25/10/5', center_leg_mm: 6.4, warehouse_item_id: 'wh-c', current_cost_rial: 120000, current_qty: 500, available_qty: 500, unit: 'عدد', assembly_time_seconds: 45 };
const bobbin = { id: 'b1', core_id: 'c1', pins_left: 5, pins_right: 5, mount_orientation: 'عمودی', window_width_mm: 10.28, window_height_mm: 4.3, mean_turn_length_mm: 36, warehouse_item_id: 'wh-b', current_cost_rial: 50000, current_qty: 300, available_qty: 300, unit: 'عدد' };
const wires = [ { id: 'w1', diameter_mm: 0.25, awg: 30, warehouse_item_id: 'wh-w1', current_cost_rial: 400000, current_qty: 50000, available_qty: 50000, unit: 'گرم' }, { id: 'w2', diameter_mm: 0.4, awg: 26, warehouse_item_id: 'wh-w2', current_cost_rial: 400000, current_qty: 50000, available_qty: 50000, unit: 'گرم' } ];
const windings = [
  { name: 'اولیه', start_pin: 1, end_pin: 2, turns: 50, wire_id: 'w1', strands: 2, arrangement: 'bundle', layer_mode: 'auto', insulation_wraps: 3, direction: 'cw' },
  { name: 'ثانویه', start_pin: 3, end_pin: 4, turns: 20, wire_id: 'w2', strands: 4, arrangement: 'bundle', layer_mode: 'auto', insulation_wraps: 3, direction: 'ccw' },
  { name: 'سیم‌پیچ ۳', start_pin: 4, end_pin: 5, turns: 50, wire_id: 'w1', strands: 1, arrangement: 'side', layer_mode: 'auto', insulation_wraps: 3, direction: 'cw' },
];
const settings = { packing_factor: 0.4, inter_winding_insulation_mm: 0.05, insulation_wraps_per_layer: 3, finishing_tape_wraps: 3, core_tape_wraps: 2, mylar_tape_roll_length_m: 66, copper_density_g_cm3: 8.96, profit_percent: 30, price_rounding_rial: 10000, minimum_production_quantity: 100 };
const tape = { id: 't1', warehouse_item_id: 'wh-t', unit: 'متر', current_cost_rial: 25000, current_qty: 400, available_qty: 400 };
for (const [type, qty] of [['sample', 1], ['production', 100]]) {
  const g = calculateTransformerGeometry({ core, bobbin, wires, windings, settings, orderType: type, quantity: qty });
  const q = calculateTransformerQuote({ core, bobbin, wires, tape, windings, settings, orderType: type, quantity: qty });
  console.log(type, 'occupancy=', g.occupancy_percent, '| باند هر سیم‌پیچ(م):', g.rows.map(r => (r.winding_insulation_mm !== undefined ? '' : '')).join(''), '| نوار سیم‌پیچ‌ها=', (g.mylar_tape_length_per_unit_m - g.finishing_tape_length_per_unit_m).toFixed(4), '| نوار پایانی=', g.finishing_tape_length_per_unit_m, '| دور هسته=', g.core_tape_length_per_unit_m, '| جمع هر عدد=', (g.mylar_tape_length_per_unit_m + g.core_tape_length_per_unit_m).toFixed(4), 'متر | rolls=', g.mylar_tape_rolls_needed, '| tape_cost(ریال)=', q.pricing.tape_cost_rial, '| tape_length=', q.pricing.tape_length_per_unit_m);
  g.rows.forEach(r => console.log('   ', r.name, 'لایه', r.calculated_layers, 'build', r.build_mm));
}
