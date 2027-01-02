import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, isErrorResponse, requireApiUser } from "@/lib/api";
import { normalizeDaysOfMonth } from "@/lib/recurrence";
import { createRecurringRule } from "@/lib/recurring";
import { getRecurringRules } from "@/lib/repo";
import { db } from "@/lib/supabase";

const CreateSchema = z.object({
  name: z.string().min(1).max(100),
  type: z.enum(["expense", "income"]),
  amount: z.number().positive(),
  category_id: z.string().uuid().nullable().optional(),
  account_id: z.string().uuid(),
  frequency: z.enum(["weekly", "biweekly", "monthly", "yearly"]),
  day_of_month: z.number().int().min(1).max(28).nullable().optional(),
  days_of_month: z.array(z.number().int().min(1).max(28)).max(10).optional(),
  next_due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  confirm_before_posting: z.boolean().optional(),
});

const UpdateSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(100).optional(),
  type: z.enum(["expense", "income"]).optional(),
  amount: z.number().positive().optional(),
  account_id: z.string().uuid().optional(),
  category_id: z.string().uuid().nullable().optional(),
  frequency: z.enum(["weekly", "biweekly", "monthly", "yearly"]).optional(),
  day_of_month: z.number().int().min(1).max(28).nullable().optional(),
  days_of_month: z.array(z.number().int().min(1).max(28)).max(10).optional(),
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
    const rule = await createRecurringRule(auth, {
      name: data.name,
      type: data.type,
      amount: data.amount,
      accountId: data.account_id,
      categoryId: data.category_id ?? null,
      frequency: data.frequency,
      dayOfMonth: data.day_of_month ?? null,
      daysOfMonth: data.days_of_month ?? null,
      nextDue: data.next_due,
      confirmBeforePosting: data.confirm_before_posting ?? true,
    });
    return NextResponse.json({ ok: true, recurring: rule });
  } catch (err) {
    return apiError(err);
  }
}

export async function PATCH(request: Request) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    const { id, ...rawPatch } = UpdateSchema.parse(await request.json());
    const patch = { ...rawPatch };
    if (patch.days_of_month !== undefined) {
      const days = normalizeDaysOfMonth(patch.days_of_month);
      patch.days_of_month = days;
      patch.day_of_month = days[0] ?? null;
    }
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
