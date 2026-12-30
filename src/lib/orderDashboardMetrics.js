// Mirrors the dashboard's completed-stage definition for an already-fetched set.
// The caller must separately disclose the data range and handle terminal-stage metadata.
export function isOrderComplete(order) {
  if (!order) return false;
  return Boolean(order.operations_completed || order.is_terminal || order.current_stage === 'closed'
    || ['closed', 'completed'].includes(order.delivery_status));
}
// Visual/export progress only: the workflow stage itself is never rewritten.
export function orderDisplayProgress(order) {
  if (isOrderComplete(order)) return 100;
  const value = Number(order?.progress_percent ?? 0);
  return Number.isFinite(value) ? value : 0;
}
export function isOpenOrder(order) {
  return Boolean(order) && !['closed', 'cancelled', 'completed'].includes(order.delivery_status)
    && !order.is_cancelled && !isOrderComplete(order);
}
export function orderMetrics(rows) {
  const open = rows.filter(isOpenOrder);
  const validDays = (o) => o.days_to_delivery != null && o.days_to_delivery !== '' && Number.isFinite(Number(o.days_to_delivery));
  return {
    active: open.length,
    late: open.filter((o) => validDays(o) && Number(o.days_to_delivery) < 0).length,
    dueSoon: open.filter((o) => validDays(o) && Number(o.days_to_delivery) >= 0 && Number(o.days_to_delivery) <= 3).length,
    finance: open.filter((o) => ['none', 'proforma'].includes(o.financial_status)).length,
    stock: open.filter((o) => o.stock_status !== 'available').length,
    production: open.filter((o) => o.sales_path === 'production').length,
    rnd: open.filter((o) => o.sales_path === 'rnd').length,
    paid: open.filter((o) => o.financial_status === 'paid').length,
  };
}
