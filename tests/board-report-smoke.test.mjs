// smoke: build the board report HTML with sample data and check key sections
import { buildBoardReportHtml } from '../src/modules/calculator/calculatorReports.js';
const sample = {
  code: 'BRD-TEST-001',
  projectTitle: 'پاور ۱۲ ولت ۸ آمپر',
  customerName: 'مشتری تست',
  customerPhone: '09120000000',
  result: {
    delivery: 'full_data',
    layers: 4,
    features: [{ key: 'pfc', label: 'اصلاح ضریب توان (PFC)' }, { key: 'emi', label: 'فیلتر EMI' }],
    power: { declared_power_w: 100, input_type: 'ac', input_voltage_v: 220, input_current_a: 0.6, input_current_source: 'engine', fully_isolated: true, outputs: [{ voltage_v: 12, current_a: 8, isolated: true }] },
    geometry: { width_mm: 80, height_mm: 60, area_cm2: 48, max_component_height_mm: 30, estimated: false, isolated: true, outputs: 1 },
    hours: { total: 108.9 },
    design: { price_rial: 384000000 },
    unit: { sale_rial: 2950000 },
    sale: { quantity: 10, unit_sale_rial: 2950000, total_sale_rial: 413000000 },
    lines: [{ key: 'design', label: 'طراحی مهندسی', amount_rial: 384000000 }, { key: 'unit', label: 'ساخت هر عدد × ۱۰', amount_rial: 29000000 }],
  },
};
const html = buildBoardReportHtml(sample);
const checks = [
  ['doctype', html.startsWith('<!doctype html>')],
  ['rtl', html.includes('dir="rtl"')],
  ['title', html.includes('گزارش برآورد طراحی برد')],
  ['doc code', html.includes('BRD-TEST-001')],
  ['customer', html.includes('مشتری تست')],
  ['phone', html.includes('09120000000')],
  ['svg diagram', html.includes('<svg')],
  ['sections', html.includes('مشخصات سفارش') && html.includes('ریز برآورد هزینه') && html.includes('قیمت فروش')],
  ['features', html.includes('اصلاح ضریب توان (PFC)')],
  ['full_data note', html.includes('تحویل کامل دیتا')],
  ['total', html.includes('جمع کل پروژه')],
  ['footer page', html.includes('Page')],
];
let fail = 0;
for (const [name, ok] of checks) { console.log((ok ? '  ok  ' : ' FAIL ') + name); if (!ok) fail++; }
if (fail) { console.error('BOARD_REPORT_FAIL', fail); process.exit(1); }
console.log('BOARD_REPORT_OK');
