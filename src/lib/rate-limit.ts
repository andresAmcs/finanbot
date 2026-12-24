import { db } from "./supabase";

const DEFAULT_WINDOW_SECONDS = 15 * 60;

/** Límite persistente de intentos en Postgres (funciona aunque haya varias instancias serverless). */
export async function consumeAuthAttempt(
  key: string,
  maxAttempts = 10,
  windowSeconds = DEFAULT_WINDOW_SECONDS,
): Promise<boolean> {
  try {
    const { data, error } = await db().rpc("consume_auth_attempt", {
      p_key: key,
      p_max_attempts: maxAttempts,
      p_window_seconds: windowSeconds,
    });
    if (error) {
      console.error("[rate-limit]", error);
      return true; // fail-open si aún no se ejecutó la migración 004
    }
    const allowed = (data as { allowed?: boolean } | null)?.allowed;
    return allowed === undefined ? true : Boolean(allowed);
  } catch (err) {
    console.error("[rate-limit]", err);
    return true;
  }
}

export async function clearAuthAttempts(key: string): Promise<void> {
  try {
    await db().rpc("clear_auth_attempts", { p_key: key });
  } catch (err) {
    console.error("[rate-limit] clear", err);
  }
}

export function clientKey(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}
