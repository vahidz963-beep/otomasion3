import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  Calculator,
  CheckCircle2,
  CircuitBoard,
  ClipboardList,
  Database,
  FileText,
  Layers3,
  Link2,
  PackagePlus,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Settings2,
  ShieldCheck,
  Trash2,
  Warehouse,
  X,
  Zap,
} from 'lucide-react';
import { useAuth } from '../../auth/AuthProvider';
import { formatJalaliDateTime, formatNumber, formatToman } from '../../lib/formatters';
import { ARYAMAN_FONT_FAMILY_CSS, buildAryamanFontFaceCss } from '../../lib/typography';
import {
  calculateBoard,
  calculateTransformer,
  confirmTransformer,
  consumeCalculatorQuote,
  convertCalculatorQuoteToAm,
  createCalculatorConsumable,
  getCalculatorAdminSettings,
  getCalculatorCatalog,
  getCalculatorQuote,
  listCalculatorQuotes,
  listTransformerQuotes,
  listBoardQuotes,
  listCalculatorArchives,
  changeCalculatorArchive,
  promoteCalculatorQuote,
  publishTransformerFormula,
  publishBoardFormula,
  previewTransformerFill,
  releaseCalculatorQuote,
  reserveCalculatorQuote,
  saveCalculatorComponent,
  setCalculatorPublicBoardFlag,
  setCalculatorPublicFlag,
} from '../../lib/calculatorApi';
import { buildPinDiagramSvg, buildWindowFillSvg } from './calculatorVisuals';
import { openBoardPdfReport, openTransformerPdfReport } from './calculatorReports';
import './CalculatorModule.css';

const DEFAULT_WINDINGS = [
  { id: 1, name: 'اولیه', start_pin: 1, end_pin: 2, turns: 100, wire_id: '', strands: 1, arrangement: 'side', layer_mode: 'auto', requested_layers: 1, insulation_wraps: 3, direction: 'cw' },
  { id: 2, name: 'ثانویه', start_pin: 3, end_pin: 4, turns: 20, wire_id: '', strands: 1, arrangement: 'side', layer_mode: 'auto', requested_layers: 1, insulation_wraps: 3, direction: 'ccw' },
];

const STATUS_LABELS = {
  draft: 'پیش‌نویس', calculated: 'محاسبه‌شده', submitted: 'ارسال‌شده', approved: 'تأییدشده', paid: 'پرداخت‌شده',
  reserved: 'مواد رزرو شد', in_production: 'در تولید', produced: 'تولید پایان یافت', cancelled: 'لغوشده', expired: 'منقضی',
};

const KIND_LABELS = { core: 'هسته', bobbin: 'بوبین', wire: 'سیم مسی لاکی', tape: 'چسب مایلار' };

function htmlEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function formatWireLabel(diameterMm, awg) {
  return `${formatNumber(diameterMm)} mm${awg ? ` (AWG ${formatNumber(awg)})` : ''}`;
}

function normalizedUnit(value) {
  return String(value || '').trim().toLowerCase();
}

function isCompatibleWarehouseUnit(kind, value) {
  const unit = normalizedUnit(value);
  if (kind === 'wire') return ['گرم', 'g', 'gr', 'gram', 'grams'].includes(unit);
  if (kind === 'tape') return ['متر', 'm', 'meter', 'meters'].includes(unit);
  return ['عدد', 'piece', 'pieces', 'pcs', 'pc'].includes(unit);
}

function ErrorNotice({ message, onClose }) {
  if (!message) return null;
  return <div className="calc-notice error" role="alert"><AlertTriangle size={18}/><span>{message}</span>{onClose && <button type="button" onClick={onClose}><X size={16}/></button>}</div>;
}

function SuccessNotice({ message, onClose }) {
  if (!message) return null;
  return <div className="calc-notice success" role="status"><CheckCircle2 size={18}/><span>{message}</span>{onClose && <button type="button" onClick={onClose}><X size={16}/></button>}</div>;
}

function LoadingBlock({ text = 'در حال دریافت اطلاعات...' }) {
  return <div className="calc-loading"><RefreshCw className="spin" size={22}/><span>{text}</span></div>;
}

