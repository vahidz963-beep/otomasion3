import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import WebSocket from 'ws';

// Server-only transport: Node 20 has no global WebSocket. Browser clients remain unchanged.
export function createClient(url, key, options = {}) {
  return createSupabaseClient(url, key, {
    ...options,
    realtime: { ...options.realtime, transport: options.realtime?.transport || WebSocket },
  });
}
