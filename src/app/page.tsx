import { AppShell } from "@/components/AppShell";
import { todayInBogota } from "@/lib/format";
import { getLoansOverview } from "@/lib/loans/repo";
import { getOnboardingState } from "@/lib/onboarding";
import { requirePageUser } from "@/lib/page-auth";
import { getAccounts, getCategories, getMonthlySnapshot, getTransactions } from "@/lib/repo";
import { DashboardClient } from "./dashboard-client";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const user = await requirePageUser();
  const [accounts, categories, transactions, onboarding, loans] = await Promise.all([
    getAccounts(user.id),
    getCategories(user.id),
    getTransactions(user.id),
    getOnboardingState(user.id),
    getLoansOverview(user.id),
  ]);
  const month = todayInBogota().slice(0, 7);
  const snapshot = await getMonthlySnapshot(user.id, month, categories, transactions);

  return (
    <AppShell userName={user.first_name}>
      <DashboardClient
        userName={user.first_name}
        accounts={accounts}
        categories={categories}
        transactions={transactions.slice(0, 8)}
        snapshot={snapshot}
        globalBudget={user.settings.global_budget}
        onboarding={onboarding}
        loans={loans}
      />
    </AppShell>
  );
}
