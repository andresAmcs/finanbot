import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, isErrorResponse, requireApiUser } from "@/lib/api";
import { getRecurringRules } from "@/lib/repo";
import { db } from "@/lib/supabase";
import { addDays, todayInBogota } from "@/lib/format";
import type { Frequency } from "@/lib/types";

const CreateSchema = z.object({
  name: z.string().min(1).max(100),
  type: z.enum(["expense", "income"]),
  amount: z.number().positive(),
  category_id: z.string().uuid().nullable().optional(),
  account_id: z.string().uuid(),
  frequency: z.enum(["weekly", "biweekly", "monthly", "yearly"]),
  day_of_month: z.number().int().min(1).max(28).nullable().optional(),
  next_due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  confirm_before_posting: z.boolean().optional(),
});

function defaultNextDue(frequency: Frequency): string {
  const today = todayInBogota();
  if (frequency === "weekly") return addDays(today, 7);
  if (frequency === "biweekly") return addDays(today, 14);
  return addDays(today, 30);
}

const UpdateSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(100).optional(),
  amount: z.number().positive().optional(),
  next_due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  confirm_before_posting: z.boolean().optional(),
  active: z.boolean().optional(),
});

export async function GET() {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    return NextResponse.json({ ok: true, recurring: await getRecurringRules(auth) });
  } catch (err) {
    return apiError(err);
  }
}

export async function POST(request: Request) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    const data = CreateSchema.parse(await request.json());
    const { data: rule, error } = await db()
      .from("recurring_rules")
      .insert({
        ...data,
        user_id: auth,
        category_id: data.category_id ?? null,
        next_due: data.next_due ?? defaultNextDue(data.frequency),
        confirm_before_posting: data.confirm_before_posting ?? true,
      })
      .select()
      .single();
    if (error) throw error;
    return NextResponse.json({ ok: true, recurring: rule });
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
      .from("recurring_rules")
      .update(patch)
      .eq("id", id)
      .eq("user_id", auth)
      .select()
      .single();
    if (error) throw error;
    return NextResponse.json({ ok: true, recurring: data });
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
  const { error } = await db().from("recurring_rules").delete().eq("id", id).eq("user_id", auth);
  if (error) return apiError(error);
  return NextResponse.json({ ok: true });
}