function Field({ label, children, hint, className = '' }) {
  return <label className={`calc-field ${className}`}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

function Modal({ title, children, onClose, wide = false }) {
  return <div className="calc-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className={`calc-modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
      <header><h3>{title}</h3><button type="button" onClick={onClose} aria-label="بستن"><X/></button></header>
      {children}
    </section>
  </div>;
}

function Hero({ designer, setDesigner, section, setSection, canSettings }) {
  return <>
    <section className="calc-hero">
      <div className="calc-hero-copy">
        <span className="calc-eyebrow"><Calculator size={17}/> مرکز محاسبه</span>
        <h1>طراحی، قیمت‌گذاری و اتصال تولید</h1>
      </div>
      <div className="calc-designer-switch" aria-label="انتخاب طراح">
        <button type="button" className={designer === 'transformer' ? 'active' : ''} onClick={() => { setDesigner('transformer'); setSection('design'); }}><Layers3/>طراح ترانس</button>
        <button type="button" className={designer === 'board' ? 'active' : ''} onClick={() => { setDesigner('board'); setSection('design'); }}><CircuitBoard/>طراح برد</button>
      </div>
    </section>
    <nav className="calc-tabs" aria-label="بخش‌های مرکز محاسبه">
      <button type="button" className={section === 'design' ? 'active' : ''} onClick={() => setSection('design')}><Calculator/>محاسبه</button>
      <button type="button" className={section === 'orders' ? 'active' : ''} onClick={() => setSection('orders')}><ClipboardList/>سفارش‌های ترانس</button>
      <button type="button" className={section === 'board-orders' ? 'active' : ''} onClick={() => setSection('board-orders')}><CircuitBoard/>سفارش‌های برد</button>
      <button type="button" className={section === 'catalog' ? 'active' : ''} onClick={() => setSection('catalog')}><Database/>مدل‌ها و اتصال انبار</button>
      {canSettings && <button type="button" className={section === 'settings' ? 'active' : ''} onClick={() => setSection('settings')}><Settings2/>تنظیمات محاسبه</button>}
    </nav>
  </>;
}

function InventoryStatus({ row, compact = false }) {
  if (!row) return <span className="calc-stock-state neutral">ثبت نشده</span>;
  const sufficient = Boolean(row.sufficient);
  return <span className={`calc-stock-state ${sufficient ? 'ok' : 'bad'}`}>{sufficient ? 'موجود و کافی' : 'ناموجود / ناکافی'}{!compact && <> · نیاز {formatNumber(row.quantity_total)} {row.unit} · قابل رزرو {formatNumber(row.available_qty)} {row.unit}</>}</span>;
}

function InternalPricingBreakdown({ pricing }) {
  if (!pricing) return null;
  const operations = pricing.operation_breakdown || [];
  const wireLines = pricing.wire_cost_lines || [];
  return <section className="calc-confidential-pricing">
    <div className="calc-table-scroll"><table className="calc-pricing-table"><thead><tr><th>عنوان</th><th>مبنای محاسبه</th><th>مبلغ</th></tr></thead><tbody>
      <tr><td>بهای هسته</td><td>۱ عدد برای هر ترانس</td><td>{formatToman(pricing.core_cost_rial)}</td></tr>
      <tr><td>بهای بوبین</td><td>۱ عدد برای هر ترانس</td><td>{formatToman(pricing.bobbin_cost_rial)}</td></tr>
      {wireLines.map((line) => <tr key={line.wire_id}><td>سیم {line.label}</td><td>{formatNumber(line.quantity_per_unit_g)} گرم × {formatToman(line.unit_cost_rial_per_g)}{line.unit_cost_source === 'formula_copper_price' ? ' (قیمت فرمول)' : ''}</td><td>{formatToman(line.amount_rial)}</td></tr>)}
      <tr><td>چسب مایلار</td><td>{formatNumber(pricing.tape_length_per_unit_m)} متر هر عدد × {pricing.tape_price_basis === 'per_roll' ? `بهای رول ${formatNumber(pricing.tape_roll_length_m)}متری (هر متر ${formatToman(pricing.tape_price_per_meter_rial)})` : 'بهای متر'}</td><td>{formatToman(pricing.tape_cost_rial)}</td></tr>
      <tr><td>دستمزد</td><td>{pricing.machine_minutes != null && <>دستگاه {formatNumber(pricing.machine_minutes)} + تنظیم {formatNumber(pricing.setup_minutes)} + مونتاژ {formatNumber(pricing.assembly_minutes)} = </>}{formatNumber(pricing.labor_minutes)} دقیقه برای هر ترانس · نرخ ساعتی {formatToman(pricing.labor_hour_rial)}</td><td>{formatToman(pricing.labor_cost_rial)}</td></tr>
      {operations.map((line) => <tr key={line.key}><td>{line.label}</td><td>عملیات هر عدد</td><td>{formatToman(line.amount_rial)}</td></tr>)}
      <tr className="subtotal"><td>بهای مستقیم</td><td>قطعات + کار + عملیات</td><td>{formatToman(pricing.direct_cost_rial)}</td></tr>
      <tr><td>سربار</td><td>{formatNumber(pricing.overhead_percent)}٪</td><td>{formatToman(pricing.overhead_cost_rial)}</td></tr>
      <tr className="subtotal"><td>بهای تمام‌شده</td><td>مبنای قیمت‌گذاری</td><td>{formatToman(pricing.total_cost_rial)}</td></tr>
      <tr><td>سود افزایشی</td><td>{formatNumber(pricing.profit_percent)}٪</td><td>{formatToman(pricing.profit_amount_rial)}</td></tr>
      <tr><td>افزایش سفارش نمونه</td><td>ضریب {formatNumber(pricing.sample_multiplier)}</td><td>{formatToman(pricing.sample_surcharge_rial)}</td></tr>
      <tr><td>هزینه ستاپ</td><td>یک‌بار برای سفارش</td><td>{formatToman(pricing.setup_fee_rial)}</td></tr>
      <tr className="grand"><td>مبلغ نهایی</td><td>{formatNumber(pricing.quantity)} عدد</td><td>{formatToman(pricing.total_sale_rial)}</td></tr>
    </tbody></table></div>
  </section>;
}

function TransformerDesigner({ catalog, onQuoteSaved }) {
  const cores = catalog?.cores || [];
  const wires = catalog?.wires || [];
  const [coreId, setCoreId] = useState('');
  const [bobbinId, setBobbinId] = useState('');
  const [orderType, setOrderType] = useState('sample');
  const [quantity, setQuantity] = useState(1);
  const [customer, setCustomer] = useState({ customer_name: '', customer_phone: '', customer_email: '', project_title: '' });
  const [hasGap, setHasGap] = useState(false);
  const [gapValue, setGapValue] = useState('');
  const [testData, setTestData] = useState({});
  const [windings, setWindings] = useState(DEFAULT_WINDINGS);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState('');
  const [liveFill, setLiveFill] = useState({ loading: false, percent: null, status: 'idle', error: '' });
  const previewSequence = useRef(0);
  const calculationSequence = useRef(0);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const allBobbins = catalog?.bobbins || [];
  const bobbins = useMemo(() => allBobbins.filter((bobbin) => bobbin.core_id === coreId), [allBobbins, coreId]);
  const selectedCore = cores.find((core) => core.id === coreId) || null;
  const selectedBobbin = allBobbins.find((bobbin) => bobbin.id === bobbinId) || null;
  const readyCoreIds = useMemo(() => new Set(allBobbins.filter((bobbin) => bobbin.calculable).map((bobbin) => bobbin.core_id)), [allBobbins]);
  const mappedWires = wires.filter((wire) => wire.calculable);
  const wireById = useMemo(() => new Map(wires.map((wire) => [wire.id, wire])), [wires]);
  const maxPin = selectedBobbin ? Number(selectedBobbin.pins_left) + Number(selectedBobbin.pins_right) : 10;
  const selectedCoreReady = selectedCore?.calculable;
  const selectedBobbinReady = selectedBobbin?.calculable;
  const selectionReady = Boolean(selectedCoreReady && selectedBobbinReady && windings.length && windings.every((row) => {
    const wire = wires.find((item) => item.id === row.wire_id);
    return row.wire_id && wire?.calculable;
  }));
  const technicalPayload = useMemo(() => ({
    core_id: coreId,
    bobbin_id: bobbinId,
    order_type: orderType,
    quantity: Number(quantity),
    has_gap: hasGap,
    gap_value_um: hasGap && Number(gapValue) > 0 ? Number(gapValue) : null,
    windings: windings.map(({ id, ...row }) => row),
  }), [coreId, bobbinId, orderType, quantity, hasGap, gapValue, windings]);
  const calculationPayload = useMemo(() => ({ ...technicalPayload, testData, ...customer }), [technicalPayload, customer, testData]);
  const previewKey = useMemo(() => JSON.stringify(technicalPayload), [technicalPayload]);
  const calculationKey = useMemo(() => JSON.stringify(calculationPayload), [calculationPayload]);

  useEffect(() => {
    const sequence = ++previewSequence.current;
    if (!selectionReady) {
      setLiveFill({ loading: false, percent: null, status: 'idle', error: '' });
      return undefined;
    }
    setLiveFill((current) => ({ ...current, loading: true, error: '' }));
    const timer = window.setTimeout(async () => {
      try {
        const data = await previewTransformerFill(technicalPayload);
        if (sequence !== previewSequence.current) return;
        const percent = Number(data.occupancy_percent);
        setLiveFill({
          loading: false,
          percent: Number.isFinite(percent) ? percent : null,
          status: percent > 100 ? 'danger' : percent >= 90 ? 'warning' : 'ok',
          error: '',
        });
      } catch (previewError) {
        if (sequence !== previewSequence.current) return;
        setLiveFill((current) => ({ ...current, loading: false, error: previewError.message || 'پیش‌نمایش زنده در دسترس نیست' }));
      }
    }, 450);
    return () => window.clearTimeout(timer);
  }, [selectionReady, previewKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    calculationSequence.current += 1;
    setResult(null);
    setSuccess('');
  }, [calculationKey]);

  useEffect(() => {
    if (!windings.some((row) => row.wire_id) && mappedWires[0]) {
      setWindings((current) => current.map((row, index) => ({ ...row, wire_id: mappedWires[Math.min(index, mappedWires.length - 1)]?.id || mappedWires[0].id })));
    }
  }, [mappedWires.length]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setBobbinId('');
    setResult(null);
  }, [coreId]);

  useEffect(() => {
    setWindings((current) => current.map((row, index) => ({ ...row, start_pin: Math.min(Math.max(1, Number(row.start_pin) || index * 2 + 1), maxPin), end_pin: Math.min(Math.max(1, Number(row.end_pin) || index * 2 + 2), maxPin) })));
    setResult(null);
  }, [bobbinId, maxPin]);

  function updateCustomer(key, value) {
    setCustomer((current) => ({ ...current, [key]: value }));
    setResult(null);
  }

  function updateTestData(key, value) {
    setTestData((current) => ({ ...current, [key]: value }));
    setResult(null);
  }

  function updateWinding(id, key, value) {
    setWindings((current) => current.map((row) => row.id === id ? { ...row, [key]: ['turns', 'strands', 'requested_layers', 'start_pin', 'end_pin'].includes(key) ? Number(value) : value } : row));
    setResult(null);
  }

  function addWinding() {
    if (windings.length >= 12) return;
    const id = Math.max(0, ...windings.map((row) => row.id)) + 1;
    const index = windings.length;
    setWindings([...windings, { id, name: `سیم‌پیچ ${index + 1}`, start_pin: Math.min(maxPin, index * 2 + 1), end_pin: Math.min(maxPin, index * 2 + 2), turns: 10, wire_id: mappedWires[0]?.id || '', strands: 1, arrangement: 'side', layer_mode: 'auto', requested_layers: 1, insulation_wraps: 3, direction: 'cw' }]);
    setResult(null);
  }

  async function runCalculation() {
    setError(''); setSuccess('');
    if (!selectionReady) { setError('ابتدا هسته، بوبین و سیم‌های متصل به انبار را کامل انتخاب کنید.'); return; }
    const sequence = ++calculationSequence.current;
    setBusy(true);
    try {
      const data = await calculateTransformer(calculationPayload);
      if (sequence !== calculationSequence.current) return;
      setResult(data);
      if (!data.valid) setError((data.errors || []).map((item) => item.message).join(' '));
    } catch (calculationError) {
      if (sequence === calculationSequence.current) setError(calculationError.message);
    } finally { setBusy(false); }
  }

  async function confirmCalculation() {
    setError(''); setSuccess(''); setConfirmError('');
    if (!result?.valid) { setConfirmError('ابتدا محاسبه معتبر را انجام دهید.'); return; }
    if (!customer.customer_name.trim() || !customer.customer_phone.trim() || !customer.project_title.trim()) {
      setConfirmError('برای تأیید نهایی، نام مشتری، شماره تماس و عنوان پروژه را کامل کنید.');
      return;
    }
    const sequence = ++calculationSequence.current;
    setConfirmBusy(true);
    try {
      const data = await confirmTransformer(calculationPayload);
      if (sequence !== calculationSequence.current) return;
      setResult(data);
      if (data.valid && data.quote) {
        setSuccess(`تأیید نهایی انجام شد؛ سفارش با کد ${data.quote.public_code} در بخش «سفارش‌های ترانس» ثبت شد.`);
        onQuoteSaved?.();
      } else {
        setConfirmError((data.errors || []).map((item) => item.message).join(' ') || 'ثبت نهایی سفارش ناموفق بود.');
      }
    } catch (confirmationError) {
      if (sequence === calculationSequence.current) setConfirmError(confirmationError.message);
    } finally { setConfirmBusy(false); }
  }

  const fillSvg = useMemo(() => result?.engineering ? buildWindowFillSvg(selectedBobbin, result.engineering) : '', [result, selectedBobbin]);
  const pinSvg = useMemo(() => result?.engineering ? buildPinDiagramSvg(selectedBobbin, result.engineering) : '', [result, selectedBobbin]);

  function printReport(kind) {
    if (!result?.engineering || !fillSvg || !pinSvg) return;
    openTransformerPdfReport({
      kind,
      code: result.quote?.public_code || 'PREVIEW',
      docCode: result.quote?.public_code || 'PREVIEW',
      testData,
      quote: result.quote,
      confirmed: Boolean(result.quote),
      customerName: customer.customer_name,
      customerPhone: customer.customer_phone,
      projectTitle: customer.project_title,
      orderType,
      quantity: Number(quantity),
      hasGap,
      gapValueUm: hasGap && Number(gapValue) > 0 ? Number(gapValue) : null,
      core: selectedCore || result.components?.core || {},
      bobbin: selectedBobbin || result.components?.bobbin || {},
      engineering: result.engineering,
      publicResult: result.public_result || {},
      inventory: result.inventory || [],
      pricing: result.pricing || null,
      formulaVersion: result.formula_version || '',
      fillSvg,
      pinSvg,
    });
  }

  return <div className={`calc-design-layout ${confirmBusy ? 'is-confirming' : ''}`}>
    <section className="calc-card calc-input-panel">
      <div className="calc-site-head"><span className="calc-site-num">۱</span><div><h3>اطلاعات محرمانه و شناسه سفارش</h3><small>مشخصات سفارش و مشتری — تنها برای ثبت داخلی و سند نهایی</small></div></div>
      <div className="calc-order-type">
        <button type="button" className={orderType === 'sample' ? 'active' : ''} onClick={() => { setOrderType('sample'); setQuantity(Math.min(99, Math.max(1, Number(quantity)))); setResult(null); }}><strong>سفارش نمونه ترانس</strong><small>۱ – ۹۹ عدد</small></button>
        <button type="button" className={orderType === 'production' ? 'active' : ''} onClick={() => { setOrderType('production'); setQuantity(Math.max(100, Number(quantity))); setResult(null); }}><strong>سفارش تعداد</strong><small>+۱۰۰ عدد</small></button>
      </div>
      <div className="calc-form-grid">
        <Field label="تعداد سفارش">
          <input type="number" min={orderType === 'production' ? 100 : 1} max={orderType === 'sample' ? 99 : undefined} value={quantity} onChange={(event) => { setQuantity(event.target.value); setResult(null); }}/>
        </Field>
        <Field label="عنوان پروژه"><input value={customer.project_title} maxLength={200} onChange={(event) => updateCustomer('project_title', event.target.value)}/></Field>
        <Field label="نام مشتری"><input value={customer.customer_name} maxLength={160} onChange={(event) => updateCustomer('customer_name', event.target.value)}/></Field>
        <Field label="شماره تماس"><input value={customer.customer_phone} maxLength={40} onChange={(event) => updateCustomer('customer_phone', event.target.value)}/></Field>
      </div>
      <div className="calc-site-head second"><span className="calc-site-num">۲</span><div><h3>انتخاب هسته و روش ساخت</h3><small>هسته و بوبین واقعی متصل به انبار؛ بعد از انتخاب، موجودی زندهٔ قابل رزرو نمایش داده می‌شود</small></div></div>
      <div className="calc-form-grid">
        <Field label="مدل هسته" hint={selectedCore ? `موجودی قابل رزرو: ${formatNumber(selectedCore.available_qty)} عدد${selectedCore.warehouse_code ? ` · کد ${selectedCore.warehouse_code}` : ''}` : 'پس از انتخاب، موجودی واقعی انبار نمایش داده می‌شود.'}>
          <select value={coreId} onChange={(event) => setCoreId(event.target.value)}><option value="">انتخاب هسته</option>{cores.map((core) => {
            const ready = (core.calculable) && readyCoreIds.has(core.id);
            return <option key={core.id} value={core.id} disabled={!ready}>{core.model_code}{ready ? '' : ' · نیازمند تکمیل/اتصال انبار'}</option>;
          })}</select>
          {selectedCore && <div className={`calc-select-stock ${Number(selectedCore.available_qty) > 0 ? 'ok' : 'bad'}`}><span>موجودی قابل رزرو: {formatNumber(selectedCore.available_qty)} عدد</span></div>}
        </Field>
        <Field label="مدل بوبین" hint={selectedBobbin ? `موجودی قابل رزرو: ${formatNumber(selectedBobbin.available_qty)} عدد${selectedBobbin.warehouse_code ? ` · کد ${selectedBobbin.warehouse_code}` : ''}` : 'در گزینه فقط تعداد پین و جهت نصب نمایش داده می‌شود.'}>
          <select value={bobbinId} onChange={(event) => setBobbinId(event.target.value)} disabled={!coreId}><option value="">انتخاب بوبین</option>{bobbins.map((bobbin) => { const ready = bobbin.calculable; return <option key={bobbin.id} value={bobbin.id} disabled={!ready}>{bobbin.pins_left}+{bobbin.pins_right} پین · {bobbin.mount_orientation}{ready ? '' : ' · بدون اتصال معتبر انبار'}</option>; })}</select>
          {selectedBobbin && <div className={`calc-select-stock ${Number(selectedBobbin.available_qty) > 0 ? 'ok' : 'bad'}`}><span>موجودی قابل رزرو: {formatNumber(selectedBobbin.available_qty)} عدد</span></div>}
        </Field>
      </div>
      <div className="calc-gap-row">
        <label className="calc-check"><input type="checkbox" checked={hasGap} onChange={(event) => { setHasGap(event.target.checked); setResult(null); }}/><span>هسته دارای گپ است</span></label>
        {hasGap && <label className="calc-gap-input">مقدار گپ (µm)<input type="number" min="1" step="1" placeholder="مثلاً 300" value={gapValue} onChange={(event) => { setGapValue(event.target.value); setResult(null); }}/></label>}
      </div>
      {!selectionReady && <div className="calc-inline-warning"><AlertTriangle/>مدل ناقص یا بدون اتصال انبار دیده می‌شود، اما محاسبه آن غیرفعال است. اتصال را از بخش «مدل‌ها و اتصال انبار» کامل کنید.</div>}
    </section>

    <section className="calc-card calc-winding-panel">
      <div className="calc-site-head"><span className="calc-site-num">۳</span><div><h3>اطلاعات سیم‌پیچ‌ها</h3><small>جدول سیم‌پیچ واقعی؛ با هر تغییر، پرشدگی پنجره به‌صورت زنده به‌روز می‌شود</small></div></div>
      <div className="calc-table-scroll">
        <table className="calc-winding-table has-row-numbers"><thead><tr><th>ردیف</th><th>نام</th><th>شروع</th><th>پایان</th><th>دور</th><th>سیم</th><th>رشته</th><th>لایه</th><th>چسب هر لایه (دور)</th><th>جهت</th><th></th></tr></thead><tbody>{windings.map((row, index) => <tr key={row.id}>
          <td>{formatNumber(index + 1)}</td>
          <td><input value={row.name} onChange={(event) => updateWinding(row.id, 'name', event.target.value)}/></td>
          <td><select value={row.start_pin} onChange={(event) => updateWinding(row.id, 'start_pin', event.target.value)}>{Array.from({ length: maxPin }, (_, pin) => <option key={pin + 1} value={pin + 1}>{formatNumber(pin + 1)}</option>)}</select></td>
          <td><select value={row.end_pin} onChange={(event) => updateWinding(row.id, 'end_pin', event.target.value)}>{Array.from({ length: maxPin }, (_, pin) => <option key={pin + 1} value={pin + 1}>{formatNumber(pin + 1)}</option>)}</select></td>
          <td><input type="number" min="1" value={row.turns} onChange={(event) => updateWinding(row.id, 'turns', event.target.value)}/></td>
          <td><div className="calc-wire-select"><select value={row.wire_id} onChange={(event) => updateWinding(row.id, 'wire_id', event.target.value)}><option value="">انتخاب</option>{wires.map((wire) => { const ready = wire.calculable; return <option key={wire.id} value={wire.id} disabled={!ready}>{formatWireLabel(wire.diameter_mm, wire.awg)}{ready ? '' : ' · بدون اتصال معتبر انبار'}</option>; })}</select></div></td>
          <td><input type="number" min="1" max="20" value={row.strands} onChange={(event) => updateWinding(row.id, 'strands', event.target.value)}/></td>
          <td><div className="calc-layer-cell"><select value={row.layer_mode} onChange={(event) => updateWinding(row.id, 'layer_mode', event.target.value)}><option value="auto">خودکار</option><option value="manual">دستی</option></select>{row.layer_mode === 'manual' && <input type="number" min="1" value={row.requested_layers} onChange={(event) => updateWinding(row.id, 'requested_layers', event.target.value)}/>}</div></td>
          <td><input type="number" min="0" max="20" title="دور چسب مایلار بعد از پایان همین سیم‌پیچ" value={row.insulation_wraps ?? 3} onChange={(event) => updateWinding(row.id, 'insulation_wraps', event.target.value)}/></td>
          <td><select value={row.direction} onChange={(event) => updateWinding(row.id, 'direction', event.target.value)}><option value="cw">ساعتگرد</option><option value="ccw">پادساعتگرد</option></select></td>
          <td><button type="button" className="calc-icon danger" aria-label="حذف سیم‌پیچ" disabled={windings.length === 1} onClick={() => { setWindings(windings.filter((item) => item.id !== row.id)); setResult(null); }}><Trash2/></button></td>
        </tr>)}</tbody></table>
      </div>
      <div className="calc-winding-footer"><button type="button" className="calc-secondary" onClick={addWinding} disabled={windings.length >= 12}><Plus/>افزودن سیم‌پیچ</button></div>
      <div className={`calc-live-fill ${liveFill.status}`}>
        <div className="calc-live-fill-head"><span><Layers3/>پرشدگی زنده پنجره</span><b>{liveFill.loading ? 'در حال به‌روزرسانی…' : liveFill.percent === null ? '—' : `${formatNumber(liveFill.percent)}٪${liveFill.percent > 100 ? ' — بیش از ظرفیت' : ''}`}</b></div>
        <div className="calc-live-fill-track" role="progressbar" aria-label="درصد پرشدگی پنجره" aria-valuemin="1" aria-valuemax="100" aria-valuenow={liveFill.percent === null ? 1 : Math.min(100, Math.max(1, liveFill.percent))}><span style={{ width: `${liveFill.percent === null ? 0 : Math.min(100, Math.max(1, liveFill.percent))}%` }}/></div>
        <div className="calc-live-fill-scale"><span>۱٪</span><span>۲۵٪</span><span>۵۰٪</span><span>۷۵٪</span><span>۱۰۰٪</span></div>
        <small>{liveFill.error || (selectionReady ? 'با هر تغییر در دور، سیم، رشته یا لایه به‌صورت خودکار محاسبه می‌شود.' : 'برای نمایش نوار، هسته، بوبین و سیم‌ها را کامل انتخاب کنید.')}</small>
      </div>
    </section>

    <section className="calc-card calc-test-panel">
      <div className="calc-site-head"><span className="calc-site-num">۴</span><div><h3>اطلاعات آزمون و تخلیه</h3><small>داده‌های اختیاری آزمون (اندوکتانس و تست الکتریکی) — در صورت پرشدن در دیتاشیت چاپ می‌شود</small></div></div>
      <details className="calc-test-data" open>
        <summary>داده‌های اختیاری آزمون (اندوکتانس و تست الکتریکی) — در صورت پرشدن در دیتاشیت چاپ می‌شود</summary>
        <div className="calc-test-grid">
        <Field label="اندوکتانس اولیه (Primary)"><input value={testData.ind_primary || ''} maxLength={80} placeholder="1.5 - 1.6 mH" onChange={(event) => updateTestData('ind_primary', event.target.value)}/></Field>
        <Field label="شرایط اندازه‌گیری"><input value={testData.ind_primary_condition || ''} maxLength={80} placeholder="10 kHz · 1V" onChange={(event) => updateTestData('ind_primary_condition', event.target.value)}/></Field>
        <Field label="اندوکتانس نشتی (Leakage)"><input value={testData.ind_leakage || ''} maxLength={80} onChange={(event) => updateTestData('ind_leakage', event.target.value)}/></Field>
        <Field label="اندوکتانس ثانویه (Secondary)"><input value={testData.ind_secondary || ''} maxLength={80} onChange={(event) => updateTestData('ind_secondary', event.target.value)}/></Field>
        <Field label="نسبت تبدیل (Turns Ratio)"><input value={testData.turns_ratio || ''} maxLength={80} onChange={(event) => updateTestData('turns_ratio', event.target.value)}/></Field>
        <Field label="Hi-Pot (آزمون عایقی)"><input value={testData.hipot || ''} maxLength={80} placeholder="Pass / Fail" onChange={(event) => updateTestData('hipot', event.target.value)}/></Field>
        <Field label="DCR اولیه"><input value={testData.dcr_primary || ''} maxLength={80} onChange={(event) => updateTestData('dcr_primary', event.target.value)}/></Field>
        <Field label="DCR ثانویه"><input value={testData.dcr_secondary || ''} maxLength={80} onChange={(event) => updateTestData('dcr_secondary', event.target.value)}/></Field>
        <Field label="DCR کمکی"><input value={testData.dcr_auxiliary || ''} maxLength={80} onChange={(event) => updateTestData('dcr_auxiliary', event.target.value)}/></Field>
        </div>
      </details>
      <ErrorNotice message={error} onClose={() => setError('')}/><SuccessNotice message={success} onClose={() => setSuccess('')}/>
      <button type="button" className="calc-primary calc-run" disabled={busy || !selectionReady} onClick={runCalculation}>{busy ? <RefreshCw className="spin"/> : <Calculator/>}{busy ? 'در حال محاسبه امن...' : 'محاسبه و نمایش نتیجه'}</button>
    </section>

    {result?.engineering && <section className="calc-card calc-result-panel">
      <div className="calc-result-head">
        <div><span className={`calc-result-state ${result.valid ? 'ok' : 'bad'}`}>{result.valid ? <CheckCircle2/> : <AlertTriangle/>}{result.valid ? (result.quote ? 'تأیید نهایی و ثبت‌شده' : 'محاسبه معتبر؛ منتظر تأیید نهایی') : 'نیازمند اصلاح'}</span><h2>{selectedCore?.model_code} · {selectedBobbin?.pins_left}+{selectedBobbin?.pins_right} پین · {selectedBobbin?.mount_orientation}</h2><small>{result.quote?.public_code || 'پیش‌نمایش بدون ثبت؛ هنگام تأیید دوباره در سرور محاسبه می‌شود'}</small></div>
      </div>

      <section className="calc-result-category summary">
        <div className="calc-category-title"><span>۱</span><div><h3>خلاصه امکان ساخت، موجودی و قیمت نهایی</h3><small>اطلاعات سریع و قابل ارائه پیش از تأیید سفارش</small></div></div>
        <div className="calc-customer-summary">
          <div><small>اشغال پنجره</small><b>{formatNumber(result.engineering.occupancy_percent)}٪</b></div>
          <div><small>وضعیت ساخت</small><b className={result.valid ? 'ok' : 'bad'}>{result.valid ? 'مجاز' : 'نیازمند اصلاح'}</b></div>
          <div className={`stock-bg ${((result.inventory || []).find((item) => item.component_role === 'core') || {}).sufficient ? 'ok' : 'bad'}`}><small>موجودی هسته</small><InventoryStatus compact row={(result.inventory || []).find((item) => item.component_role === 'core')}/></div>
          <div className={`stock-bg ${((result.inventory || []).find((item) => item.component_role === 'bobbin') || {}).sufficient ? 'ok' : 'bad'}`}><small>موجودی بوبین</small><InventoryStatus compact row={(result.inventory || []).find((item) => item.component_role === 'bobbin')}/></div>
          <div><small>قیمت هر عدد</small><b>{formatToman(result.public_result?.unit_sale_rial)}</b></div>
          <div><small>هزینه ستاپ</small><b>{formatToman(result.public_result?.setup_fee_rial)}</b></div>
          <div><small>تعداد سفارش</small><b>{formatNumber(quantity)} عدد</b></div>
          <div className="total"><small>مبلغ نهایی</small><strong>{formatToman(result.public_result?.total_sale_rial)}</strong></div>
        </div>
        <div className="calc-table-scroll calc-inventory-result"><table><thead><tr><th>قلم مصرفی</th><th>مصرف هر عدد</th><th>نیاز کل</th><th>موجودی قابل رزرو</th><th>وضعیت</th></tr></thead><tbody>{(result.inventory || []).filter((item) => item.component_role !== 'wire').map((item, index) => <tr key={`${item.warehouse_item_id || item.component_role}-${index}`}><td><b>{item.label || (item.component_role === 'core' ? selectedCore?.model_code : item.component_role === 'bobbin' ? `${selectedBobbin?.pins_left}+${selectedBobbin?.pins_right} پین` : item.component_role === 'tape' ? 'چسب مایلار' : 'سیم مسی لاکی')}</b><small>{{ core: 'هسته', bobbin: 'بوبین', tape: 'چسب مایلار', wire: 'سیم' }[item.component_role] || 'ماده مصرفی'}</small></td><td>{formatNumber(item.quantity_per_unit)} {item.unit}</td><td>{formatNumber(item.quantity_total)} {item.unit}</td><td>{formatNumber(item.available_qty)} {item.unit}</td><td><InventoryStatus compact row={item}/></td></tr>)}</tbody></table></div>
      </section>

      <section className="calc-result-category technical">
        <div className="calc-category-title"><span>۲</span><div><h3>پرونده فنی، جدول‌ها و نقشه‌های پیش از تأیید</h3><small>اطلاعات دسته‌بندی‌شده هسته، بوبین، سیم‌پیچی و هندسه</small></div></div>
        <div className="calc-component-summary">
          <article><h4>مشخصات هسته</h4><dl><div><dt>مدل</dt><dd>{selectedCore?.model_code || '—'}</dd></div><div><dt>خانواده</dt><dd>{selectedCore?.family || '—'}</dd></div><div><dt>جنس</dt><dd>{selectedCore?.material || '—'}</dd></div><div><dt>Ae</dt><dd>{selectedCore?.effective_area_mm2 ? `${formatNumber(selectedCore.effective_area_mm2)} mm²` : '—'}</dd></div><div><dt>پایه مرکزی</dt><dd>{selectedCore?.center_leg_mm ? `${formatNumber(selectedCore.center_leg_mm)} mm` : '—'}</dd></div></dl></article>
          <article><h4>مشخصات بوبین</h4><dl><div><dt>پایه‌ها</dt><dd>{selectedBobbin?.pins_left}+{selectedBobbin?.pins_right}</dd></div><div><dt>جهت نصب</dt><dd>{selectedBobbin?.mount_orientation || '—'}</dd></div><div><dt>BW</dt><dd>{formatNumber(selectedBobbin?.window_width_mm)} mm</dd></div><div><dt>HW</dt><dd>{formatNumber(selectedBobbin?.window_height_mm)} mm</dd></div><div><dt>MLT</dt><dd>{formatNumber(selectedBobbin?.mean_turn_length_mm)} mm</dd></div></dl></article>
        </div>
        <div className="calc-metrics">
          <div><small>کنترل سطح مقطع</small><b>{formatNumber(result.engineering.area_percent)}٪</b></div>
          <div><small>کنترل شعاعی</small><b>{formatNumber(result.engineering.radial_percent)}٪</b></div>
          <div><small>طول سیم هر عدد</small><b>{formatNumber(result.engineering.total_length_m)} متر</b></div>
          <div><small>وزن مس هر عدد</small><b>{formatNumber(result.engineering.copper_weight_per_unit_g)} گرم</b></div>
          <div><small>ارتفاع مصرف‌شده</small><b>{formatNumber(result.engineering.total_build_mm)} mm</b></div>
          <div><small>عایق هر لایه</small><b>{formatNumber(result.engineering.insulation_per_layer_mm ?? result.engineering.insulation_mm)} mm</b></div>
          <div><small>نوار مایلار هر عدد</small><b>{formatNumber(result.engineering.mylar_tape_length_per_unit_m)} متر</b></div>
          <div><small>چسب دور هسته هر عدد</small><b>{formatNumber(result.engineering.core_tape_length_per_unit_m)} متر</b></div>
        </div>
        {(result.warnings || []).filter((item) => item.code !== 'WIRE_STOCK_LOW').map((item) => <div className="calc-inline-warning" key={item.code}><AlertTriangle/>{item.message}</div>)}
        <div className="calc-table-scroll calc-technical-result"><table><thead><tr><th>ردیف</th><th>نام</th><th>پین</th><th>دور</th><th>سیم</th><th>رشته</th><th>لایه</th><th>جهت</th><th>طول</th><th>سهم پنجره</th></tr></thead><tbody>{result.engineering.rows.map((row) => <tr key={row.line_no}><td>{formatNumber(row.line_no)}</td><td><b>N{formatNumber(row.line_no)} · {row.name}</b></td><td>{formatNumber(row.start_pin)} ← {formatNumber(row.end_pin)}</td><td>{formatNumber(row.turns)}</td><td>{formatWireLabel(row.wire_diameter_mm, row.awg)}</td><td>{formatNumber(row.strands)}</td><td>{formatNumber(row.calculated_layers)}</td><td>{row.direction === 'ccw' ? 'پادساعتگرد' : 'ساعتگرد'}</td><td>{formatNumber(row.length_m)} متر</td><td>{formatNumber(row.window_share_percent)}٪</td></tr>)}</tbody></table></div>
        <div className="calc-diagram-grid">
          <article className="calc-diagram-card"><header><span>تصویر ۱</span><h3>نقشه پرشدگی سیم‌پیچ‌ها</h3></header><div className="calc-svg-host" dangerouslySetInnerHTML={{ __html: fillSvg }}/><div className="calc-winding-legend">{result.engineering.rows.map((row) => <div key={row.line_no}><i style={{ background: row.color }}/><span><b>N{formatNumber(row.line_no)} · {row.name}</b><small><em>پین {formatNumber(row.start_pin)} تا {formatNumber(row.end_pin)}</em><em>{formatNumber(row.turns)} دور</em><em>{formatWireLabel(row.wire_diameter_mm, row.awg)}</em><em>سهم {formatNumber(row.window_share_percent)}٪</em></small></span></div>)}</div></article>
          <article className="calc-diagram-card pin"><header><span>تصویر ۲</span><h3>نمای بالای پایه و سیم‌پیچی</h3></header><div className="calc-svg-host pin" dangerouslySetInnerHTML={{ __html: pinSvg }}/></article>
        </div>
      </section>

      {result.valid && <div className="calc-final-zone">
        {!result.quote && <div className="calc-confirm-box"><ShieldCheck/><div><b>تأیید و ثبت نهایی</b><p>پس از تأیید، قیمت و موجودی دوباره در سرور بررسی، Snapshot ثابت و سفارش ثبت می‌شود.</p>
          <div className="calc-confirm-totals"><div><small>تعداد سفارش</small><b>{formatNumber(quantity)} عدد</b></div><div><small>قیمت هر واحد</small><b>{formatToman(result.public_result?.unit_sale_rial)}</b></div><div><small>قیمت کل</small><strong>{formatToman(result.public_result?.total_sale_rial)}</strong></div></div>
          {confirmError && <div className="calc-inline-warning"><AlertTriangle/>{confirmError}</div>}
        </div><button type="button" className="calc-primary" disabled={confirmBusy} onClick={confirmCalculation}>{confirmBusy ? <RefreshCw className="spin"/> : <CheckCircle2/>}{confirmBusy ? 'در حال ثبت نهایی…' : 'تأیید نهایی و ثبت سفارش'}</button></div>}
        {result.quote && <div className="calc-confirmed-box"><CheckCircle2/><span><b>سفارش ثبت شد</b><small>کد پیگیری: {result.quote.public_code}</small></span></div>}
      </div>}

      {result.pricing_breakdown_visible && result.pricing && <section className="calc-result-category confidential"><div className="calc-category-title"><span>۳</span><div><h3>ریز محرمانه هزینه‌ها و قیمت‌گذاری</h3><small>فقط با تیک تنظیمات مدیر نمایش داده می‌شود؛ هرگز برای مشتری یا سایت ارسال نمی‌شود</small></div></div><InternalPricingBreakdown pricing={result.pricing}/></section>} 
      {result.valid && <div className="calc-report-actions"><button type="button" onClick={() => printReport('customer')}><FileText/>خروجی PDF مشتری</button><button type="button" onClick={() => printReport('internal')}><Printer/>PDF داخلی کارکنان{result.pricing ? ' + ریز محرمانه' : ''}</button></div>}
    </section>}

  </div>;
}
function BoardDesigner() {
  const emptyOutput = { voltage_v: 12, current_a: 5, isolated: true };
  const [form, setForm] = useState({
    project_title: '', power_w: 100, input_type: 'ac', input_voltage_v: 220, input_current_a: '',
    input_isolated: true, wide_input: false, outputs: [emptyOutput], layers: 2,
    width_mm: '', height_mm: '', max_component_height_mm: 30, board_shape: 'rect',
    delivery: 'standard', features: ['protect', 'emi'], quantity: 10,
  });
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /* برچسب ویژگی‌ها دقیقاً همان متن سایت است تا کاربر در دو محیط یک چیز ببیند */
  const features = [
    ['pfc', 'اصلاح ضریب توان (PFC)'], ['sync', 'یکسوسازی سنکرون'], ['digital', 'کنترل دیجیتال / میکرو'],
    ['comm', 'ارتباطی (RS485/CAN/Modbus)'], ['protect', 'حفاظت‌ها (OVP/OCP/OTP/SCP)'], ['input_ovp', 'حفاظت ولتاژ ورودی'],
    ['emi', 'فیلتر EMI'], ['thermal', 'طراحی حرارتی'], ['cc_ctrl', 'کنترل جریان خروجی (CC)'],
    ['lownoise', 'دقت بالا در نویز و ریپل'], ['adj_vout', 'ولتاژ خروجی قابل تنظیم'], ['multi_out', 'چند خروجی (۲ و بیشتر)'],
    ['battery', 'شارژر باتری'], ['display', 'نمایشگر / رابط کاربری'],
  ];
  const outputPower = form.outputs.reduce((sum, row) => sum + (Number(row.voltage_v) || 0) * (Number(row.current_a) || 0), 0);
  function patchOutput(index, key, value) {
    setForm((current) => ({ ...current, outputs: current.outputs.map((row, i) => (i === index ? { ...row, [key]: value } : row)) }));
  }
  function addOutput() {
    setForm((current) => ({ ...current, outputs: [...current.outputs, { ...emptyOutput, voltage_v: 5, current_a: 2 }] }));
  }
  function removeOutput(index) {
    setForm((current) => ({ ...current, outputs: current.outputs.filter((_, i) => i !== index) }));
  }
  function toggleFeature(key, checked) {
    setForm((current) => ({ ...current, features: checked ? [...current.features, key] : current.features.filter((item) => item !== key) }));
  }
  async function submit() {
    setBusy(true); setError('');
    try {
      const payload = {
        ...form,
        power_w: Number(form.power_w) || outputPower,
        width_mm: Number(form.width_mm) || 0, height_mm: Number(form.height_mm) || 0,
        max_component_height_mm: Number(form.max_component_height_mm) || 0,
        input_current_a: Number(form.input_current_a) || 0,
        quantity: Math.max(1, Number(form.quantity) || 1),
        outputs: form.outputs.map((row) => ({ voltage_v: Number(row.voltage_v) || 0, current_a: Number(row.current_a) || 0, isolated: Boolean(row.isolated) })),
      };
      const response = await calculateBoard(payload);
      setResult(response.result || response);
    } catch (requestError) { setError(requestError.message); } finally { setBusy(false); }
  }
  const r = result?.result || result;
  return <section className="calc-card calc-board">
    <div className="calc-card-title"><div><CircuitBoard/><h2>طراحی برد — برآورد مهندسی</h2></div><span className="calc-sync-badge"><ShieldCheck/>محاسبه سمت سرور</span></div>
    <div className="calc-design-layout">
      <div className="calc-site-head"><span className="calc-site-num">۱</span><div><h3>اطلاعات سفارش و مشتری</h3><small>عنوان پروژه، تعداد و مشخصات تماس — برای ثبت سفارش و سند نهایی</small></div></div>
      <div className="calc-form-grid">
        <Field label="عنوان پروژه" className="span-2"><input value={form.project_title} onChange={(event) => setForm({ ...form, project_title: event.target.value })}/></Field>
        <Field label="تعداد سفارش (عدد)" hint="قیمت هر عدد با پلهٔ تعداد کم می‌شود"><input type="number" min="1" max="9999" value={form.quantity} onChange={(event) => setForm({ ...form, quantity: event.target.value })}/></Field>
        <Field label="نام مشتری"><input value={form.customer_name || ''} onChange={(event) => setForm({ ...form, customer_name: event.target.value })}/></Field>
        <Field label="شماره تماس"><input value={form.customer_phone || ''} onChange={(event) => setForm({ ...form, customer_phone: event.target.value })}/></Field>
        <Field label="ایمیل (اختیاری)"><input type="email" value={form.customer_email || ''} onChange={(event) => setForm({ ...form, customer_email: event.target.value })}/></Field>
      </div>

      <div className="calc-site-head second"><span className="calc-site-num">۲</span><div><h3>ورودی و خروجی‌ها</h3><small>توان مبدل، نوع ورودی (AC یا DC) و خروجی‌های مورد نیاز — جمع توان خروجی: {formatNumber(outputPower, 1)} وات</small></div></div>
      <div className="calc-form-grid">
        <Field label="توان مبدل (W)" hint="اگر خالی بماند، جمع توان خروجی‌ها ملاک است">
          <input type="number" min="0" value={form.power_w} onChange={(event) => setForm({ ...form, power_w: event.target.value })}/>
        </Field>
        <Field label="نوع ورودی">
          <div className="calc-mode-switch calc-board-swtabs">
            <button type="button" className={form.input_type === 'ac' ? 'active' : ''} onClick={() => setForm({ ...form, input_type: 'ac', input_voltage_v: 220 })}>AC ⚡</button>
            <button type="button" className={form.input_type === 'dc' ? 'active' : ''} onClick={() => setForm({ ...form, input_type: 'dc', input_voltage_v: 24 })}>DC 🔋</button>
          </div>
        </Field>
        <Field label="ولتاژ ورودی (V)"><input type="number" min="0" value={form.input_voltage_v} onChange={(event) => setForm({ ...form, input_voltage_v: event.target.value })}/></Field>
        <Field label="جریان ورودی (A) — اختیاری" hint="خالی = محاسبهٔ خودکار از توان و راندمان"><input type="number" min="0" step="0.01" value={form.input_current_a} onChange={(event) => setForm({ ...form, input_current_a: event.target.value })}/></Field>
        <Field label="ایزولاسیون ورودی">
          <select value={form.input_isolated ? 'yes' : 'no'} onChange={(event) => setForm({ ...form, input_isolated: event.target.value === 'yes' })}>
            <option value="yes">ایزوله</option><option value="no">غیرایزوله</option>
          </select>
        </Field>
        <Field label="ورودی پهن (۸۵–۲۶۵V)"><label className="calc-setting-toggle"><input type="checkbox" checked={form.wide_input} onChange={(event) => setForm({ ...form, wide_input: event.target.checked })}/><span><b>{form.wide_input ? 'فعال' : 'خاموش'}</b></span></label></Field>
        <Field label="تعداد لایه PCB"><select value={form.layers} onChange={(event) => setForm({ ...form, layers: Number(event.target.value) })}>{[2, 4, 6, 8].map((item) => <option key={item} value={item}>{formatNumber(item)} لایه</option>)}</select></Field>
      </div>
      <div className="calc-board-outputs">
        <div className="calc-board-outputs-head"><b>خروجی‌ها</b><span className="calc-form-hint">جمع توان خروجی: {formatNumber(outputPower, 1)} وات</span><button type="button" className="calc-secondary" onClick={addOutput}><Plus/>افزودن خروجی</button></div>
        {form.outputs.map((row, index) => (
          <div className="calc-board-output-row" key={index}>
            <span className="calc-board-output-index">{formatNumber(index + 1)}</span>
            <label>ولتاژ (V)<input type="number" min="0" step="0.1" value={row.voltage_v} onChange={(event) => patchOutput(index, 'voltage_v', event.target.value)}/></label>
            <label>جریان (A)<input type="number" min="0" step="0.1" value={row.current_a} onChange={(event) => patchOutput(index, 'current_a', event.target.value)}/></label>
            <label className="calc-check"><input type="checkbox" checked={row.isolated} onChange={(event) => patchOutput(index, 'isolated', event.target.checked)}/><span>ایزول کامل</span></label>
            <button type="button" className="calc-icon-btn" onClick={() => removeOutput(index)} disabled={form.outputs.length <= 1}><Trash2/></button>
          </div>
        ))}
      </div>

      <div className="calc-site-head second"><span className="calc-site-num">۳</span><div><h3>ابعاد و شکل کار</h3><small>عرض و ارتفاع خالی = برآورد خودکار از توان و راندمان</small></div></div>
      <div className="calc-form-grid">
        <Field label="عرض برد (mm) — اختیاری"><input type="number" min="0" value={form.width_mm} onChange={(event) => setForm({ ...form, width_mm: event.target.value })}/></Field>
        <Field label="ارتفاع برد (mm) — اختیاری"><input type="number" min="0" value={form.height_mm} onChange={(event) => setForm({ ...form, height_mm: event.target.value })}/></Field>
        <Field label="حداکثر ارتفاع قطعات (mm)"><input type="number" min="0" value={form.max_component_height_mm} onChange={(event) => setForm({ ...form, max_component_height_mm: event.target.value })}/></Field>
        <Field label="شکل برد"><select value={form.board_shape} onChange={(event) => setForm({ ...form, board_shape: event.target.value })}><option value="rect">مستطیل</option><option value="square">مربع</option></select></Field>
        <Field label="نوع تحویل" hint="تحویل کامل دیتا و دایاگرام = ضریب ۱٫۵">
          <select value={form.delivery} onChange={(event) => setForm({ ...form, delivery: event.target.value })}>
            <option value="standard">طراحی برای ساخت (عادی)</option><option value="full_data">تحویل کامل دیتا و دایاگرام</option>
          </select>
        </Field>
      </div>

      <div className="calc-site-head second"><span className="calc-site-num">۴</span><div><h3>ویژگی‌های پاور</h3><small>هر ویژگی ساعت مهندسی و تعداد قطعات را بالا می‌برد</small></div></div>
      <div className="calc-feature-grid">{features.map(([key, label]) => <label key={key}><input type="checkbox" checked={form.features.includes(key)} onChange={(event) => toggleFeature(key, event.target.checked)}/><span>{label}</span></label>)}</div>

      <ErrorNotice message={error}/>
      <button type="button" className="calc-primary calc-run" onClick={submit} disabled={busy}>{busy ? <RefreshCw className="spin"/> : <Calculator/>}محاسبه و ثبت برآورد</button>
    </div>
    {r && <>
    <div className="calc-result-category summary">
      <div className="calc-category-title"><span>۱</span><div><h3>خلاصه برآورد برد</h3><small>همان چیزی که به مشتری نشان داده می‌شود</small></div></div>
      <div className="calc-summary-grid">
        <div><small>مساحت / ابعاد</small><b>{formatNumber(r.geometry?.area_cm2, 1)} cm² — {formatNumber(r.geometry?.width_mm, 0)}×{formatNumber(r.geometry?.height_mm, 0)} mm{r.geometry?.estimated ? ' (برآوردی)' : ''}</b></div>
        <div><small>ساعت مهندسی</small><b>{formatNumber(r.hours?.total, 1)} ساعت</b></div>
        <div><small>قیمت طراحی{r.delivery === 'full_data' ? ' (تحویل کامل دیتا)' : ''}</small><b>{formatToman(r.design?.price_rial)}</b></div>
        <div><small>قیمت هر عدد</small><b>{formatToman(r.unit?.sale_rial)}</b></div>
        <div><small>تعداد سفارش</small><b>{formatNumber(r.sale?.quantity, 0)} عدد</b></div>
        <div className="total"><small>جمع برآورد</small><strong>{formatToman(r.sale?.total_sale_rial)}</strong></div>
      </div>
    </div>
    <div className="calc-result-category technical">
      <div className="calc-category-title"><span>۲</span><div><h3>مشخصات فنی و ریز برآورد</h3><small>مبنای محاسبه و اجزای قیمت</small></div></div>
      <div className="calc-form-grid">
        <Field label="توان و ورودی"><b className="calc-readonly-value">{formatNumber(r.power?.declared_power_w, 0)} وات · {(r.power?.input_type || 'ac').toUpperCase()} {formatNumber(r.power?.input_voltage_v, 0)}V</b></Field>
        <Field label="جریان ورودی"><b className="calc-readonly-value">{formatNumber(r.power?.input_current_a, 2)} A ({r.power?.input_current_source === 'customer' ? 'ورودی مشتری' : 'محاسبه‌شده'})</b></Field>
        <Field label="ایزولاسیون"><b className="calc-readonly-value">{r.power?.fully_isolated ? 'کامل ایزوله' : 'غیرایزوله / ناقص'}</b></Field>
        <Field label="تعداد لایه"><b className="calc-readonly-value">{formatNumber(r.layers, 0)} لایه</b></Field>
        <Field label="حداکثر ارتفاع قطعات"><b className="calc-readonly-value">{formatNumber(r.geometry?.max_component_height_mm, 0)} mm</b></Field>
        <Field label="نوع تحویل"><b className="calc-readonly-value">{r.delivery === 'full_data' ? 'تحویل کامل دیتا و دایاگرام' : 'طراحی برای ساخت'}</b></Field>
      </div>
      <div className="calc-table-scroll" style={{ marginTop: 12 }}>
        <table className="calc-orders-table" style={{ minWidth: 0 }}>
          <thead><tr><th>شرح</th><th>مبلغ برآورد</th></tr></thead>
          <tbody>
            {(r.lines || []).map((line) => <tr key={line.key}><td>{line.label}</td><td><b>{formatToman(line.amount_rial)}</b></td></tr>)}
            <tr><td><b>جمع کل پروژه</b></td><td><b>{formatToman(r.sale?.total_sale_rial)}</b></td></tr>
          </tbody>
        </table>
      </div>
    </div>
    {(r.warnings || []).length > 0 && <div className="calc-inline-warning"><AlertTriangle/><div>{r.warnings.map((warning, index) => <p key={index} style={{ margin: '0 0 4px' }}>{warning}</p>)}</div></div>}
    <div className="calc-result-actions">
      <button type="button" className="calc-secondary" onClick={() => openBoardPdfReport({
        code: result?.quote?.public_code || 'PREVIEW',
        projectTitle: form.project_title || '',
        customerName: form.customer_name || '',
        customerPhone: form.customer_phone || '',
        model: { ...form, quantity: Number(form.quantity) || 1 },
        result: r,
      })}><Printer/>دریافت PDF برآورد</button>
    </div>
    </>}
  </section>;
}
function SavedQuoteReportModal({ quote, onClose, canConvert = false, onConverted }) {
  const [convertBusy, setConvertBusy] = useState(false);
  const [convertError, setConvertError] = useState('');
  const docCode = quote.public_code || quote.am_code || quote.ams_code;
  const canConvertNow = canConvert && !quote.am_code && quote.order_id && ['reserved', 'in_production', 'produced'].includes(quote.status);
  async function convertToAm() {
    setConvertBusy(true); setConvertError('');
    try { await convertCalculatorQuoteToAm(quote.id); await onConverted?.(); }
    catch (requestError) { setConvertError(requestError.message); }
    finally { setConvertBusy(false); }
  }
  const engineering = quote.engineering_snapshot || {};
  const input = quote.input_snapshot || {};
  const publicResult = quote.public_result_snapshot || {};
  if (quote.calculator_type === 'board') {
    const openBoardReport = () => {
      openBoardPdfReport({
        code: quote.public_code,
        projectTitle: quote.project_title || '',
        customerName: quote.customer_name || '',
        customerPhone: quote.customer_phone || '',
        model: input,
        result: {
          ...publicResult,
          lines: engineering.lines || publicResult.lines || [],
          geometry: engineering.geometry || publicResult.geometry || {},
          hours: engineering.hours || {},
          power: engineering.power || {},
          features: engineering.features || [],
          layers: engineering.layers,
        },
      });
    };
    return <Modal title={`گزارش ${quote.public_code}`} onClose={onClose}><div className="calc-saved-report"><div className="calc-board-result"><div><small>پروژه</small><b>{quote.project_title || '—'}</b></div><div><small>مساحت</small><b>{formatNumber(engineering.area_cm2)} cm²</b></div><div className="total"><small>جمع برآورد</small><strong>{formatToman(publicResult.total_sale_rial)}</strong></div>{(engineering.lines || []).map((line) => <p key={line.key}><span>{line.label}</span><b>{formatToman(line.amount_rial)}</b></p>)}</div><div className="calc-report-actions"><button onClick={openBoardReport}><Printer/>چاپ گزارش برآورد</button></div></div></Modal>;
  }
  const fallbackPins = String(input.bobbin_label || '').match(/(\d+)\+(\d+)/);
  const bobbin = input.bobbin || (fallbackPins ? { pins_left: Number(fallbackPins[1]), pins_right: Number(fallbackPins[2]), mount_orientation: input.bobbin_label } : null);
  const fillSvg = buildWindowFillSvg(bobbin || {}, engineering, { lang: 'en' });
  const pinSvg = bobbin ? buildPinDiagramSvg(bobbin, engineering, { lang: 'en' }) : '';
  const rows = engineering.rows || [];
  function openReport(kind) {
    openTransformerPdfReport({
      kind,
      code: quote.public_code,
      docCode,
      testData: quote.test_data || {},
      quote,
      confirmed: true,
      createdAt: quote.created_at,
      customerName: quote.customer_name,
      customerPhone: quote.customer_phone,
      projectTitle: quote.project_title,
      orderType: quote.order_type,
      quantity: quote.quantity,
      hasGap: Boolean(input.has_gap),
      gapValueUm: Number(input.gap_value_um) || null,
      core: input.core || { model_code: input.core_model },
      bobbin: input.bobbin || bobbin || {},
      engineering,
      publicResult,
      inventory: quote.inventory_snapshot || [],
      pricing: quote.pricing_snapshot && Object.keys(quote.pricing_snapshot).length ? quote.pricing_snapshot : null,
      formulaVersion: input.formula_version_code || '',
      fillSvg,
      pinSvg,
    });
  }

  return <Modal title={`گزارش‌های ${docCode}`} onClose={onClose} wide>
    <div className="calc-saved-report"><div className="calc-result-head"><div><span className={`calc-status ${quote.status}`}>{STATUS_LABELS[quote.status] || quote.status}</span><h2>{input.core_model || '—'} · {input.bobbin_label || '—'}</h2><small>{quote.customer_name || '—'} · {quote.project_title || '—'}</small></div><div className="calc-price"><small>جمع Snapshot</small><strong>{formatToman(publicResult.total_sale_rial)}</strong></div></div><div className="calc-diagram-grid"><article className="calc-diagram-card"><header><span>تصویر ۱</span><h3>پرشدگی سیم‌پیچ‌ها</h3></header><div className="calc-svg-host" dangerouslySetInnerHTML={{ __html: fillSvg }}/><div className="calc-winding-legend">{rows.map((row) => <div key={row.line_no}><i style={{ background: row.color }}/><span><b>N{formatNumber(row.line_no)} · {row.name}</b><small>پین {formatNumber(row.start_pin)} تا {formatNumber(row.end_pin)} · {formatNumber(row.turns)} دور</small></span></div>)}</div></article><article className="calc-diagram-card"><header><span>تصویر ۲</span><h3>نمای بالای پایه و سیم‌پیچی</h3></header>{pinSvg ? <div className="calc-svg-host pin" dangerouslySetInnerHTML={{ __html: pinSvg }}/> : <div className="calc-empty">نقشه پایه برای سند قدیمی موجود نیست.</div>}</article></div><div className="calc-report-actions"><button onClick={() => openReport('customer')}><FileText/>خروجی PDF مشتری</button><button onClick={() => openReport('internal')}><Printer/>PDF داخلی کارکنان{quote.pricing_snapshot && Object.keys(quote.pricing_snapshot).length ? ' + ریز محرمانه' : ''}</button>{canConvertNow && <button className="primary" disabled={convertBusy} onClick={convertToAm}><CheckCircle2/>{convertBusy ? 'در حال تبدیل…' : `تبدیل شماره به AM (پایان ${quote.ams_code || quote.public_code})`}</button>}</div>{convertError && <div className="calc-inline-warning"><AlertTriangle/>{convertError}</div>}</div>
  </Modal>;
}

