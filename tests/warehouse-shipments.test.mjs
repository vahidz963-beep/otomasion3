import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  normalizeShipmentStatus,
  shipmentLineText,
  shipmentLines,
  shipmentSearchText,
  shipmentSourceLabel,
  shipmentStats,
  shipmentStatusLabel,
} from '../src/lib/shipmentModel.js';

const structured = {
  id: 'shipment-1',
  shipment_number: 'SHP-1405-00001',
  source_type: 'production',
  order_sales_path: 'production',
  related_order_id: 'order-1',
  order_code: 'ORD-1001',
  customer_name: 'مشتری نمونه',
  status: 'sent',
  line_items: [
    { id: 'line-1', line_no: 1, item_code: 'TR-01', item_name: 'ترانس نمونه', quantity: 25, unit: 'عدد' },
    { id: 'line-2', line_no: 2, item_code: 'PCB-02', item_name: 'برد کنترل', quantity: 10, unit: 'عدد' },
  ],
};
const manual = { id: 'shipment-2', source_type: 'manual', is_manual_record: true, status: 'ready', item_summary: 'ارسال نمونه متنی' };
const cancelled = { id: 'shipment-3', source_type: 'trading', related_order_id: 'order-2', status: 'cancelled', line_items: '[]' };

assert.equal(normalizeShipmentStatus('pending_warehouse'), 'ready');
assert.equal(normalizeShipmentStatus('returned'), 'cancelled');
assert.equal(shipmentStatusLabel('sent'), 'ارسال‌شده');
assert.equal(shipmentSourceLabel(structured), 'سفارش تولیدی');
assert.equal(shipmentSourceLabel(manual), 'ثبت دستی متنی');
assert.equal(shipmentLines(structured).length, 2);
assert.equal(shipmentLines({ line_items: JSON.stringify(structured.line_items) }).length, 2);
assert.match(shipmentLineText(structured), /ترانس نمونه.*۲۵.*عدد/u);
assert.match(shipmentLineText(structured), /برد کنترل.*۱۰.*عدد/u);
assert.match(shipmentSearchText(structured), /ord-1001/u);
assert.match(shipmentSearchText(structured), /tr-01/u);
assert.deepEqual(shipmentStats([structured, manual, cancelled]), { total: 3, sent: 1, ready: 1, cancelled: 1, manual: 1 });

const migration = await readFile(new URL('../supabase/migrations/126_order_driven_partial_shipments.sql', import.meta.url), 'utf8');
const ordersUi = await readFile(new URL('../src/modules/orders/OrdersModule.jsx', import.meta.url), 'utf8');
const warehouseUi = await readFile(new URL('../src/modules/warehouse/WarehouseModule.jsx', import.meta.url), 'utf8');
const financeApi = await readFile(new URL('../src/lib/financeApi.js', import.meta.url), 'utf8');
const rndUi = await readFile(new URL('../src/modules/rnd/RnDModule.jsx', import.meta.url), 'utf8');
const rndApi = await readFile(new URL('../src/lib/rndApi.js', import.meta.url), 'utf8');
const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

for (const trigger of [
  'trg_warehouse_shipment_sync',
  'trg_warehouse_order_final_shipment',
  'trg_warehouse_production_final_shipment',
  'trg_warehouse_rnd_final_shipment',
  'trg_finance_issue_inventory_on_approval',
  'trg_finance_inventory_issue_after_approval',
]) {
  assert.match(migration, new RegExp(`drop trigger if exists ${trigger}`, 'u'), `legacy trigger ${trigger} must be disabled`);
}
for (const functionName of [
  'fn_dispatch_order_shipment',
  'fn_reverse_order_shipment',
  'fn_sync_order_inventory_reservations',
  'fn_sync_order_reservation_for_finance_document',
]) {
  assert.match(migration, new RegExp(`create or replace function public\\.${functionName}`, 'u'), `${functionName} must exist`);
}
assert.match(migration, /insert into public\.warehouse_transactions/u);
assert.match(migration, /insert into public\.warehouse_document_lines/u);
assert.match(migration, /insert into public\.warehouse_shipment_lines/u);
assert.match(migration, /status = 'consumed'/u);
assert.doesNotMatch(migration, /delete\s+from\s+public\.warehouse_shipments/iu, 'migration must never physically delete shipment history');

// An archived row can still own warehouse_document_id because the historical
// unique index is not conditional. Migration 126 must reuse/unarchive that row
// instead of attaching the document to an inferred active row (SQLSTATE 23505).
const canonicalStart = migration.indexOf('select s.id into v_shipment_id');
const inferredStart = migration.indexOf('if v_shipment_id is null then', canonicalStart);
const canonicalLookup = migration.slice(canonicalStart, inferredStart);
assert.match(canonicalLookup, /s\.warehouse_document_id = r\.warehouse_document_id/u);
assert.doesNotMatch(canonicalLookup, /where s\.archived_at is null/u);
assert.match(canonicalLookup, /\(s\.archived_at is null\) desc/u);
assert.match(migration, /archived_at = null,\s*archived_by = null/u);

const overviewStart = migration.indexOf('create view public.v_warehouse_shipment_overview');
const progressStart = migration.indexOf('create view public.v_order_shipment_item_progress');
const overviewSql = migration.slice(overviewStart, progressStart);
assert.ok(overviewStart > 0 && progressStart > overviewStart, 'shipment overview view must be present');
assert.doesNotMatch(overviewSql, /select\s+distinct\s+on/iu, 'overview must expose each real shipment, not one row per order');
assert.match(overviewSql, /line_items/u);

