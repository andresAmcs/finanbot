import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, isErrorResponse, requireApiUser } from "@/lib/api";
import { getAccounts, getCategories } from "@/lib/repo";
import { db } from "@/lib/supabase";
import { todayInBogota } from "@/lib/format";

const CreateSchema = z.object({
  name: z.string().min(1).max(60),
  type: z.enum(["cash", "debit", "credit", "wallet", "savings"]),
  color: z.string().max(20).optional(),
  credit_limit: z.number().nonnegative().nullable().optional(),
  cutoff_day: z.number().int().min(1).max(28).nullable().optional(),
  due_day: z.number().int().min(1).max(28).nullable().optional(),
  initial_balance: z.number().optional(),
});

const UpdateSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(60).optional(),
  color: z.string().max(20).optional(),
  credit_limit: z.number().nonnegative().nullable().optional(),
  cutoff_day: z.number().int().min(1).max(28).nullable().optional(),
  due_day: z.number().int().min(1).max(28).nullable().optional(),
  active: z.boolean().optional(),
});

export async function GET() {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    return NextResponse.json({ ok: true, accounts: await getAccounts(auth) });
  } catch (err) {
    return apiError(err);
  }
}

export async function POST(request: Request) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    const { initial_balance = 0, ...data } = CreateSchema.parse(await request.json());
    const { data: account, error } = await db()
      .from("accounts")
      .insert({ ...data, user_id: auth, color: data.color || "#6366f1", sort_order: 10 })
      .select()
      .single();
    if (error) throw error;

    // El saldo se deriva de los movimientos; el saldo inicial se registra como ajuste.
    if (initial_balance !== 0) {
      const cats = await getCategories(auth);
      const other = cats.find((c) => c.kind === (initial_balance > 0 ? "income" : "expense"));
      const { error: txError } = await db().from("transactions").insert({
        user_id: auth,
        account_id: account.id,
        category_id: other?.id ?? null,
        type: initial_balance > 0 ? "income" : "expense",
        amount: Math.abs(initial_balance),
        description: "Saldo inicial",
        occurred_on: todayInBogota(),
        source: "system",
      });
      if (txError) throw txError;
      await db().rpc("recompute_balances", { p_user_id: auth });
    }
    return NextResponse.json({ ok: true, account });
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
      .from("accounts")
      .update(patch)
      .eq("id", id)
      .eq("user_id", auth)
      .select()
      .single();
    if (error) throw error;
    return NextResponse.json({ ok: true, account: data });
  } catch (err) {
    return apiError(err);
  }
}