function ArchivePanel({ type, target, setTarget, onOpen }) {
  const [data, setData] = useState({rows: [], count: 0});
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [name, setName] = useState('');
  useEffect(() => { if (target) setName(target.archive_name || target.project_title || target.public_code || target.ams_code || ''); }, [target]);
  useEffect(() => {
    let live = true;
    setLoading(true); setError('');
    listCalculatorArchives(type, offset).then((result) => {
      if (!live) return;
      const rows = result?.rows || [];
      if (offset > 0 && rows.length === 0 && Number(result?.count || 0) <= offset) { setOffset(Math.max(0, offset - 50)); return; }
      setData({rows, count: Number(result?.count || 0)});
    }).catch((e) => { if (live) setError(e.message || 'دریافت بایگانی ناموفق بود'); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [type, offset, revision]);
  async function change(row, action, value) {
    setBusy(true); setError('');
    try { await changeCalculatorArchive(row.id, action, value); setTarget(null); setRevision((n) => n + 1); }
    catch (e) { setError(e.message || 'عملیات بایگانی ناموفق بود'); }
    finally { setBusy(false); }
  }
  return <>
    <section className="calc-card calc-orders calc-archive">
      <div className="calc-card-title"><div><Layers3/><h2>بایگانی {type === 'board' ? 'برد' : 'ترانس'}</h2></div><span className="calc-archive-count">{formatNumber(data.count)} مورد</span></div>
      <p className="calc-archive-hint">سفارش اصلی در فهرست سفارش‌ها باقی می‌ماند. نام بایگانی مستقل از نام اصلی است.</p>
      <ErrorNotice message={error}/>
      {loading ? <LoadingBlock text="در حال دریافت بایگانی…"/> : <div className="calc-table-scroll"><table className="calc-orders-table"><thead><tr><th>نام بایگانی</th><th>کد سفارش</th><th>مشتری / پروژه</th><th>تاریخ بایگانی</th><th>عملیات</th></tr></thead><tbody>
        {data.rows.map(row => <tr key={row.id}><td><b>{row.archive_name}</b></td><td>{row.am_code || row.ams_code || row.public_code || '—'}</td><td>{row.customer_name || '—'}<small>{row.project_title || '—'}</small></td><td>{formatJalaliDateTime(row.archived_at)}</td><td><div className="calc-row-actions"><button type="button" onClick={() => onOpen(row)} disabled={busy}>جزئیات</button><button type="button" onClick={() => setTarget({...row, mode:'rename'})} disabled={busy}>ویرایش نام</button><button type="button" className="danger" disabled={busy} onClick={() => { if (window.confirm(`«${row.archive_name}» از بایگانی برداشته شود؟ سفارش اصلی و اسناد آن باقی می‌مانند.`)) change(row, 'remove', null); }}>حذف از بایگانی</button></div></td></tr>)}
        {!data.rows.length && <tr><td colSpan="5" className="calc-empty">هنوز موردی در بایگانی نیست.</td></tr>}
      </tbody></table></div>}
      {data.count > 50 && <div className="calc-archive-pages"><button type="button" disabled={loading || offset===0} onClick={() => setOffset(Math.max(0,offset-50))}>صفحه قبل</button><span>{formatNumber(offset+1)} تا {formatNumber(Math.min(offset+50,data.count))} از {formatNumber(data.count)}</span><button type="button" disabled={loading || offset+50>=data.count} onClick={() => setOffset(offset+50)}>صفحه بعد</button></div>}
    </section>
    {target && <Modal title={target.mode === 'rename' ? 'ویرایش نام بایگانی' : 'افزودن به بایگانی'} onClose={() => {if(!busy) setTarget(null);}}><form className="calc-archive-form" onSubmit={(e) => {e.preventDefault(); if(name.trim() && name.trim().length<=160) change(target,target.mode === 'rename' ? 'rename' : 'archive',name.trim());}}><p>سفارش اصلی و نام آن تغییری نمی‌کند.</p><Field label="نام در بایگانی"><input autoFocus value={name} maxLength={160} required onChange={e => setName(e.target.value)} placeholder="نام دلخواه" /></Field><ErrorNotice message={error}/><div className="calc-archive-form-actions"><button type="button" disabled={busy} onClick={() => setTarget(null)}>انصراف</button><button className="primary" type="submit" disabled={busy || !name.trim()}>{busy ? 'در حال ثبت…' : 'ذخیره'}</button></div></form></Modal>}
  </>;
}

function OrdersView({ refreshToken, hasRole }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [reportQuote, setReportQuote] = useState(null);
  const [archiveTarget, setArchiveTarget] = useState(null);
  const canReserve = hasRole(['admin', 'sales', 'sales_manager', 'warehouse']);
  const canConsume = hasRole(['admin', 'production', 'warehouse']);
  const canPromote = hasRole(['admin', 'sales', 'sales_manager']);
  async function load() { setLoading(true); try { setRows(await listTransformerQuotes(200) || []); setError(''); } catch (requestError) { setError(requestError.message); } finally { setLoading(false); } }
  useEffect(() => { load(); }, [refreshToken]); // eslint-disable-line react-hooks/exhaustive-deps
  async function act(id, operation) {
    setBusyId(id); setError('');
    try {
      if (operation === 'reserve') await reserveCalculatorQuote(id);
      if (operation === 'release') await releaseCalculatorQuote(id, 'لغو از مرکز محاسبه');
      if (operation === 'consume') await consumeCalculatorQuote(id);
      if (operation === 'promote') await promoteCalculatorQuote(id);
      await load();
    } catch (requestError) { setError(requestError.message); } finally { setBusyId(''); }
  }
  async function showReports(id) {
    setBusyId(id); setError('');
    try { setReportQuote(await getCalculatorQuote(id, true)); }
    catch (requestError) { setError(requestError.message); }
    finally { setBusyId(''); }
  }
  const visible = filter === 'all' ? rows : rows.filter((row) => row.status === filter || (filter === 'active' && ['reserved', 'in_production'].includes(row.status)));
  if (loading) return <LoadingBlock text="در حال دریافت سفارش‌های ترانس..."/>;
  return <><section className="calc-card calc-orders">
    <div className="calc-card-title"><div><ClipboardList/><h2>سفارش‌های ترانس</h2></div><div className="calc-toolbar"><select value={filter} onChange={(event) => setFilter(event.target.value)}><option value="all">همه وضعیت‌ها</option><option value="calculated">محاسبه‌شده</option><option value="reserved">رزروشده</option><option value="active">فعال در تولید</option><option value="produced">تکمیل‌شده</option><option value="cancelled">لغوشده</option></select><button type="button" className="calc-secondary" onClick={load}><RefreshCw/>به‌روزرسانی</button></div></div>
    <ErrorNotice message={error}/>
    <small className="calc-form-hint">حداکثر ۲۰۰ سفارش اخیر ترانس نمایش داده می‌شود.</small>
    <div className="calc-table-scroll"><table className="calc-orders-table"><thead><tr><th>کد</th><th>مشتری / پروژه</th><th>منبع</th><th>نوع / تعداد</th><th>قیمت Snapshot</th><th>وضعیت</th><th>اتصال</th><th>عملیات</th></tr></thead><tbody>{visible.map((row) => <tr key={row.id}><td><b>{row.am_code || row.ams_code || row.public_code}</b><small>{row.am_code ? `پایان ${row.ams_code || row.public_code}` : row.public_code}</small><small>{formatJalaliDateTime(row.created_at)}</small></td><td><b>{row.customer_name || '—'}</b><small>{row.project_title || '—'}</small></td><td>{row.source === 'wordpress' ? 'WordPress' : 'داخلی'}{row.site_order_id && <small>{row.site_order_id}</small>}</td><td>{row.order_type === 'sample' ? 'نمونه' : row.order_type === 'production' ? 'تولید' : 'طراحی'}<small>{formatNumber(row.quantity)} عدد</small></td><td>{formatToman(row.public_result_snapshot?.total_sale_rial)}</td><td><span className={`calc-status ${row.status}`}>{STATUS_LABELS[row.status] || row.status}</span></td><td><small>{row.order_id ? 'سفارش مرکزی متصل' : 'بدون سفارش مرکزی'}</small><small>{row.production_order_id ? 'تولید متصل' : ''}</small></td><td><div className="calc-row-actions"><button disabled={busyId === row.id} onClick={() => showReports(row.id)}>گزارش‌ها</button><button type="button" onClick={() => setArchiveTarget({...row, mode: 'archive'})}>بایگانی</button>{canPromote && !row.order_id && !['cancelled', 'produced'].includes(row.status) && <button disabled={busyId === row.id} onClick={() => act(row.id, 'promote')}>انتقال به سفارش</button>}{canReserve && ['calculated', 'approved', 'paid', 'submitted'].includes(row.status) && <button className="primary" disabled={busyId === row.id} onClick={() => act(row.id, 'reserve')}>رزرو مواد</button>}{canConsume && ['reserved', 'in_production'].includes(row.status) && <button className="success" disabled={busyId === row.id} onClick={() => act(row.id, 'consume')}>پایان تولید و کسر قطعی</button>}{canReserve && !['cancelled', 'produced'].includes(row.status) && <button className="danger" disabled={busyId === row.id} onClick={() => act(row.id, 'release')}>لغو / آزادسازی</button>}</div></td></tr>)}{!visible.length && !error && <tr><td colSpan="8" className="calc-empty">سندی با این وضعیت وجود ندارد.</td></tr>}</tbody></table></div>
  </section><ArchivePanel type="transformer" target={archiveTarget} setTarget={setArchiveTarget} onOpen={(row) => showReports(row.id)}/>{reportQuote && <SavedQuoteReportModal quote={reportQuote} canConvert={hasRole('admin')} onConverted={async () => { setReportQuote(await getCalculatorQuote(reportQuote.id, true)); }} onClose={() => setReportQuote(null)}/>}</>;
}

function BoardOrdersView({ refreshToken }) {
  const [archiveTarget, setArchiveTarget] = useState(null);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [delivery, setDelivery] = useState('all');
  const [detail, setDetail] = useState(null);
  const [detailBusy, setDetailBusy] = useState('');
  /* جزئیات کامل یک سفارش برد: از همان تابع سند محاسبه خوانده می‌شود تا PDF و
     نمایش کامل با داده‌های واقعی ساخته شود. */
  async function openDetail(row) {
    setDetailBusy(row.id); setError('');
    try { setDetail(await getCalculatorQuote(row.id, true)); }
    catch (requestError) { setError(requestError.message); }
    finally { setDetailBusy(''); }
  }
  function printRow(row) {
    const inputs = row.input_snapshot || row.inputs || {};
    const engineering = row.engineering_snapshot || {};
    openBoardPdfReport({
      code: row.public_code || row.ams_code || '—',
      projectTitle: row.project_title || inputs.project_title || '',
      customerName: row.customer_name || '',
      customerPhone: row.customer_phone || '',
      model: { ...inputs, quantity: Number(row.quantity || inputs.quantity || 1) },
      result: {
        ...(row.public_result_snapshot || {}),
        ...(row.pricing_snapshot || {}),
        lines: engineering.lines || row.public_result_snapshot?.lines || [],
        geometry: engineering.geometry || row.geometry || {},
        hours: engineering.hours || row.hours || {},
        power: engineering.power || {},
        features: engineering.features || [],
        layers: engineering.layers,
        delivery: inputs.delivery,
        sale: row.pricing_snapshot?.sale || { total_sale_rial: Number(row.total_sale_rial || 0), quantity: Number(row.quantity || 1), unit_sale_rial: row.pricing_snapshot?.unit?.sale_rial },
        design: row.pricing_snapshot?.design || row.design || {},
        unit: row.pricing_snapshot?.unit || row.unit || {},
        total_sale_rial: row.total_sale_rial || row.public_result_snapshot?.total_sale_rial,
      },
    });
  }
  useEffect(() => {
    let alive = true;
    setLoading(true);
    listBoardQuotes(300).then((data) => {
      if (!alive) return;
      const rows = Array.isArray(data) ? data : (data?.rows || []);
      setRows(rows);
      setError('');
    }).catch(() => listCalculatorQuotes(300).then((data) => {
      if (!alive) return;
      setRows((data || []).filter((row) => row.calculator_type === 'board'));
    }).catch((requestError) => { if (alive) setError(requestError.message); })).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [refreshToken]);
  const visible = rows.filter((row) => {
    if (delivery === 'full_data' && (row.input_snapshot?.delivery || row.inputs?.delivery || row.delivery) !== 'full_data') return false;
    if (delivery === 'standard' && (row.input_snapshot?.delivery || row.inputs?.delivery || row.delivery) === 'full_data') return false;
    if (!search.trim()) return true;
    const key = `${row.public_code || ''} ${row.customer_name || ''} ${row.project_title || ''} ${row.customer_phone || ''}`;
    return key.toLowerCase().includes(search.trim().toLowerCase());
  });
  if (loading) return <LoadingBlock text="در حال دریافت سفارش‌های برد..."/>;
  const designPrices = visible.map((row) => row.pricing_snapshot?.design?.price_rial ?? row.design?.price_rial ?? row.public_result_snapshot?.design_sale_rial).filter((value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)));
  const totalDesign = designPrices.reduce((sum, value) => sum + Number(value), 0);
  return <><section className="calc-card calc-orders">
    <div className="calc-card-title"><div><CircuitBoard/><h2>سفارش‌های طراحی برد</h2></div>
      <div className="calc-toolbar">
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="جست‌وجوی کد / مشتری / پروژه"/>
        <select value={delivery} onChange={(event) => setDelivery(event.target.value)}>
          <option value="all">همهٔ انواع تحویل</option>
          <option value="standard">طراحی برای ساخت</option>
          <option value="full_data">تحویل کامل دیتا</option>
        </select>
      </div>
    </div>
    <ErrorNotice message={error}/>
    <div className="calc-board-stats">
      <div><small>تعداد سفارش برد</small><b>{formatNumber(visible.length)}</b></div>
      <div><small>جمع قیمت طراحی</small><b>{designPrices.length ? formatToman(totalDesign) : '—'}</b>{designPrices.length < visible.length && <small>برای برخی سفارش‌ها مبلغ در دسترس نیست</small>}</div>
      <div><small>تعداد کامل دیتا</small><b>{formatNumber(visible.filter((row) => (row.input_snapshot?.delivery || row.inputs?.delivery || row.delivery) === 'full_data').length)}</b></div>
    </div>
    <small className="calc-form-hint">حداکثر ۳۰۰ سفارش اخیر برد نمایش داده می‌شود.</small>
    <div className="calc-table-scroll"><table className="calc-orders-table">
      <thead><tr><th>کد / تاریخ</th><th>مشتری / پروژه</th><th>مشخصات الکتریکی</th><th>ابعاد</th><th>ساعت</th><th>قیمت طراحی</th><th>هر عدد</th><th>تحویل</th><th>وضعیت</th><th>عملیات</th></tr></thead>
      <tbody>{visible.map((row) => {
        const inputs = row.input_snapshot || row.inputs || {};
        const power = row.engineering_snapshot?.power || {};
        const geometry = row.engineering_snapshot?.geometry || row.geometry || {};
        const hours = row.engineering_snapshot?.hours || row.hours || {};
        const design = row.pricing_snapshot?.design || row.design || {};
        const unit = row.pricing_snapshot?.unit || row.unit || {};
        const amount = (value, format = formatNumber, digits = 0) => value === undefined || value === null || value === '' ? '—' : format(value, digits);
        const isolated = power.fully_isolated ?? inputs.input_isolated;
        const deliveryType = inputs.delivery ?? row.delivery;
        const quantity = row.quantity ?? inputs.quantity;
        const outputs = (power.outputs || inputs.outputs || []).map((item) => `${formatNumber(item.voltage_v, 1)}V/${formatNumber(item.current_a, 1)}A${item.isolated ? ' ایزول' : ''}`).join(' · ');
        return <tr key={row.id}>
          <td><b>{row.public_code || row.ams_code || '—'}</b><small>{formatJalaliDateTime(row.created_at)}</small></td>
          <td><b>{row.customer_name || '—'}</b><small>{row.project_title || '—'}</small><small>{row.customer_phone || ''}</small></td>
          <td><small>{amount(power.declared_power_w ?? inputs.power_w)} وات · {String(power.input_type || inputs.input_type || '—').toUpperCase()} {amount(power.input_voltage_v ?? inputs.input_voltage_v)}V</small><small>{outputs || '—'}</small><small>{isolated === true ? 'ورودی ایزوله' : isolated === false ? 'ورودی غیرایزوله' : 'وضعیت ایزول مشخص نیست'}</small></td>
          <td><small>{amount(geometry.width_mm)}×{amount(geometry.height_mm)} mm</small><small>{amount(geometry.area_cm2, formatNumber, 1)} cm²{geometry.estimated ? ' (برآوردی)' : ''}</small><small>ارتفاع {amount(geometry.max_component_height_mm ?? inputs.max_component_height_mm)} mm</small></td>
          <td><small>{amount(hours.total, formatNumber, 1)} ساعت</small></td>
          <td><b>{amount(design.price_rial ?? row.public_result_snapshot?.design_sale_rial, formatToman)}</b></td>
          <td><small>{amount(unit.sale_rial ?? row.public_result_snapshot?.unit_sale_rial, formatToman)}</small><small>{amount(quantity)} عدد</small></td>
          <td>{deliveryType === 'full_data' ? <span className="calc-status reserved">کامل دیتا</span> : deliveryType === 'standard' ? <span className="calc-status calculated">ساخت</span> : '—'}</td>
          <td><span className={`calc-status ${row.status}`}>{STATUS_LABELS[row.status] || row.status}</span></td>
          <td><div className="calc-row-actions">
            <button type="button" disabled={detailBusy === row.id} onClick={() => openDetail(row)}><FileText/>جزئیات</button>
            <button type="button" onClick={() => printRow(row)}><Printer/>PDF</button><button type="button" onClick={() => setArchiveTarget({...row, mode: 'archive'})}>بایگانی</button>
          </div></td>
        </tr>;
      })}{!visible.length && <tr><td colSpan="10" className="calc-empty">سفارش برد ثبت نشده است.</td></tr>}</tbody>
    </table></div>
  </section>
  <ArchivePanel type="board" target={archiveTarget} setTarget={setArchiveTarget} onOpen={openDetail}/>
  {detail && <BoardQuoteDetailModal quote={detail} onPrint={() => printRow({ ...detail, input_snapshot: detail.input_snapshot || detail.inputs, public_code: detail.public_code })} onClose={() => setDetail(null)}/>}</>;
}

function BoardQuoteDetailModal({ quote, onPrint, onClose }) {
  const inputs = quote.input_snapshot || {};
  const engineering = quote.engineering_snapshot || {};
  const pricing = quote.pricing_snapshot || {};
  const publicResult = quote.public_result_snapshot || {};
  const geometry = engineering.geometry || {};
  const hours = engineering.hours || {};
  const power = engineering.power || {};
  const lines = engineering.lines || publicResult.lines || [];
  const sale = pricing.sale || { total_sale_rial: publicResult.total_sale_rial, quantity: quote.quantity || inputs.quantity || 1 };
  const design = pricing.design || { price_rial: publicResult.design_sale_rial };
  const unit = pricing.unit || { sale_rial: publicResult.unit_sale_rial };
  return <Modal title={`جزئیات سفارش برد — ${quote.public_code || quote.ams_code || ''}`} onClose={onClose} wide>
    <div className="calc-saved-report">
      <div className="calc-result-category summary">
        <div className="calc-category-title"><span>۱</span><div><h3>خلاصهٔ سفارش</h3><small>{quote.project_title || '—'} · {quote.customer_name || '—'}</small></div></div>
        <div className="calc-summary-grid">
          <div><small>مساحت / ابعاد</small><b>{formatNumber(geometry.area_cm2, 1)} cm² — {formatNumber(geometry.width_mm, 0)}×{formatNumber(geometry.height_mm, 0)} mm{geometry.estimated ? ' (برآوردی)' : ''}</b></div>
          <div><small>ساعت مهندسی</small><b>{formatNumber(hours.total, 1)} ساعت</b></div>
          <div><small>قیمت طراحی</small><b>{formatToman(design.price_rial)}</b></div>
          <div><small>قیمت هر عدد</small><b>{formatToman(unit.sale_rial)}</b></div>
          <div><small>تعداد سفارش</small><b>{formatNumber(sale.quantity, 0)} عدد</b></div>
          <div className="total"><small>جمع برآورد</small><strong>{formatToman(sale.total_sale_rial)}</strong></div>
        </div>
      </div>
      <div className="calc-result-category technical">
        <div className="calc-category-title"><span>۲</span><div><h3>ریز برآورد و مشخصات فنی</h3><small>مبنای محاسبه</small></div></div>
        <div className="calc-form-grid">
          <Field label="توان و ورودی"><b className="calc-readonly-value">{formatNumber(power.declared_power_w ?? inputs.power_w, 0)} وات · {(power.input_type || inputs.input_type || 'ac').toUpperCase()} {formatNumber(power.input_voltage_v ?? inputs.input_voltage_v, 0)}V</b></Field>
          <Field label="خروجی‌ها"><b className="calc-readonly-value">{(power.outputs || inputs.outputs || []).map((o) => `${formatNumber(o.voltage_v, 1)}V/${formatNumber(o.current_a, 1)}A${o.isolated ? ' ایزول' : ''}`).join(' · ') || '—'}</b></Field>
          <Field label="تعداد لایه"><b className="calc-readonly-value">{formatNumber(engineering.layers ?? inputs.layers, 0)} لایه</b></Field>
          <Field label="نوع تحویل"><b className="calc-readonly-value">{inputs.delivery === 'full_data' ? 'تحویل کامل دیتا' : 'طراحی برای ساخت'}</b></Field>
          <Field label="حداکثر ارتفاع قطعات"><b className="calc-readonly-value">{formatNumber(geometry.max_component_height_mm ?? inputs.max_component_height_mm, 0)} mm</b></Field>
          <Field label="وضعیت"><b className="calc-readonly-value">{STATUS_LABELS[quote.status] || quote.status}</b></Field>
        </div>
        <div className="calc-table-scroll" style={{ marginTop: 12 }}>
          <table className="calc-orders-table" style={{ minWidth: 0 }}>
            <thead><tr><th>شرح</th><th>مبلغ برآورد</th></tr></thead>
            <tbody>{lines.map((line) => <tr key={line.key}><td>{line.label}</td><td><b>{formatToman(line.amount_rial)}</b></td></tr>)}
              <tr><td><b>جمع کل پروژه</b></td><td><b>{formatToman(sale.total_sale_rial)}</b></td></tr></tbody>
          </table>
        </div>
      </div>
      <div className="calc-report-actions"><button type="button" onClick={onPrint}><Printer/>دریافت PDF برآورد</button></div>
    </div>
  </Modal>;
}

function ConsumableModal({ mode, onClose, onSaved }) {
  const isTape = mode === 'tape';
  const [data, setData] = useState({ item_code: '', item_name_fa: 'نوار مایلار', item_name_en: 'Mylar Tape', initial_quantity: '', min_stock_threshold: '', price_currency: 'CNY', base_cost_price: '', base_sale_price: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  function patch(key, value) { setData((current) => ({ ...current, [key]: value })); }
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const created = await createCalculatorConsumable('tape', { ...data, unit: 'متر', category: 'چسب و نوار مایلار' });
      await onSaved?.(created?.warehouse_item_id, { item_code: data.item_code, item_name_fa: data.item_name_fa });
    } catch (requestError) { setError(requestError.message); } finally { setBusy(false); }
  }
  return <Modal title="قلم جدید نوار مایلار (متر)" onClose={onClose}>
    <form onSubmit={submit} className="calc-component-form">
      <div className="calc-form-grid">
        <Field label="کد کالا"><input required maxLength={40} value={data.item_code} placeholder={isTape ? 'TP-01' : 'GL-01'} onChange={(event) => patch('item_code', event.target.value)}/></Field>
        <Field label="نام قلم"><input required maxLength={80} value={data.item_name_fa} onChange={(event) => patch('item_name_fa', event.target.value)}/></Field>
        <Field label="واحد (ثابت)"><input value={isTape ? 'متر' : 'گرم'} disabled/></Field>
        <Field label="موجودی اولیه"><input type="number" min="0" step="0.01" value={data.initial_quantity} onChange={(event) => patch('initial_quantity', event.target.value)}/></Field>
        <Field label="حداقل موجودی"><input type="number" min="0" step="0.01" value={data.min_stock_threshold} onChange={(event) => patch('min_stock_threshold', event.target.value)}/></Field>
        <Field label="ارز قیمت"><select value={data.price_currency} onChange={(event) => patch('price_currency', event.target.value)}><option>CNY</option><option>USD</option><option>IRR</option></select></Field>
        <Field label="قیمت خرید"><input required type="number" min="0" step="0.01" value={data.base_cost_price} onChange={(event) => patch('base_cost_price', event.target.value)}/></Field>
        <Field label="قیمت فروش"><input type="number" min="0" step="0.01" value={data.base_sale_price} onChange={(event) => patch('base_sale_price', event.target.value)}/></Field>
      </div>
      <small className="calc-form-hint">نوار مایلار همیشه «متری» و چسب هسته همیشه «گرمی» ثبت می‌شود؛ مصرف هر ترانس بر اساس هندسه همان هسته/بوبین محاسبه و از همین قلم کسر می‌شود.</small>
      <ErrorNotice message={error}/>
      <footer><button type="button" className="calc-secondary" onClick={onClose}>انصراف</button><button type="submit" className="calc-primary" disabled={busy}>{busy ? 'در حال ثبت…' : 'ثبت قلم در انبار'}</button></footer>
    </form>
  </Modal>;
}


function WarehouseItemPicker({ items, value, onChange, emptyLabel, unitLabel }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const selected = items.find((item) => item.id === value) || null;
  const needle = query.trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (!needle) return true;
    return String(item.item_code || '').toLowerCase().includes(needle)
      || String(item.item_name_fa || '').toLowerCase().includes(needle)
      || String(item.item_name_en || '').toLowerCase().includes(needle);
  });
  return <div className="calc-wh-picker" dir="rtl">
    <input
      type="search"
      className="calc-warehouse-search"
      placeholder={selected ? `${selected.item_code} · ${selected.item_name_fa || ''}` : 'جست‌وجو با کد یا نام قلم...'}
      value={open ? query : (selected ? `${selected.item_code} · ${selected.item_name_fa || ''}` : '')}
      onFocus={() => { setOpen(true); setQuery(''); }}
      onBlur={() => setTimeout(() => setOpen(false), 150)}
      onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
    />
    {open && <div className="calc-wh-results" role="listbox">
      <button type="button" className="calc-wh-row none" onMouseDown={(event) => { event.preventDefault(); onChange(''); setOpen(false); }}>{emptyLabel || '— بدون اتصال —'}</button>
      {filtered.slice(0, 60).map((item) => <button
        key={item.id}
        type="button"
        className={`calc-wh-row ${item.id === value ? 'active' : ''}`}
        onMouseDown={(event) => { event.preventDefault(); onChange(item.id); setOpen(false); }}>
        <b dir="ltr">{item.item_code}</b><span>{item.item_name_fa || item.item_name_en || ''}</span>
        <em>({item.unit}){item.available_qty != null ? ` · موجودی ${formatNumber(item.available_qty)}` : ''}</em>
      </button>)}
      {open && !filtered.length && <div className="calc-wh-empty">قلمی با این کد/نام پیدا نشد.</div>}
    </div>}
    <small className="calc-wh-hint">{unitLabel || ''} — بعد از انتخاب، کد و موجودی واقعی انبار نمایش داده می‌شود.</small>
  </div>;
}

function ComponentModal({ kind, existing, prefill, catalog, canCreateWarehouse, onClose, onSaved }) {
  const initial = existing || prefill || {};
  const [data, setData] = useState({
    id: initial.id || '', warehouse_item_id: initial.warehouse_item_id || '',
    model_code: initial.model_code || '', family: initial.family || '', material: initial.material || 'PC40', effective_area_mm2: initial.effective_area_mm2 || '', center_leg_mm: initial.center_leg_mm || '', weight_g: initial.weight_g || '', assembly_time_seconds: initial.assembly_time_seconds || 0, assembly_method: initial.assembly_method || 'دستی',
    core_id: initial.core_id || catalog.cores?.[0]?.id || '', mount_orientation: initial.mount_orientation || 'عمودی', pins_left: initial.pins_left || 5, pins_right: initial.pins_right || 5, window_width_mm: initial.window_width_mm || '', window_height_mm: initial.window_height_mm || '', mean_turn_length_mm: initial.mean_turn_length_mm || '', flange_length_mm: initial.flange_length_mm || '', flange_width_mm: initial.flange_width_mm || '', mylar_tape_warehouse_item_id: initial.mylar_tape_warehouse_item_id || '', tape_id: initial.tape_id || '',
    width_mm: initial.width_mm || '',
    diameter_mm: initial.diameter_mm || '', awg: initial.awg || '', wire_type: initial.wire_type || 'مسی لاکی',
  });
  const [warehouseMode, setWarehouseMode] = useState(initial.warehouse_item_id ? 'existing' : 'none');
  const [warehouse, setWarehouse] = useState({ item_code: '', item_name_fa: '', item_name_en: '', unit: kind === 'wire' ? 'گرم' : kind === 'tape' ? 'متر' : 'عدد', category: KIND_LABELS[kind], initial_quantity: 0, min_stock_threshold: 0, price_currency: 'CNY', base_cost_price: '', base_sale_price: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const compatibleWarehouseItems = (catalog.warehouse_items || []).filter((item) => isCompatibleWarehouseUnit(kind, item.unit));
  const [tapeCreator, setTapeCreator] = useState(false);
  const [addedTape, setAddedTape] = useState(null);
  const meterUnits = ['متر', 'm', 'meter', 'meters'];
  const allWarehouseItems = (catalog.warehouse_items || []);
  const meterItems = allWarehouseItems.filter((item) => meterUnits.includes(String(item.unit || '').trim().toLowerCase()) || (String(item.item_code || '').toUpperCase().startsWith('TAPE') && String(item.unit || '').trim() === ''));
  const tapeChoices = addedTape ? [...meterItems, addedTape] : meterItems;
  const selectedWarehouseIsIncompatible = Boolean(data.warehouse_item_id && !(catalog.warehouse_items || []).some((item) => item.id === data.warehouse_item_id && isCompatibleWarehouseUnit(kind, item.unit)));
  function patch(key, value) { setData((current) => ({ ...current, [key]: value })); }
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      await saveCalculatorComponent(kind, { ...data, warehouse_item_id: warehouseMode === 'existing' ? data.warehouse_item_id : '' }, warehouseMode === 'new' ? { ...warehouse, item_name_fa: warehouse.item_name_fa || data.model_code || KIND_LABELS[kind] } : null);
      await onSaved();
    } catch (requestError) { setError(requestError.message); } finally { setBusy(false); }
  }
  return <Modal title={`${existing ? 'ویرایش و اتصال' : 'افزودن'} ${KIND_LABELS[kind]}`} onClose={onClose} wide>
    <form className="calc-component-form" onSubmit={submit}>
      <div className="calc-form-section"><h4>مشخصات دقیق قطعه</h4><div className="calc-form-grid">
        {kind === 'core' && <><Field label="مدل هسته"><input required value={data.model_code} onChange={(event) => patch('model_code', event.target.value)}/></Field><Field label="خانواده"><input required value={data.family} onChange={(event) => patch('family', event.target.value)}/></Field><Field label="جنس / گرید"><input value={data.material} onChange={(event) => patch('material', event.target.value)}/></Field><Field label="سطح مؤثر Ae (mm²)"><input required type="number" step="0.001" min="0.001" value={data.effective_area_mm2} onChange={(event) => patch('effective_area_mm2', event.target.value)}/></Field><Field label="عرض پایه مرکزی (mm)"><input required type="number" step="0.001" min="0.001" value={data.center_leg_mm} onChange={(event) => patch('center_leg_mm', event.target.value)}/></Field><Field label="وزن (g)"><input type="number" step="0.001" min="0" value={data.weight_g} onChange={(event) => patch('weight_g', event.target.value)}/></Field><div className="calc-form-hint">زمان مونتاژ در محاسبه هر ترانس: ۳۰ ثانیه ثابت</div><Field label="روش مونتاژ"><select value={data.assembly_method} onChange={(event) => patch('assembly_method', event.target.value)}><option>دستی</option><option>ماشینی</option></select></Field></>}
        {kind === 'bobbin' && <><Field label="هسته متناظر"><select required value={data.core_id} onChange={(event) => patch('core_id', event.target.value)}>{catalog.cores.map((core) => <option key={core.id} value={core.id}>{core.model_code}</option>)}</select></Field><Field label="جهت نصب"><select value={data.mount_orientation} onChange={(event) => patch('mount_orientation', event.target.value)}><option>افقی</option><option>عمودی</option></select></Field><Field label="پایه سمت چپ"><input required type="number" min="1" max="30" value={data.pins_left} onChange={(event) => patch('pins_left', event.target.value)}/></Field><Field label="پایه سمت راست"><input required type="number" min="1" max="30" value={data.pins_right} onChange={(event) => patch('pins_right', event.target.value)}/></Field><Field label="BW عرض پنجره (mm)"><input required type="number" min="0.001" step="0.001" value={data.window_width_mm} onChange={(event) => patch('window_width_mm', event.target.value)}/></Field><Field label="HW ارتفاع پنجره (mm)"><input required type="number" min="0.001" step="0.001" value={data.window_height_mm} onChange={(event) => patch('window_height_mm', event.target.value)}/></Field><Field label="MLT واقعی (mm)"><input required type="number" min="0.001" step="0.001" value={data.mean_turn_length_mm} onChange={(event) => patch('mean_turn_length_mm', event.target.value)}/></Field><Field label="طول فلنج (mm)"><input type="number" min="0" step="0.001" value={data.flange_length_mm} onChange={(event) => patch('flange_length_mm', event.target.value)}/></Field><Field label="عرض فلنج (mm)"><input type="number" min="0" step="0.001" value={data.flange_width_mm} onChange={(event) => patch('flange_width_mm', event.target.value)}/></Field><Field label="وزن (g)"><input type="number" min="0" step="0.001" value={data.weight_g} onChange={(event) => patch('weight_g', event.target.value)}/></Field><Field label="عرض چسب مایلار این بوبین"><select value={data.tape_id || ''} onChange={(event) => patch('tape_id', event.target.value)}><option value="">انتخاب خودکار (کوچک‌ترین عرض ≥ پنجره)</option>{(catalog.tapes || []).map((tape) => <option key={tape.id} value={tape.id}>مایلار {formatNumber(tape.width_mm)} mm{tape.warehouse_code ? ` · ${tape.warehouse_code}` : ' · بدون اتصال انبار'}</option>)}</select></Field>
          {kind === 'bobbin' && <Field label="قلم انبار چسب این بوبین (کل انبار با جست‌وجو)"><WarehouseItemPicker items={allWarehouseItems} value={data.mylar_tape_warehouse_item_id || ''} onChange={(value) => patch('mylar_tape_warehouse_item_id', value)} emptyLabel="از عرض کاتالوگ استفاده شود" unitLabel="کل قلم‌های انبار — قلم خودت را جست‌وجو و انتخاب کن"/></Field>}</>}
        {kind === 'tape' && <><Field label="عرض چسب (mm)"><input required type="number" min="0.1" step="0.1" value={data.width_mm} onChange={(event) => patch('width_mm', event.target.value)}/></Field></>}
        {kind === 'wire' && <><Field label="قطر با احتساب لاک (mm)"><input required type="number" min="0.001" step="0.001" value={data.diameter_mm} onChange={(event) => patch('diameter_mm', event.target.value)}/></Field><Field label="AWG"><input type="number" min="1" value={data.awg} onChange={(event) => patch('awg', event.target.value)}/></Field><Field label="نوع سیم"><input required value={data.wire_type} onChange={(event) => patch('wire_type', event.target.value)}/></Field></>}
      </div></div>
      <div className="calc-form-section warehouse"><h4><Warehouse/> اتصال و همگام‌سازی انبار</h4><div className="calc-mode-switch"><button type="button" className={warehouseMode === 'existing' ? 'active' : ''} onClick={() => setWarehouseMode('existing')}>اتصال به قلم موجود</button>{canCreateWarehouse && <button type="button" className={warehouseMode === 'new' ? 'active' : ''} onClick={() => setWarehouseMode('new')}>ایجاد قلم جدید انبار</button>}<button type="button" className={warehouseMode === 'none' ? 'active' : ''} onClick={() => setWarehouseMode('none')}>ثبت مدل بدون اتصال</button></div>
        {warehouseMode === 'existing' && <><Field label={`قلم انبار (${kind === 'wire' ? 'واحد باید گرم' : kind === 'tape' ? 'کل انبار با جست‌وجو — فقط واحد «متر» قابل اتصال' : 'واحد باید عدد'})`}><WarehouseItemPicker items={kind === 'tape' ? allWarehouseItems : compatibleWarehouseItems} value={selectedWarehouseIsIncompatible ? '' : data.warehouse_item_id} onChange={(value) => patch('warehouse_item_id', value)} emptyLabel="— انتخاب قلم انبار —"/></Field>{selectedWarehouseIsIncompatible && <div className="calc-inline-warning"><AlertTriangle/>واحد اتصال فعلی سازگار نیست؛ {kind === 'wire' ? 'برای سیم فقط قلم با واحد گرم' : kind === 'tape' ? 'برای چسب فقط قلم با واحد «متر» قابل اتصال است' : 'برای این قطعه فقط قلم با واحد عدد'} انتخاب کنید.</div>}</>}
        {warehouseMode === 'new' && <div className="calc-form-grid"><Field label="کد یکتای انبار"><input required value={warehouse.item_code} onChange={(event) => setWarehouse({ ...warehouse, item_code: event.target.value })}/></Field><Field label="نام فارسی"><input required value={warehouse.item_name_fa} onChange={(event) => setWarehouse({ ...warehouse, item_name_fa: event.target.value })}/></Field><Field label="واحد ثابت انبار"><input value={kind === 'wire' ? 'گرم' : kind === 'tape' ? 'متر' : 'عدد'} readOnly aria-readonly="true"/></Field><Field label="گروه"><input value={warehouse.category} onChange={(event) => setWarehouse({ ...warehouse, category: event.target.value })}/></Field><Field label="موجودی اولیه"><input type="number" min="0" step="0.001" value={warehouse.initial_quantity} onChange={(event) => setWarehouse({ ...warehouse, initial_quantity: event.target.value })}/></Field><Field label="حد سفارش"><input type="number" min="0" step="0.001" value={warehouse.min_stock_threshold} onChange={(event) => setWarehouse({ ...warehouse, min_stock_threshold: event.target.value })}/></Field><Field label="ارز قیمت"><select value={warehouse.price_currency} onChange={(event) => setWarehouse({ ...warehouse, price_currency: event.target.value })}><option value="CNY">یوان چین</option><option value="USD">دلار آمریکا</option><option value="IRR">بدون قیمت؛ ثبت بعدی در انبار</option></select></Field>{warehouse.price_currency !== 'IRR' && <><Field label="بهای پایه خرید"><input required type="number" min="0" step="0.000001" value={warehouse.base_cost_price} onChange={(event) => setWarehouse({ ...warehouse, base_cost_price: event.target.value })}/></Field><Field label="بهای پایه فروش"><input required type="number" min="0" step="0.000001" value={warehouse.base_sale_price} onChange={(event) => setWarehouse({ ...warehouse, base_sale_price: event.target.value })}/></Field></>}</div>}
        {warehouseMode === 'none' && <div className="calc-inline-warning"><AlertTriangle/>مدل در فهرست دیده می‌شود، اما تا اتصال به قلم واقعی انبار برای محاسبه غیرفعال خواهد بود.</div>}
      </div>
      <ErrorNotice message={error}/><footer><button type="button" className="calc-secondary" onClick={onClose}>انصراف</button><button type="submit" className="calc-primary" disabled={busy}>{busy ? <RefreshCw className="spin"/> : <Save/>}ثبت و همگام‌سازی</button></footer>
    </form>
  {tapeCreator && <ConsumableModal mode="tape" onClose={() => setTapeCreator(null)} onSaved={(itemId, meta) => { setTapeCreator(false); if (itemId) { patch('mylar_tape_warehouse_item_id', itemId); setAddedTape({ id: itemId, item_code: meta?.item_code || 'NEW', item_name_fa: meta?.item_name_fa || '', unit: 'متر' }); } }}/>}
  </Modal>;
}

function FormulaModal({ catalog, onClose, onSaved }) {
  const [settings, setSettings] = useState(null);
  const [versionCode, setVersionCode] = useState('');
  const [boardVersionCode, setBoardVersionCode] = useState('');
  const [boardConfig, setBoardConfig] = useState({});
  const [boardNotes, setBoardNotes] = useState('');
  const [boardBusy, setBoardBusy] = useState(false);
  const [boardError, setBoardError] = useState('');
  const [tab, setTab] = useState('transformer');
  const [notes, setNotes] = useState('');
  const [config, setConfig] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    getCalculatorAdminSettings().then((data) => {
      setSettings(data);
      setConfig(data.transformer_formula?.config || {});
      const current = data.transformer_formula?.version_code || 'TR-0.1.0';
      setVersionCode(`${current}-R${new Date().toISOString().slice(0, 10).replaceAll('-', '')}`);
      setNotes(data.transformer_formula?.calibration_notes || '');
      setBoardConfig(data.board_formula?.config || {});
      const boardCurrent = data.board_formula?.version_code || 'BOARD-1';
      setBoardVersionCode(`${boardCurrent}-R${new Date().toISOString().slice(0, 10).replaceAll('-', '')}`);
      setBoardNotes(data.board_formula?.calibration_notes || '');
    }).catch((requestError) => setError(requestError.message));
  }, []);
  function patch(key, value) { setConfig((current) => ({ ...current, [key]: Number(value) })); }
  function patchBoard(key, value) { setBoardConfig((current) => ({ ...current, [key]: Number(value) })); }
  function patchBoardBoolean(key, value) { setBoardConfig((current) => ({ ...current, [key]: Boolean(value) })); }
  function patchBoardNested(key, sub, value) { setBoardConfig((current) => ({ ...current, [key]: { ...(current[key] || {}), [sub]: Number(value) } })); }
  async function submitBoard(event) {
    event.preventDefault(); setBoardBusy(true); setBoardError('');
    try { await publishBoardFormula(boardVersionCode, boardConfig, boardNotes); await onSaved(); }
    catch (requestError) { setBoardError(requestError.message); }
    finally { setBoardBusy(false); }
  }
  function patchBoolean(key, value) { setConfig((current) => ({ ...current, [key]: Boolean(value) })); }
  function patchText(key, value) { setConfig((current) => ({ ...current, [key]: value || null })); }
  function patchNested(key, sub, value) { setConfig((current) => ({ ...current, [key]: { ...(current[key] || {}), [sub]: Number(value) } })); }
  const [consumableCreator, setConsumableCreator] = useState(null);
  const [addedConsumable, setAddedConsumable] = useState(null);
  /* چسب پیش‌فرض: کل قلم‌های فعال انبار (هر واحدی) — همان سیاست mig 152 برای چسب بوبین */
  const tapeChoices = addedConsumable ? [...(catalog?.warehouse_items || []), addedConsumable] : (catalog?.warehouse_items || []);
  
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError('');
    try { await publishTransformerFormula(versionCode, config, notes); await onSaved(); }
    catch (requestError) { setError(requestError.message); }
    finally { setBusy(false); }
  }
  return <Modal title="نسخه فرمول و هزینه‌های محرمانه" onClose={onClose} wide>
    <div className="calc-tabs calc-formula-tabs">
      <button type="button" className={tab === 'transformer' ? 'active' : ''} onClick={() => setTab('transformer')}>فرمول ترانس‌پیچی</button>
      <button type="button" className={tab === 'board' ? 'active' : ''} onClick={() => setTab('board')}>فرمول طراحی برد</button>
    </div>
    {!settings && !error && <LoadingBlock/>}{settings && tab === 'transformer' && <form className="calc-component-form" onSubmit={submit}>
      <div className="calc-secret-banner"><ShieldCheck/><span><b>فقط مدیر</b><small>با ثبت، نسخه جدید ساخته می‌شود؛ Snapshot اسناد قبلی تغییر نمی‌کند.</small></span></div>
      <div className="calc-form-section"><h4>هندسه و تولید</h4><div className="calc-form-grid"><Field label="کد نسخه جدید"><input required value={versionCode} onChange={(event) => setVersionCode(event.target.value)}/></Field><Field label="ضریب پرشدگی"><input required type="number" min="0.05" max="1" step="0.01" value={config.packing_factor ?? ''} onChange={(event) => patch('packing_factor', event.target.value)}/></Field><Field label="عایق ثابت بین لایه‌ها (mm)"><input required type="number" min="0" step="0.001" value={config.inter_winding_insulation_mm ?? ''} onChange={(event) => patch('inter_winding_insulation_mm', event.target.value)}/></Field><Field label="سرعت سیم‌پیچی (دور/دقیقه)"><input required type="number" min="1" value={config.winding_speed_turns_per_minute ?? ''} onChange={(event) => patch('winding_speed_turns_per_minute', event.target.value)}/></Field><div className="calc-form-hint">تنظیم هر سیم‌پیچ: ۳۰ ثانیه؛ مونتاژ هر ترانس: ۳۰ ثانیه</div><Field label="چگالی مس (g/cm³)"><input required type="number" min="0.01" step="0.01" value={config.copper_density_g_cm3 ?? ''} onChange={(event) => patch('copper_density_g_cm3', event.target.value)}/></Field></div></div>
      <div className="calc-form-section"><h4>هزینه و قیمت محرمانه</h4><div className="calc-form-grid"><Field label="سود افزایشی (%)"><input required type="number" min="0" step="0.1" value={config.profit_percent ?? ''} onChange={(event) => patch('profit_percent', event.target.value)}/></Field><Field label="ضریب قیمت نمونه"><input required type="number" min="1" step="0.1" value={config.sample_multiplier ?? ''} onChange={(event) => patch('sample_multiplier', event.target.value)}/></Field><Field label="ستاپ نمونه (ریال)"><input type="number" min="0" step="10000" value={config.sample_setup_rial ?? ''} onChange={(event) => patch('sample_setup_rial', event.target.value)}/></Field><Field label="دستمزد ساعتی (ریال)"><input type="number" min="0" step="10000" value={config.labor_hour_rial ?? ''} onChange={(event) => patch('labor_hour_rial', event.target.value)}/></Field><Field label="سربار (%)"><input type="number" min="0" step="0.1" value={config.overhead_percent ?? ''} onChange={(event) => patch('overhead_percent', event.target.value)}/></Field><Field label="گرد کردن قیمت (ریال)"><input type="number" min="1" step="1000" value={config.price_rounding_rial ?? ''} onChange={(event) => patch('price_rounding_rial', event.target.value)}/></Field><Field label="حوض قلع (ریال)"><input type="number" min="0" step="1000" value={config.solder_cost_rial ?? ''} onChange={(event) => patch('solder_cost_rial', event.target.value)}/></Field><Field label="گرم قلع هر ترانس"><input type="number" min="0" step="0.1" value={config.tin_grams_per_transformer ?? ''} onChange={(event) => patch('tin_grams_per_transformer', event.target.value)}/></Field><Field label="قیمت هر گرم قلع (ریال)"><input type="number" min="0" step="1000" value={config.tin_price_per_g_rial ?? ''} onChange={(event) => patch('tin_price_per_g_rial', event.target.value)}/></Field><Field label="شارلاک (ریال)"><input type="number" min="0" step="1000" value={config.varnish_cost_rial ?? ''} onChange={(event) => patch('varnish_cost_rial', event.target.value)}/></Field><Field label="تست (ریال)"><input type="number" min="0" step="1000" value={config.test_cost_rial ?? ''} onChange={(event) => patch('test_cost_rial', event.target.value)}/></Field><Field label="بسته‌بندی (ریال)"><input type="number" min="0" step="1000" value={config.packaging_cost_rial ?? ''} onChange={(event) => patch('packaging_cost_rial', event.target.value)}/></Field><Field label="عملیات گپ (ریال)"><input type="number" min="0" step="1000" value={config.gap_cost_rial ?? ''} onChange={(event) => patch('gap_cost_rial', event.target.value)}/></Field><Field label="یادداشت کالیبراسیون"><input value={notes} onChange={(event) => setNotes(event.target.value)}/></Field></div><small className="calc-form-hint">اگر «گرم قلع هر ترانس» بزرگ‌تر از صفر باشد، هزینه قلع = گرم × قیمت هر گرم محاسبه و مبلغ ثابت «حوض قلع» نادیده گرفته می‌شود. قیمت فروش روز هر سیم از انبار دریافت می‌شود.</small></div>
      <div className="calc-form-section"><h4>چسب و نوار مایلار (محاسبه‌ای از هندسه)</h4><div className="calc-form-grid"><Field label="قلم پیش‌فرض نوار مایلار (وقتی بوبین انتخابی ندارد)"><WarehouseItemPicker items={tapeChoices} value={config.mylar_tape_warehouse_item_id || ''} onChange={(value) => patchText('mylar_tape_warehouse_item_id', value)} emptyLabel="— قطع از BOM —" unitLabel="کل قلم‌های فعال انبار — هر واحدی قابل انتخاب است"/><button type="button" className="calc-consumable-add" onClick={() => setConsumableCreator('tape')}><Plus/>قلم چسب جدید</button></Field><Field label="طول هر رول مایلار غیرمتری (متر)"><input type="number" min="0.001" step="0.001" value={config.mylar_tape_roll_length_m ?? 66} onChange={(event) => patch('mylar_tape_roll_length_m', event.target.value)}/></Field><Field label="دور عایق بعد از هر سیم‌پیچ"><input type="number" min="0" step="1" value={config.insulation_wraps_per_layer ?? ''} onChange={(event) => patch('insulation_wraps_per_layer', event.target.value)}/></Field><Field label="دور چسب دور ترانس نهایی"><input type="number" min="0" step="1" value={config.finishing_tape_wraps ?? ''} onChange={(event) => patch('finishing_tape_wraps', event.target.value)}/></Field><Field label="دور چسب مایلار دور هسته"><input type="number" min="0" step="1" value={config.core_tape_wraps ?? ''} onChange={(event) => patch('core_tape_wraps', event.target.value)}/></Field></div><small className="calc-form-hint">مصرف شامل عایق سیم‌پیچ، چسب نهایی و چسب هسته است. قلم متری با متر محاسبه می‌شود؛ هر واحد غیرمتری یک رول با طول تنظیم‌شده است و موجودی آن به‌صورت کسری کنترل می‌شود.</small></div>
      <div className="calc-form-section visibility"><h4>نمایش ریز قیمت‌گذاری در محاسبه‌گر</h4><label className="calc-setting-toggle"><input type="checkbox" checked={Boolean(config.show_internal_pricing_breakdown)} onChange={(event) => patchBoolean('show_internal_pricing_breakdown', event.target.checked)}/><span><b>نمایش تمام هزینه‌ها و محاسبات برای کارکنان مجاز</b><small>در صورت فعال‌بودن، بهای هسته، بوبین، سیم، دستمزد، عملیات، سربار و سود پایین همه محاسبات ترانس نمایش داده می‌شود. این اطلاعات هرگز در خروجی مشتری یا WordPress قرار نمی‌گیرد.</small></span></label></div>
      <ErrorNotice message={error}/>
      <footer><button type="button" className="calc-secondary" onClick={onClose}>انصراف</button><button type="submit" className="calc-primary" disabled={busy}>{busy ? <RefreshCw className="spin"/> : <Save/>}انتشار نسخه فرمول ترانس</button></footer>
      </form>}
      {tab === 'board' && settings && <form className="calc-component-form" onSubmit={submitBoard}>
        <div className="calc-secret-banner"><ShieldCheck/><span><b>فقط مدیر</b><small>تغییر این اعداد، قیمت طراحی برد را برای سفارش‌های بعدی عوض می‌کند؛ اسناد قبلی تغییر نمی‌کنند.</small></span></div>
        <div className="calc-form-section"><h4>نسخهٔ فرمول برد</h4><div className="calc-form-grid">
          <Field label="کد نسخه جدید"><input required value={boardVersionCode} onChange={(event) => setBoardVersionCode(event.target.value)}/></Field>
          <Field label="یادداشت کالیبراسیون"><input value={boardNotes} onChange={(event) => setBoardNotes(event.target.value)}/></Field>
        </div><small className="calc-form-hint">محرمانه: قیمت طراحی = (ساعت مهندسی × نرخ ساعت + فیکسچر + نمونه‌ها) × ضریب ارزش × (۱+سود). در حالت تحویل کامل دیتا یک‌بار × ضریب تحویل می‌شود.</small></div>
      <div className="calc-form-section"><h4>قیمت‌گذاری طراحی برد — نرخ و ضریب‌ها (محرمانه)</h4><div className="calc-form-grid">
        <Field label="نرخ ساعت مهندسی (ریال)" hint="ستون اصلی قیمت: ساعت‌های محاسبه‌شده × این نرخ"><input type="number" min="0" step="10000" value={boardConfig.board_rate_hour_rial ?? ''} onChange={(event) => patchBoard('board_rate_hour_rial', event.target.value)}/></Field>
        <Field label="ضریب ارزش طراحی" hint="بهای خام طراحی × این ضریب (پیش‌فرض ۶)"><input type="number" min="1" step="0.1" value={boardConfig.board_value_factor ?? ''} onChange={(event) => patchBoard('board_value_factor', event.target.value)}/></Field>
        <Field label="ضریب طراحی نیم‌بهایی" hint="برای حالت «طراحی سفارشی نیم‌بهایی» (پیش‌فرض ۴)"><input type="number" min="0.1" step="0.1" value={boardConfig.board_light_design_factor ?? ''} onChange={(event) => patchBoard('board_light_design_factor', event.target.value)}/></Field>
        <Field label="ضریب تحویل کامل دیتا و دایاگرام" hint="۱٫۵ = ۵۰٪ بیشتر از حالت عادی"><input type="number" min="1" step="0.1" value={boardConfig.board_full_data_multiplier ?? ''} onChange={(event) => patchBoard('board_full_data_multiplier', event.target.value)}/></Field>
        <Field label="سود طراحی (%)"><input type="number" min="0" step="0.1" value={boardConfig.board_profit_percent ?? ''} onChange={(event) => patchBoard('board_profit_percent', event.target.value)}/></Field>
        <Field label="سود تولید هر عدد (%)"><input type="number" min="0" step="0.1" value={boardConfig.board_prod_profit_percent ?? ''} onChange={(event) => patchBoard('board_prod_profit_percent', event.target.value)}/></Field>
        <Field label="گرد کردن قیمت طراحی (ریال)"><input type="number" min="100000" step="100000" value={boardConfig.board_price_rounding_rial ?? ''} onChange={(event) => patchBoard('board_price_rounding_rial', event.target.value)}/></Field>
        <Field label="گرد کردن قیمت هر عدد (ریال)"><input type="number" min="1000" step="1000" value={boardConfig.board_unit_rounding_rial ?? ''} onChange={(event) => patchBoard('board_unit_rounding_rial', event.target.value)}/></Field>
      </div><small className="calc-form-hint">قیمت طراحی = (ساعت مهندسی × نرخ ساعت + فیکسچر + نمونه‌ها) × ضریب ارزش × (۱+سود) و در حالت تحویل کامل دیتا یک‌بار دیگر × ضریب تحویل. قیمت هر عدد = (BOM + مونتاژ) × ضریب پلهٔ تعداد × (۱+سود تولید).</small></div>
      <div className="calc-form-section"><h4>ساعت مهندسی برد</h4><div className="calc-form-grid">
        <Field label="پایهٔ پروژه (ساعت)"><input type="number" min="0" step="1" value={boardConfig.board_base_hours ?? ''} onChange={(event) => patchBoard('board_base_hours', event.target.value)}/></Field>
        <Field label="توان: پایه (ساعت)"><input type="number" min="0" step="1" value={boardConfig.board_power_hours_base ?? ''} onChange={(event) => patchBoard('board_power_hours_base', event.target.value)}/></Field>
        <Field label="توان: ساعت به ازای هر وات"><input type="number" min="0" step="0.01" value={boardConfig.board_power_hours_per_watt ?? ''} onChange={(event) => patchBoard('board_power_hours_per_watt', event.target.value)}/></Field>
        <Field label="سقف ساعت توان"><input type="number" min="1" step="1" value={boardConfig.board_power_hours_max ?? ''} onChange={(event) => patchBoard('board_power_hours_max', event.target.value)}/></Field>
        <Field label="ضریب توپولوژی غیرایزوله"><input type="number" min="0" step="0.05" value={boardConfig.board_topo_non_isolated ?? ''} onChange={(event) => patchBoard('board_topo_non_isolated', event.target.value)}/></Field>
        <Field label="ضریب ایزوله ≤۱۵۰ وات"><input type="number" min="0" step="0.05" value={boardConfig.board_topo_isolated_small ?? ''} onChange={(event) => patchBoard('board_topo_isolated_small', event.target.value)}/></Field>
        <Field label="ضریب ایزوله ۱۵۱–۴۰۰ وات"><input type="number" min="0" step="0.05" value={boardConfig.board_topo_isolated_medium ?? ''} onChange={(event) => patchBoard('board_topo_isolated_medium', event.target.value)}/></Field>
        <Field label="ضریب ایزوله بالای ۴۰۰ وات"><input type="number" min="0" step="0.05" value={boardConfig.board_topo_isolated_large ?? ''} onChange={(event) => patchBoard('board_topo_isolated_large', event.target.value)}/></Field>
        <Field label="ورودی AC (ساعت)"><input type="number" min="0" step="1" value={boardConfig.board_input_hours_ac ?? ''} onChange={(event) => patchBoard('board_input_hours_ac', event.target.value)}/></Field>
        <Field label="ورودی DC (ساعت)"><input type="number" min="0" step="1" value={boardConfig.board_input_hours_dc ?? ''} onChange={(event) => patchBoard('board_input_hours_dc', event.target.value)}/></Field>
        <Field label="ورودی پهن (ساعت اضافه)"><input type="number" min="0" step="1" value={boardConfig.board_input_hours_wide ?? ''} onChange={(event) => patchBoard('board_input_hours_wide', event.target.value)}/></Field>
        <Field label="هر خروجی اضافه (ساعت)"><input type="number" min="0" step="1" value={boardConfig.board_output_hours_per_extra ?? ''} onChange={(event) => patchBoard('board_output_hours_per_extra', event.target.value)}/></Field>
        <Field label="هر خروجی ایزوله (ساعت)"><input type="number" min="0" step="1" value={boardConfig.board_output_hours_per_isolated ?? ''} onChange={(event) => patchBoard('board_output_hours_per_isolated', event.target.value)}/></Field>
        <Field label="هر خروجی پرجریان (ساعت)"><input type="number" min="0" step="1" value={boardConfig.board_output_hours_high_current ?? ''} onChange={(event) => patchBoard('board_output_hours_high_current', event.target.value)}/></Field>
        <Field label="آستانهٔ جریان بالا (A)"><input type="number" min="1" step="1" value={boardConfig.board_high_current_a ?? ''} onChange={(event) => patchBoard('board_high_current_a', event.target.value)}/></Field>
        <Field label="چیدمان: مساحت ÷ عدد"><input type="number" min="1" step="1" value={boardConfig.board_layout_area_divisor ?? ''} onChange={(event) => patchBoard('board_layout_area_divisor', event.target.value)}/></Field>
        <Field label="چیدمان: ضریب"><input type="number" min="0" step="0.1" value={boardConfig.board_layout_multiplier ?? ''} onChange={(event) => patchBoard('board_layout_multiplier', event.target.value)}/></Field>
        <Field label="اعتبارسنجی و بازبینی (ضریب)"><input type="number" min="1" step="0.05" value={boardConfig.board_validation_factor ?? ''} onChange={(event) => patchBoard('board_validation_factor', event.target.value)}/></Field>
        <Field label="ذخیرهٔ ریسک (ضریب)"><input type="number" min="0" step="0.05" value={boardConfig.board_risk_factor ?? ''} onChange={(event) => patchBoard('board_risk_factor', event.target.value)}/></Field>
      </div></div>
      <div className="calc-form-section"><h4>فیکسچر، نمونه، BOM و مونتاژ برد</h4><div className="calc-form-grid">
        <Field label="فیکسچر تست پایه (ریال)"><input type="number" min="0" step="100000" value={boardConfig.board_fixture_base_rial ?? ''} onChange={(event) => patchBoard('board_fixture_base_rial', event.target.value)}/></Field>
        <Field label="فیکسچر به ازای هر خروجی (ریال)"><input type="number" min="0" step="100000" value={boardConfig.board_fixture_per_output_rial ?? ''} onChange={(event) => patchBoard('board_fixture_per_output_rial', event.target.value)}/></Field>
        <Field label="تعداد نمونهٔ اولیه"><input type="number" min="0" step="1" value={boardConfig.board_samples_count ?? ''} onChange={(event) => patchBoard('board_samples_count', event.target.value)}/></Field>
        <Field label="ضریب BOM نمونه"><input type="number" min="1" step="0.05" value={boardConfig.board_sample_bom_multiplier ?? ''} onChange={(event) => patchBoard('board_sample_bom_multiplier', event.target.value)}/></Field>
        <Field label="BOM: پایه (ریال)"><input type="number" min="0" step="100000" value={boardConfig.board_bom_fixed_rial ?? ''} onChange={(event) => patchBoard('board_bom_fixed_rial', event.target.value)}/></Field>
        <Field label="BOM: به ازای هر وات (ریال)"><input type="number" min="0" step="1000" value={boardConfig.board_bom_per_watt_rial ?? ''} onChange={(event) => patchBoard('board_bom_per_watt_rial', event.target.value)}/></Field>
        <Field label="ضریب BOM غیرایزوله"><input type="number" min="0" step="0.05" value={boardConfig.board_bom_non_isolated_factor ?? ''} onChange={(event) => patchBoard('board_bom_non_isolated_factor', event.target.value)}/></Field>
        <Field label="افزایش BOM هر خروجی اضافه"><input type="number" min="0" step="0.01" value={boardConfig.board_bom_per_output ?? ''} onChange={(event) => patchBoard('board_bom_per_output', event.target.value)}/></Field>
        <Field label="مونتاژ: پایه (ریال)"><input type="number" min="0" step="100000" value={boardConfig.board_assembly_fixed_rial ?? ''} onChange={(event) => patchBoard('board_assembly_fixed_rial', event.target.value)}/></Field>
        <Field label="مونتاژ: هر قطعه (ریال)"><input type="number" min="0" step="1000" value={boardConfig.board_assembly_per_component_rial ?? ''} onChange={(event) => patchBoard('board_assembly_per_component_rial', event.target.value)}/></Field>
        <Field label="قطعات: پایه"><input type="number" min="0" step="1" value={boardConfig.board_components_base ?? ''} onChange={(event) => patchBoard('board_components_base', event.target.value)}/></Field>
        <Field label="قطعات: به ازای هر وات"><input type="number" min="0" step="0.01" value={boardConfig.board_components_per_watt ?? ''} onChange={(event) => patchBoard('board_components_per_watt', event.target.value)}/></Field>
        <Field label="قطعات: هر خروجی اضافه"><input type="number" min="0" step="1" value={boardConfig.board_components_per_output ?? ''} onChange={(event) => patchBoard('board_components_per_output', event.target.value)}/></Field>
      </div><small className="calc-form-hint">مقادیر BOM و مونتاژ فقط برای برآورد است؛ قیمت واقعی ساخت بعد از بررسی مهندسی اعلام می‌شود.</small></div>
      <div className="calc-form-section"><h4>راندمان، تخمین مساحت و پلهٔ تعداد</h4><div className="calc-form-grid">
        <Field label="راندمان غیرایزوله"><input type="number" min="0.5" max="1" step="0.01" value={boardConfig.board_eta?.non_isolated ?? ''} onChange={(event) => patchBoardNested('board_eta', 'non_isolated', event.target.value)}/></Field>
        <Field label="راندمان ایزوله ≤۱۰۰ وات"><input type="number" min="0.5" max="1" step="0.01" value={boardConfig.board_eta?.isolated_le_100 ?? ''} onChange={(event) => patchBoardNested('board_eta', 'isolated_le_100', event.target.value)}/></Field>
        <Field label="راندمان ایزوله ۱۰۱–۳۰۰ وات"><input type="number" min="0.5" max="1" step="0.01" value={boardConfig.board_eta?.isolated_le_300 ?? ''} onChange={(event) => patchBoardNested('board_eta', 'isolated_le_300', event.target.value)}/></Field>
        <Field label="راندمان ایزوله بالای ۳۰۰ وات"><input type="number" min="0.5" max="1" step="0.01" value={boardConfig.board_eta?.isolated_gt_300 ?? ''} onChange={(event) => patchBoardNested('board_eta', 'isolated_gt_300', event.target.value)}/></Field>
        <Field label="مساحت: a ایزوله (cm²)"><input type="number" min="0" step="0.1" value={boardConfig.board_area_iso_a ?? ''} onChange={(event) => patchBoard('board_area_iso_a', event.target.value)}/></Field>
        <Field label="مساحت: b ایزوله"><input type="number" min="0" step="0.1" value={boardConfig.board_area_iso_b ?? ''} onChange={(event) => patchBoard('board_area_iso_b', event.target.value)}/></Field>
        <Field label="مساحت: a غیرایزوله"><input type="number" min="0" step="0.1" value={boardConfig.board_area_noniso_a ?? ''} onChange={(event) => patchBoard('board_area_noniso_a', event.target.value)}/></Field>
        <Field label="مساحت: b غیرایزوله"><input type="number" min="0" step="0.1" value={boardConfig.board_area_noniso_b ?? ''} onChange={(event) => patchBoard('board_area_noniso_b', event.target.value)}/></Field>
        <Field label="نمای توان در تخمین مساحت"><input type="number" min="0.1" max="1.5" step="0.01" value={boardConfig.board_area_power_exponent ?? ''} onChange={(event) => patchBoard('board_area_power_exponent', event.target.value)}/></Field>
        <Field label="ضریب مساحت DC"><input type="number" min="0" step="0.05" value={boardConfig.board_area_dc_factor ?? ''} onChange={(event) => patchBoard('board_area_dc_factor', event.target.value)}/></Field>
        <Field label="ضریب مساحت با PFC"><input type="number" min="0" step="0.05" value={boardConfig.board_area_pfc_factor ?? ''} onChange={(event) => patchBoard('board_area_pfc_factor', event.target.value)}/></Field>
        <Field label="افزایش مساحت هر خروجی اضافه"><input type="number" min="0" step="0.01" value={boardConfig.board_area_per_output ?? ''} onChange={(event) => patchBoard('board_area_per_output', event.target.value)}/></Field>
      </div><small className="calc-form-hint">پلهٔ تعداد روی قیمت هر عدد ضرب می‌شود: ۱→۱، ۱۰→۰٫۹۶، ۵۰→۰٫۹۰، ۲۰۰→۰٫۸۴، ۱۰۰۰→۰٫۷۸ (در تنظیمات فرمول قابل تغییر است).</small></div>
      <div className="calc-form-section visibility"><h4>نمایش ریز قیمت‌گذاری در محاسبه‌گر</h4><label className="calc-setting-toggle"><input type="checkbox" checked={Boolean(boardConfig.show_internal_pricing_breakdown)} onChange={(event) => patchBoardBoolean('show_internal_pricing_breakdown', event.target.checked)}/><span><b>نمایش ریز ساعت مهندسی برای کارکنان مجاز</b><small>این اطلاعات هرگز در خروجی مشتری یا WordPress قرار نمی‌گیرد.</small></span></label></div>
      <ErrorNotice message={boardError}/>
      <footer><button type="button" className="calc-secondary" onClick={onClose}>انصراف</button><button type="submit" className="calc-primary" disabled={boardBusy}>{boardBusy ? <RefreshCw className="spin"/> : <Save/>}انتشار نسخه فرمول برد</button></footer>
      </form>}
    {consumableCreator && <ConsumableModal mode={consumableCreator} onClose={() => setConsumableCreator(null)} onSaved={(itemId, meta) => { const kindKey = 'mylar_tape_warehouse_item_id'; setConsumableCreator(null); if (itemId) { patchText(kindKey, itemId); setAddedConsumable({ id: itemId, item_code: meta?.item_code || 'NEW', item_name_fa: meta?.item_name_fa || '', unit: 'متر' }); } }}/>}
  </Modal>;
}