assert.doesNotMatch(ordersUi, /ارسال شده و خروج از انبار/u, 'the local shipment checkbox must be removed');
assert.doesNotMatch(ordersUi, /toggleOrderShipment/u);
assert.match(ordersUi, /ثبت قطعی و خروج از انبار/u);
assert.match(ordersUi, /remaining_quantity/u);
assert.match(warehouseUi, /ثبت دستی مستقل از موجودی/u);
assert.match(warehouseUi, /اقلام دقیق ارسال‌شده/u);
assert.doesNotMatch(financeApi, /fn_finance_issue_inventory_for_document/u, 'frontend invoice approval must never call stock issue');
assert.match(financeApi, /fn_sync_order_reservation_for_finance_document/u);
assert.equal(packageJson.version, '189.3');

// سند ورود همیشه شماره دارد — تریگر روی INSERT و UPDATE + ترمیم سندهای بی‌شماره
const migration156 = await readFile(new URL('../supabase/migrations/156_warehouse_receipt_number_always.sql', import.meta.url), 'utf8');
assert.match(migration156, /before insert or update on public\.warehouse_documents/, 'numbering trigger must cover the UPDATE path too');
assert.match(migration156, /WH-IN-/, 'auto receipts get a WH-IN document number');
assert.match(migration156, /شماره سند انبار/, 'receipt description carries the warehouse doc number');
assert.match(migration156, /where type::text = 'in'\s*\n\s*and status::text = 'final'\s*\n\s*and \(doc_number is null/, 'backfill repairs existing numberless final receipts');

const migration157 = await readFile(new URL('../supabase/migrations/157_rnd_warehouse.sql', import.meta.url), 'utf8');
assert.match(migration157, /create or replace view public\.v_rnd_warehouse_overview/, 'R&D warehouse overview view exists');
assert.match(migration157, /rnd_item_code_seq/, 'auto RD- item code sequence exists');
assert.match(migration157, /function public\.fn_rnd_save_warehouse_item/, 'R&D save/receipt RPC exists');
assert.match(migration157, /'rnd_store'/, 'R&D receipts are tagged rnd_store in warehouse_documents');
assert.match(migration157, /warehouse_items_rnd_write/, 'RLS lets the rnd role write tagged items only');
assert.match(migration157, /v_item_category = 'R&D' or v_item_code like 'RD-%'/, 'currency-price guard admits rnd role only for R&D-tagged items');
assert.match(rndUi, /'store','انبار R&D'/, 'R&D module exposes the warehouse tab');
assert.match(rndUi, /RndStoreItemModal/, 'R&D warehouse item modal exists');
assert.match(rndApi, /fn_rnd_save_warehouse_item/, 'frontend calls the R&D warehouse RPC');
assert.match(rndApi, /v_rnd_warehouse_overview/, 'frontend reads the R&D warehouse view');
const migration158 = await readFile(new URL('../supabase/migrations/158_transfer_ledger_and_copper_tin.sql', import.meta.url), 'utf8');
assert.match(migration158, /TR-DEST-/, 'migration 158 restores destination receipt rows for internal transfers');
assert.match(migration158, /p\.transfer_to_bank_account_id = ba\.id/, 'account turnover counts both transfer sides');
assert.match(migration158, /calculator-engine-1\.3\.0/, 'migration 158 set the copper/tin engine base');
const migration159 = await readFile(new URL('../supabase/migrations/159_opening_balance_rows_and_transfer_direction.sql', import.meta.url), 'utf8');
assert.match(migration159, /OB-BANK-/, 'migration 159 restores bank opening-balance ledger rows');
assert.match(migration159, /OB-CASH-/, 'migration 159 restores cashbox opening-balance ledger rows');
assert.match(migration159, /موجودی اول دوره حساب/, 'opening balance rows carry the legacy Persian label');
assert.match(migration159, /TR-DEST-/, 'transfer destination receipt rows stay in the ledger');
assert.match(migration159, /fn_normalize_account_transfer_direction/, 'account transfers are normalized to direction=payment');
assert.match(migration159, /update public\.finance_payments set direction = 'payment'/, 'existing transfer receipt rows are backfilled');
const migration160 = await readFile(new URL('../supabase/migrations/160_engine_1_4_0_per_winding_insulation.sql', import.meta.url), 'utf8');
assert.match(migration160, /calculator-engine-1\.4\.0/, 'migration 160 backfills the active formula to engine 1.4.0 (per-winding insulation)');
assert.match(migration160, /status = 'internal_active'/);
const migration161 = await readFile(new URL('../supabase/migrations/161_engine_1_4_1_unit_aware_tape_price.sql', import.meta.url), 'utf8');
assert.match(migration161, /calculator-engine-1\.4\.1/, 'migration 161 backfills the active formula to engine 1.4.1 (unit-aware tape pricing)');
const migration162 = await readFile(new URL('../supabase/migrations/162_service_role_read_grants.sql', import.meta.url), 'utf8');
assert.match(migration162, /grant select on all tables in schema public to service_role/, 'migration 162 fixes the 42501 service_role permission on backend chains');
assert.match(migration162, /alter default privileges in schema public/, 'future objects inherit the service_role read grant');
const warehouseHook = await readFile(new URL('../src/hooks/useWarehouseData.js', import.meta.url), 'utf8');
assert.match(warehouseHook, /reserved_qty, available_for_sale_qty/, 'stock fetch carries reserved and available quantities');
const warehouseModule = await readFile(new URL('../src/modules/warehouse/WarehouseModule.jsx', import.meta.url), 'utf8');
assert.match(warehouseModule, /\{th\('reserved_qty','رزرو شده'\)\}\{th\('current_qty','موجودی'\)\}\{th\('rial_price','قیمت ریالی'\)/, 'stock table exposes reserved and online rial price columns');
assert.match(warehouseModule, /current_sale_rial/, 'live rial price comes from the currency pricing merge');

console.log('warehouse shipment model + migration/UI contracts: OK');
