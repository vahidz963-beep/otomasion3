/** Preview of the proforma made by fn_create_proforma_from_order.
 * The actual document remains authoritative; tax is initially zero there. */
export function orderInvoicePreview(items) {
  let subtotal = 0, discount = 0;
  for (const item of items) {
    const quantity = Number(item.quantity), price = Number(item.unit_price), amount = Number(item.discount_amount || 0);
    if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(price) || price < 0 || !Number.isFinite(amount) || amount < 0) return null;
    const base = quantity * price;
    if (!Number.isFinite(base)) return null;
    subtotal += base;
    discount += Math.min(amount, base);
  }
  const total = subtotal - discount;
  if (![subtotal,discount,total].every(Number.isFinite)) return null;
  return {subtotal, discount, total};
}
