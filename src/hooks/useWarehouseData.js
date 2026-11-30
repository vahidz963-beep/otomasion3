import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabaseClient';

const initialState = {
  loading: true,
  error: null,
  stock: [],
  documents: [],
  draftDocument: null,
  draftDocuments: [],
  draftLines: [],
  draftLinesByDocument: {},
  snapshots: [],
  matched: [],
  unmatched: [],
  inactiveItems: [],
  referrals: [],
  shipments: [],
  categories: [],
};

function firstError(results) {
  return results.find((r) => r?.error)?.error || null;
}

export function useWarehouseData() {
  const [state, setState] = useState(initialState);

  const fetchData = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }));

    const [stockRes, pricingRes, docsRes, snapshotsRes, inactiveRes, referralsRes, shipmentsRes, categoriesRes] = await Promise.all([
      supabase
        .from('v_warehouse_current_stock')
        .select('item_id, item_code, item_name_fa, item_name_en, item_group, category, unit, location, reorder_point, min_stock_threshold, unit_price_estimate, price_currency, current_qty, reserved_qty, available_for_sale_qty, total_in, total_out, last_movement_at, last_synced_at, is_low_stock, stock_value_estimate')
        .order('item_code', { ascending: true }),
      supabase
        .from('v_warehouse_currency_prices')
        .select('item_id, price_currency, base_cost_price, base_sale_price, current_cost_rial, current_sale_rial, cost_usd, cost_cny, sale_usd, sale_cny, margin_pct, pricing_margin_pct, is_produced_item, bom_cost_rial, pricing_mode, pricing_updated_at, usd_rial, cny_rial, usd_toman, cny_toman, has_currency_price')
        .eq('is_active', true)
        .order('item_code', { ascending: true }),
      supabase
        .from('v_warehouse_documents_summary')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(3000),
      supabase
        .from('warehouse_snapshots')
        .select('id, file_name, imported_by, imported_at, row_count, notes')
        .order('imported_at', { ascending: false })
        .limit(20),
      supabase
        .from('warehouse_items')
        .select('id, item_code, item_name_fa, category, unit, location, updated_at, is_active')
        .eq('is_active', false)
        .order('updated_at', { ascending: false })
        .limit(3000),
      supabase
        .from('automation_referrals')
        .select('id, referral_number, source_module, target_module, target_role, referral_type, priority, status, title_fa, due_date, related_order_id, related_document_id, created_at')
        .or('source_module.eq.warehouse,target_module.eq.warehouse')
        .order('created_at', { ascending: false })
        .limit(100),
      supabase
        .from('v_warehouse_shipment_overview')
        .select('*')
        .order('shipment_date', { ascending: false })
        .limit(2000),
      supabase
        .from('warehouse_item_categories')
        .select('id, name_fa, name_en, code, sort_order, is_active, created_at, updated_at')
        .eq('is_active', true)
        .order('sort_order', { ascending: true })
        .order('name_fa', { ascending: true }),
    ]);

    const latestSnapshotId = (snapshotsRes.data || [])[0]?.id || null;
    let matchedRes = { data: [], error: null };
    let unmatchedRes = { data: [], error: null };
    if (latestSnapshotId) {
      [matchedRes, unmatchedRes] = await Promise.all([
        supabase
          .from('warehouse_snapshot_items')
          .select('id, snapshot_id, item_code, quantity, unit, matched')
          .eq('snapshot_id', latestSnapshotId)
          .eq('matched', true)
          .order('item_code', { ascending: true })
          .limit(3000),
        supabase
          .from('warehouse_snapshot_items')
          .select('id, snapshot_id, item_code, quantity, unit, matched')
          .eq('snapshot_id', latestSnapshotId)
          .eq('matched', false)
          .order('item_code', { ascending: true })
          .limit(3000),
      ]);
    }

    const draftDocuments = (docsRes.data || []).filter((d) => d.status === 'draft');
    let draftLines = [];
    let draftLinesError = null;
    if (draftDocuments.length) {
      const linesRes = await supabase
        .from('warehouse_document_lines')
        .select('id, document_id, item_id, quantity, reason, note, tx_id, removed_at, created_at, warehouse_items:item_id(item_code,item_name_fa,unit)')
        .in('document_id', draftDocuments.map((d) => d.id))
        .is('removed_at', null)
        .order('created_at', { ascending: true });
      draftLines = linesRes.data || [];
      draftLinesError = linesRes.error;
    }

    const draftLinesByDocument = draftLines.reduce((acc, line) => {
      if (!acc[line.document_id]) acc[line.document_id] = [];
      acc[line.document_id].push(line);
      return acc;
    }, {});

    const firstDraftWithLines = draftDocuments.find((d) => (draftLinesByDocument[d.id] || []).length > 0) || draftDocuments[0] || null;
    const pricingByItem = new Map((pricingRes.data || []).map((row) => [row.item_id, row]));
    const mergedStock = (stockRes.data || []).map((item) => ({ ...item, ...(pricingByItem.get(item.item_id) || {}) }));

    setState({
      loading: false,
      error: firstError([stockRes, pricingRes, docsRes, snapshotsRes, matchedRes, unmatchedRes, inactiveRes, referralsRes, shipmentsRes, categoriesRes, { error: draftLinesError }]),
      stock: mergedStock,
      documents: docsRes.data || [],
      draftDocument: firstDraftWithLines,
      draftDocuments,
      draftLines: firstDraftWithLines ? (draftLinesByDocument[firstDraftWithLines.id] || []) : [],
      draftLinesByDocument,
      snapshots: snapshotsRes.data || [],
      matched: matchedRes.data || [],
      unmatched: unmatchedRes.data || [],
      inactiveItems: inactiveRes.data || [],
      referrals: referralsRes.data || [],
      shipments: shipmentsRes.error ? [] : (shipmentsRes.data || []),
      categories: (() => { const counts = (stockRes.data || []).reduce((acc, item) => { const name = item.item_group || item.category; if (name) acc[name] = (acc[name] || 0) + 1; return acc; }, {}); return (categoriesRes.data || []).map((c) => ({ ...c, item_count: counts[c.name_fa] || 0 })).sort((a,b) => a.name_fa.localeCompare(b.name_fa, 'fa')); })(),
    });
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  useEffect(() => {
    let timer;
    const scheduleRefetch = () => {
      clearTimeout(timer);
      timer = setTimeout(fetchData, 500);
    };
    const channel = supabase
      .channel('warehouse-live-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'warehouse_items' }, scheduleRefetch)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'warehouse_exchange_rates' }, scheduleRefetch)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'warehouse_transactions' }, scheduleRefetch)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'warehouse_documents' }, scheduleRefetch)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'warehouse_document_lines' }, scheduleRefetch)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'production_output' }, scheduleRefetch)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'finance_documents' }, scheduleRefetch)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'warehouse_shipments' }, scheduleRefetch)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'warehouse_shipment_lines' }, scheduleRefetch)
      .subscribe();
    return () => { clearTimeout(timer); supabase.removeChannel(channel); };
  }, [fetchData]);

  return useMemo(() => ({ ...state, refetch: fetchData }), [state, fetchData]);
}