function CatalogView({ catalog, reload, hasRole }) {
  const [modal, setModal] = useState(null);
  const [error, setError] = useState('');
  const canManage = hasRole(['admin', 'warehouse', 'production']);
  const canCreateWarehouse = hasRole(['admin', 'warehouse']);
  const missingCores = catalog.cores.filter((core) => !(core.calculable) || !catalog.bobbins.some((bobbin) => bobbin.core_id === core.id && (bobbin.calculable)));
  async function saved() { setModal(null); await reload(); }
  return <div className="calc-catalog-layout">
    <section className="calc-health-grid"><div><b>{formatNumber(catalog.cores.length)}</b><span>هسته ثبت‌شده</span></div><div><b>{formatNumber(catalog.bobbins.length)}</b><span>بوبین دقیق</span></div><div><b>{formatNumber(catalog.wires.length)}</b><span>قطر سیم</span></div><div className={missingCores.length ? 'warning' : 'ok'}><b>{formatNumber(missingCores.length)}</b><span>هسته نیازمند تکمیل/اتصال</span></div></section>
    <ErrorNotice message={error}/>
    <section className="calc-card">
      <div className="calc-card-title"><div><Boxes/><h2>هسته‌ها و بوبین‌های متناظر</h2></div>{canManage && <div className="calc-toolbar"><button className="calc-secondary" onClick={() => setModal({ kind: 'core' })}><PackagePlus/>هسته جدید</button><button className="calc-secondary" onClick={() => setModal({ kind: 'bobbin' })}><PackagePlus/>بوبین جدید</button><button className="calc-secondary" onClick={() => setModal({ kind: 'wire' })}><PackagePlus/>سیم جدید</button></div>}</div>
      <div className="calc-component-grid">{catalog.cores.map((core) => {
        const coreBobbins = catalog.bobbins.filter((bobbin) => bobbin.core_id === core.id);
        const coreReady = core.calculable;
        const ready = coreReady && coreBobbins.some((bobbin) => bobbin.calculable);
        const coreIssue = !core.mapped ? 'هسته به قلم انبار وصل نیست' : !core.unit_valid ? 'واحد قلم هسته باید عدد باشد' : !core.priced ? 'قیمت فروش هسته در انبار ثبت نشده' : !core.technical_complete ? 'Ae / عرض پایه مرکزی هسته خالی است' : null;
        const bobbinIssue = coreReady && !coreBobbins.some((b) => b.calculable) ? (coreBobbins.length ? 'هیچ بوبینی اتصال/قیمت معتبر ندارد' : 'هیچ بوبینی ثبت نشده') : null;
        return <article className={`calc-component-card ${ready ? 'ready' : 'incomplete'}`} key={core.id}><header><div><h3>{core.model_code}</h3><span>{core.family} · {core.material || '—'}</span></div><span className="state">{ready ? 'آماده محاسبه' : 'غیرفعال تا تکمیل'}</span></header>{!ready && (coreIssue || bobbinIssue) ? <div className="calc-inline-warning" style={{ margin: '8px 12px 0' }}><AlertTriangle/>{coreIssue || bobbinIssue}</div> : null}<div className={`calc-stock-line ${coreReady ? 'connected' : ''}`}><Warehouse/><span>{core.warehouse_code ? `${core.warehouse_code} · موجودی قابل رزرو ${formatNumber(core.available_qty)} عدد` : 'هسته به انبار متصل نیست'}</span>{canManage && <button type="button" className="calc-connect-action" onClick={() => setModal({ kind: 'core', existing: core })}><Link2/>{core.mapped ? 'تغییر اتصال هسته' : 'اتصال هسته به انبار'}</button>}</div><div className="calc-bobbin-list">{coreBobbins.map((bobbin) => { const bobbinReady = bobbin.calculable; return <div key={bobbin.id}><span><b>{bobbin.pins_left}+{bobbin.pins_right} پین · {bobbin.mount_orientation}</b><small>BW {formatNumber(bobbin.window_width_mm)} · HW {formatNumber(bobbin.window_height_mm)} · MLT {formatNumber(bobbin.mean_turn_length_mm)} mm{bobbin.mylar_tape_code ? ` · چسب ${bobbin.mylar_tape_code}` : ''}</small></span><em className={bobbinReady ? 'ok' : ''}>{bobbinReady ? `انبار ${formatNumber(bobbin.available_qty)} عدد` : 'بدون اتصال معتبر'}</em>{canManage && <button className="calc-icon" onClick={() => setModal({ kind: 'bobbin', existing: bobbin })}><Settings2/></button>}</div>; })}{!coreBobbins.length && <div className="missing"><AlertTriangle/>بوبین واقعی ثبت نشده است؛ هیچ بُعدی حدس زده نمی‌شود.</div>}</div>{canManage && <footer><button onClick={() => setModal({ kind: 'core', existing: core })}><Settings2/>ویرایش مشخصات هسته</button><button onClick={() => setModal({ kind: 'bobbin', prefill: { core_id: core.id } })}><Plus/>افزودن بوبین متناظر</button></footer>}</article>;
      })}</div>
    </section>
    <section className="calc-card">
      <div className="calc-card-title"><div><Zap/><h2>سیم‌های مسی لاکی</h2></div><span className="calc-sync-badge"><Link2/>قطر شامل لاک</span></div>
      <div className="calc-wire-grid">{catalog.wires.map((wire) => { const ready = wire.calculable; const issue = !wire.mapped ? 'بدون اتصال انبار' : !wire.unit_valid ? 'واحد اتصال باید گرم باشد' : !wire.priced ? 'قیمت روز انبار ثبت نشده است' : 'نیازمند تکمیل'; return <article key={wire.id} className={ready ? 'ready' : 'incomplete'}><b>{formatWireLabel(wire.diameter_mm, wire.awg)}</b><span className={`wire-state ${ready ? 'ok' : ''}`}>{ready ? 'آماده محاسبه' : 'غیرفعال تا تکمیل'}</span><small>{ready ? `${wire.warehouse_code} · ${formatNumber(wire.available_qty)} گرم` : issue}</small>{canManage && <button onClick={() => setModal({ kind: 'wire', existing: wire })}><Settings2/>ویرایش / اتصال</button>}</article>; })}</div>
    </section>
    <section className="calc-card">
      <div className="calc-card-title"><div><Zap/><h2>نوار مایلار (چسب ترانس) — عرض‌ها</h2></div><span className="calc-sync-badge"><Link2/>واحد انبار فقط متر</span></div>
      <div className="calc-wire-grid">{(catalog.tapes || []).map((tape) => { const ready = tape.calculable; const issue = !tape.mapped ? 'بدون اتصال انبار' : !tape.unit_valid ? 'واحد اتصال باید متر باشد' : !tape.priced ? 'قیمت متر انبار ثبت نشده است' : 'نیازمند تکمیل'; return <article key={tape.id} className={ready ? 'ready' : 'incomplete'}><b>مایلار {formatNumber(tape.width_mm)} mm</b><span className={`wire-state ${ready ? 'ok' : ''}`}>{ready ? 'آماده محاسبه' : 'غیرفعال تا تکمیل'}</span><small>{ready ? `${tape.warehouse_code} · ${formatNumber(tape.available_qty)} متر` : issue}{tape.bobbin_count ? ` · ${formatNumber(tape.bobbin_count)} بوبین` : ''}</small>{canManage && <button onClick={() => setModal({ kind: 'tape', existing: tape })}><Settings2/>ویرایش / اتصال</button>}</article>; })}{!(catalog.tapes || []).length && <div className="missing"><AlertTriangle/>کاتالوگ عرضها لود نشده — Migration 149 اجرا نشده یا صفحه قدیمی است (Ctrl+F5).</div>}</div>
      {canManage && <footer className="calc-card-actions"><button className="calc-secondary" onClick={() => setModal({ kind: 'tape' })}><PackagePlus/>عرض جدید مایلار</button></footer>}
    </section>
    {modal && modal.kind !== 'formula' && <ComponentModal key={`${modal.kind}-${modal.existing?.id || modal.prefill?.core_id || 'new'}`} kind={modal.kind} existing={modal.existing || null} prefill={modal.prefill || null} catalog={catalog} canCreateWarehouse={canCreateWarehouse} onClose={() => setModal(null)} onSaved={saved}/>} 
  </div>;
}

