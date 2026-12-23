import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "./env";

let cached: SupabaseClient | null = null;

/** Cliente con service_role: solo se usa en el servidor, nunca en el navegador. */
export function db(): SupabaseClient {
  if (cached) return cached;
  cached = createClient(env.supabaseUrl(), env.serviceRoleKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cached;
}