export function useWarehouseKardex(itemId) {
  const [state, setState] = useState({ loading: false, error: null, rows: [] });

  const fetchKardex = useCallback(async () => {
    setState({ loading: true, error: null, rows: [] });
    let query = supabase.from('v_warehouse_kardex').select('item_id, item_code, item_name_fa, tx_id, transaction_type, direction, quantity, document_id, doc_number, document_status, reference_type, reference_id, created_by, note, created_at, running_balance').order('created_at', { ascending: true }).limit(20000);
    if (itemId) query = query.eq('item_id', itemId);
    const { data, error } = await query;
    setState({ loading: false, error, rows: data || [] });
  }, [itemId]);

  useEffect(() => { fetchKardex(); }, [fetchKardex]);

  return useMemo(() => ({ ...state, refetch: fetchKardex }), [state, fetchKardex]);
}

export function useWarehouseDocumentLines(documentId) {
  const [state, setState] = useState({ loading: false, error: null, rows: [] });

  const fetchLines = useCallback(async () => {
    if (!documentId) {
      setState({ loading: false, error: null, rows: [] });
      return;
    }
    setState({ loading: true, error: null, rows: [] });
    const { data, error } = await supabase
      .from('warehouse_document_lines')
      .select('id, document_id, item_id, quantity, reason, note, tx_id, removed_at, created_at, warehouse_items:item_id(item_code,item_name_fa,unit)')
      .eq('document_id', documentId)
      .order('created_at', { ascending: true });
    setState({ loading: false, error, rows: data || [] });
  }, [documentId]);

  useEffect(() => { fetchLines(); }, [fetchLines]);

  useEffect(() => {
    if (!documentId) return undefined;
    let timer;
    const scheduleRefetch = () => {
      clearTimeout(timer);
      timer = setTimeout(fetchLines, 400);
    };
    const channel = supabase
      .channel(`warehouse-doc-lines-${documentId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'warehouse_document_lines', filter: `document_id=eq.${documentId}` }, scheduleRefetch)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'warehouse_documents', filter: `id=eq.${documentId}` }, scheduleRefetch)
      .subscribe();
    return () => { clearTimeout(timer); supabase.removeChannel(channel); };
  }, [documentId, fetchLines]);

  return useMemo(() => ({ ...state, refetch: fetchLines }), [state, fetchLines]);
}
