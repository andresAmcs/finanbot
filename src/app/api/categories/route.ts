import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, isErrorResponse, requireApiUser } from "@/lib/api";
import { getCategories } from "@/lib/repo";
import { db } from "@/lib/supabase";

const CreateSchema = z.object({
  name: z.string().min(1).max(60),
  kind: z.enum(["expense", "income"]),
  color: z.string().max(20).optional(),
  budget_monthly: z.number().nonnegative().optional(),
  keywords: z.array(z.string()).optional(),
});

const UpdateSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(60).optional(),
  color: z.string().max(20).optional(),
  budget_monthly: z.number().nonnegative().optional(),
  keywords: z.array(z.string()).optional(),
});

export async function GET() {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    return NextResponse.json({ ok: true, categories: await getCategories(auth) });
  } catch (err) {
    return apiError(err);
  }
}

export async function POST(request: Request) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    const data = CreateSchema.parse(await request.json());
    const { data: category, error } = await db()
      .from("categories")
      .insert({ ...data, user_id: auth, color: data.color || "#64748b", sort_order: 50 })
      .select()
      .single();
    if (error) throw error;
    return NextResponse.json({ ok: true, category });
  } catch (err) {
    return apiError(err);
  }
}

export async function PATCH(request: Request) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    const { id, ...patch } = UpdateSchema.parse(await request.json());
    const { data, error } = await db()
      .from("categories")
      .update(patch)
      .eq("id", id)
      .eq("user_id", auth)
      .select()
      .single();
    if (error) throw error;
    return NextResponse.json({ ok: true, category: data });
  } catch (err) {
    return apiError(err);
  }
}

export async function DELETE(request: Request) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  const id = new URL(request.url).searchParams.get("id");
  if (!id || !z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ ok: false, error: "ID inválido" }, { status: 400 });
  }
  const { error } = await db().from("categories").delete().eq("id", id).eq("user_id", auth).eq("is_system", false);
  if (error) return apiError(error);
  return NextResponse.json({ ok: true });
}
