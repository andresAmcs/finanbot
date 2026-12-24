"use client";

import { useCallback, useEffect, useState } from "react";
import type {
  AccountRow,
  CategoryRow,
  RecurringRuleRow,
  TransactionRow,
  UserRow,
} from "./types";
import type { MonthlySnapshot } from "./repo";

export interface DashboardData {
  user: UserRow;
  accounts: AccountRow[];
  categories: CategoryRow[];
  transactions: TransactionRow[];
  recurring: RecurringRuleRow[];
  snapshot: MonthlySnapshot;
}

export function useData(month?: string) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const url = month ? `/api/summary?month=${encodeURIComponent(month)}` : "/api/summary";
      const res = await fetch(url, { cache: "no-store" });
      if (res.status === 401) {
        window.location.href = "/login";
        return;
      }
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || "Error cargando datos");
      setData(json as DashboardData);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error inesperado");
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { data, loading, error, refresh };
}

export async function apiFetch<T = unknown>(
  url: string,
  method: "GET" | "POST" | "PATCH" | "DELETE" = "POST",
  body?: unknown,
): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json();
  if (!json.ok || !res.ok) throw new Error(json.error || "Error en la operación");
  return json as T;
}
