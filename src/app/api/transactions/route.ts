import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, isErrorResponse, requireApiUser } from "@/lib/api";
import { createTransaction, deleteTransaction, getTransactions, updateTransaction } from "@/lib/repo";

const CreateSchema = z.object({
  type: z.enum(["expense", "income", "transfer"]),
  amount: z.number().positive(),
  description: z.string().min(1).max(200),
  occurred_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  account_id: z.string().uuid(),
  to_account_id: z.string().uuid().nullable().optional(),
  category_id: z.string().uuid().nullable().optional(),
  note: z.string().max(500).nullable().optional(),
});

const UpdateSchema = z.object({
  id: z.string().uuid(),
  type: z.enum(["expense", "income", "transfer"]).optional(),
  amount: z.number().positive().optional(),
  description: z.string().min(1).max(200).optional(),
  occurred_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  account_id: z.string().uuid().optional(),
  to_account_id: z.string().uuid().nullable().optional(),
  category_id: z.string().uuid().nullable().optional(),
});

export async function GET(request: Request) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    const { searchParams } = new URL(request.url);
    const txs = await getTransactions(auth, {
      from: searchParams.get("from") || undefined,
      to: searchParams.get("to") || undefined,
      limit: Number(searchParams.get("limit") || 1000),
    });
    return NextResponse.json({ ok: true, transactions: txs });
  } catch (err) {
    return apiError(err);
  }
}

export async function POST(request: Request) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    const input = CreateSchema.parse(await request.json());
    const tx = await createTransaction(auth, {
      type: input.type,
      amount: input.amount,
      description: input.description,
      occurredOn: input.occurred_on,
      accountId: input.account_id,
      categoryId: input.category_id ?? null,
      toAccountId: input.to_account_id ?? null,
      source: "web",
    });
    return NextResponse.json({ ok: true, transaction: tx });
  } catch (err) {
    return apiError(err);
  }
}

export async function PATCH(request: Request) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    const { id, ...patch } = UpdateSchema.parse(await request.json());
    const tx = await updateTransaction(auth, id, patch);
    return NextResponse.json({ ok: true, transaction: tx });
  } catch (err) {
    return apiError(err);
  }
}

export async function DELETE(request: Request) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    const id = new URL(request.url).searchParams.get("id");
    if (!id || !z.string().uuid().safeParse(id).success) {
      return NextResponse.json({ ok: false, error: "ID inválido" }, { status: 400 });
    }
    await deleteTransaction(auth, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiError(err);
  }
}