function CalculatorSettings({ catalog, reload }) {
  const [modal, setModal] = useState(null);
  const [error, setError] = useState('');
  const [publicConfirm, setPublicConfirm] = useState(false);
  const [boardConfirm, setBoardConfirm] = useState(false);
  const [flagBusy, setFlagBusy] = useState(false);
  const [boardFlagBusy, setBoardFlagBusy] = useState(false);
  async function saved() { setModal(null); await reload(); }
  async function updateFlag(enabled) { setFlagBusy(true); setError(''); try { await setCalculatorPublicFlag(enabled, enabled ? publicConfirm : false); await reload(); setPublicConfirm(false); } catch (requestError) { setError(requestError.message); } finally { setFlagBusy(false); } }
  async function updateBoardFlag(enabled) { setBoardFlagBusy(true); setError(''); try { await setCalculatorPublicBoardFlag(enabled, enabled ? boardConfirm : false); await reload(); setBoardConfirm(false); } catch (requestError) { setError(requestError.message); } finally { setBoardFlagBusy(false); } }
  return <div className="calc-catalog-layout">
    <ErrorNotice message={error}/>
    <section className="calc-card calc-public-flag calc-public-flag--split"><div className="calc-public-flag-head"><ShieldCheck/><span><b>فرمول محرمانه و نمایش در سایت</b><small>هر محاسبه‌گر کلید مستقل دارد؛ خاموش‌کردن یکی روی دیگری اثر ندارد.</small></span><button className="formula" onClick={() => setModal({ kind: 'formula' })}><Settings2/>نسخه فرمول و هزینه‌ها</button></div>
      <div className="calc-visibility-rows">
        <div className={`calc-visibility-row ${catalog.public_transformer_visible ? 'on' : 'off'}`}>
          <span className="calc-visibility-name"><Layers3/><b>محاسبه‌گر ترانس‌فرمر</b><small>{catalog.public_transformer_visible ? 'در سایت نمایش داده می‌شود' : (catalog.public_quote_enabled && !catalog.public_quote_calibrated ? 'روشن است ولی تأیید کالیبراسیون ندارد — سایت ۵۰۳ می‌گیرد' : 'در سایت نمایش داده نمی‌شود')}</small></span>
          {catalog.public_transformer_visible
            ? <button disabled={flagBusy} onClick={() => updateFlag(false)}>خاموش‌کردن نمایش در سایت</button>
            : <div className="calc-flag-action"><label><input type="checkbox" checked={publicConfirm} onChange={(event) => setPublicConfirm(event.target.checked)}/>کالیبراسیون نهایی را تأیید می‌کنم</label><button disabled={!publicConfirm || flagBusy} onClick={() => updateFlag(true)}>نمایش در سایت</button></div>}
        </div>
        <div className={`calc-visibility-row ${catalog.public_board_visible ? 'on' : 'off'}`}>
          <span className="calc-visibility-name"><CircuitBoard/><b>محاسبه‌گر برد</b><small>{catalog.public_board_visible ? 'در سایت نمایش داده می‌شود' : (catalog.public_board_enabled && !catalog.public_board_calibrated ? 'روشن است ولی تأیید کالیبراسیون ندارد — سایت ۵۰۳ می‌گیرد' : 'در سایت نمایش داده نمی‌شود')}</small></span>
          {catalog.public_board_visible
            ? <button disabled={boardFlagBusy} onClick={() => updateBoardFlag(false)}>خاموش‌کردن نمایش در سایت</button>
            : <div className="calc-flag-action"><label><input type="checkbox" checked={boardConfirm} onChange={(event) => setBoardConfirm(event.target.checked)}/>کالیبراسیون نهایی برد را تأیید می‌کنم</label><button disabled={!boardConfirm || boardFlagBusy} onClick={() => updateBoardFlag(true)}>نمایش در سایت</button></div>}
        </div>
      </div>
    </section>
    {modal?.kind === 'formula' && <FormulaModal catalog={catalog} onClose={() => setModal(null)} onSaved={saved}/>}
  </div>;
}

