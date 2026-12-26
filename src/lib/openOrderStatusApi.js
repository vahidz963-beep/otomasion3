import { supabase } from './supabaseClient';
// Unfiltered, authoritative count. The ID list only decorates up to 2000 recent
// order rows; the count itself is over every accessible order.
export async function fetchGlobalOpenOrderStatus() {
  const res = await supabase.rpc('fn_orders_open_status_188d');
  if (res.error) return {data:null,error:res.error};
  const x=res.data;
  if (!x || !Number.isSafeInteger(x.active_count) || x.active_count < 0 || !Array.isArray(x.operations_completed_ids))
    return {data:null,error:new Error('پاسخ شمارنده سراسری سفارش معتبر نیست.')};
  return {data:x,error:null};
}
