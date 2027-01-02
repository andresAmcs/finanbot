import { NextResponse } from "next/server";
import { apiError, isErrorResponse, requireApiUser } from "@/lib/api";
import { todayInBogota } from "@/lib/format";
import {
  getAccounts,
  getCategories,
  getMonthlySnapshot,
  getRecurringRules,
  getTransactions,
  getUser,
} from "@/lib/repo";

export async function GET(request: Request) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    const month = new URL(request.url).searchParams.get("month") || todayInBogota();
    const [user, accounts, categories, transactions, recurring] = await Promise.all([
      getUser(auth),
      getAccounts(auth),
      getCategories(auth),
      getTransactions(auth),
      getRecurringRules(auth, true),
    ]);
    const snapshot = await getMonthlySnapshot(auth, month, categories, transactions);
    return NextResponse.json({
      ok: true,
      user,
      accounts,
      categories,
      transactions,
      recurring,
      snapshot,
    });
  } catch (err) {
    return apiError(err);
  }
}
