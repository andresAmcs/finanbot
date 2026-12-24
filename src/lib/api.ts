import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { getAuthenticatedUserId } from "./auth";
import { getUser } from "./repo";

export async function requireApiUser(): Promise<number | NextResponse> {
  const userId = await getAuthenticatedUserId();
  if (userId === null) return NextResponse.json({ ok: false, error: "No autenticado" }, { status: 401 });
  // Una cookie válida de un usuario ya borrado no debe dar acceso a la API.
  const user = await getUser(userId);
  if (!user) return NextResponse.json({ ok: false, error: "Sesión no válida" }, { status: 401 });
  return userId;
}

export function isErrorResponse(value: number | NextResponse): value is NextResponse {
  return value instanceof NextResponse;
}

export function apiError(err: unknown): NextResponse {
  if (err instanceof ZodError) {
    return NextResponse.json({ ok: false, error: "Datos inválidos", details: err.flatten() }, { status: 400 });
  }
  const message = err instanceof Error ? err.message : "Error interno";
  console.error("[api]", err);
  return NextResponse.json({ ok: false, error: message }, { status: 400 });
}