export default function CalculatorModule() {
  const { hasRole } = useAuth();
  const [designer, setDesigner] = useState('transformer');
  const [section, setSection] = useState('design');
  const [catalog, setCatalog] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [quoteRefresh, setQuoteRefresh] = useState(0);
  async function loadCatalog() { setLoading(true); try { setCatalog(await getCalculatorCatalog()); setError(''); } catch (requestError) { setError(requestError.message); } finally { setLoading(false); } }
  useEffect(() => { loadCatalog(); }, []);
  return <main className="calculator-module" dir="rtl">
    <Hero designer={designer} setDesigner={setDesigner} section={section} setSection={setSection} canSettings={hasRole('admin')}/>
    <div className="calc-page-body"><ErrorNotice message={error} onClose={() => setError('')}/>{loading && <LoadingBlock/>}{!loading && catalog && <>
      {section === 'design' && designer === 'transformer' && <TransformerDesigner catalog={catalog} onQuoteSaved={() => setQuoteRefresh((value) => value + 1)}/>} 
      {section === 'design' && designer === 'board' && <BoardDesigner/>}
      {section === 'orders' && <OrdersView refreshToken={quoteRefresh} hasRole={hasRole}/>} 
      {section === 'board-orders' && <BoardOrdersView refreshToken={quoteRefresh}/>}
      {section === 'catalog' && <CatalogView catalog={catalog} reload={loadCatalog} hasRole={hasRole}/>}
      {section === 'settings' && hasRole('admin') && <CalculatorSettings catalog={catalog} reload={loadCatalog}/>} 
    </>}</div>
  </main>;
}

// Exported for component-level regression tests.
export { FormulaModal, OrdersView, BoardOrdersView, CalculatorSettings, ArchivePanel };
