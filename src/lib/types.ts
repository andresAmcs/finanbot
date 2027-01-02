export type AccountType = "cash" | "debit" | "credit" | "wallet" | "savings";
export type TransactionType = "expense" | "income" | "transfer";
export type Frequency = "weekly" | "biweekly" | "monthly" | "yearly";

export interface UserSettings {
  reminder_enabled: boolean;
  reminder_time: string; // HH:mm en America/Bogota
  summary_enabled: boolean;
  summary_frequency: "daily" | "weekly";
  summary_time: string; // HH:mm
  summary_weekday: number; // 0 = domingo ... 6 = sábado
  budget_alert_pct: number;
  global_budget: number;
  llm_enabled: boolean;
  notifications_enabled: boolean;
}

export interface UserRow {
  id: number; // bigint -> number en supabase-js
  chat_id: number;
  username: string | null;
  first_name: string;
  currency: string;
  timezone: string;
  settings: UserSettings;
  created_at: string;
  updated_at: string;
}

export interface AccountRow {
  id: string;
  user_id: number;
  name: string;
  type: AccountType;
  balance: number | string;
  credit_limit: number | string | null;
  cutoff_day: number | null;
  due_day: number | null;
  color: string;
  icon: string;
  sort_order: number;
  active: boolean;
  created_at: string;
}

export interface CategoryRow {
  id: string;
  user_id: number;
  name: string;
  kind: "expense" | "income";
  icon: string;
  color: string;
  budget_monthly: number | string;
  keywords: string[];
  is_system: boolean;
  sort_order: number;
  created_at: string;
}

export interface TransactionRow {
  id: string;
  user_id: number;
  account_id: string;
  to_account_id: string | null;
  category_id: string | null;
  type: TransactionType;
  amount: number | string;
  description: string;
  occurred_on: string; // YYYY-MM-DD
  note: string | null;
  source: "telegram" | "web" | "recurring" | "system";
  recurring_id: string | null;
  raw_message: string | null;
  created_at: string;
}

export interface RecurringRuleRow {
  id: string;
  user_id: number;
  name: string;
  type: "expense" | "income";
  amount: number | string;
  category_id: string | null;
  account_id: string;
  frequency: Frequency;
  day_of_month: number | null;
  days_of_month?: number[] | null;
  next_due: string;
  confirm_before_posting: boolean;
  pending_confirmation: boolean;
  active: boolean;
  last_posted_on: string | null;
  created_at: string;
}

export type LoanDirection = "debt" | "receivable";
export type LoanRateType = "EA" | "monthly";
export type LoanStatus = "active" | "paid" | "cancelled";
export type LoanInstallmentStatus = "pending" | "paid" | "skipped";

export interface LoanRow {
  id: string;
  user_id: number;
  name: string;
  direction: LoanDirection;
  principal: number | string;
  rate_type: LoanRateType;
  rate_pct: number | string;
  monthly_rate: number | string;
  term_months: number;
  payment_amount: number | string;
  current_balance: number | string;
  first_due: string;
  day_of_month: number;
  account_id: string | null;
  category_id: string | null;
  status: LoanStatus;
  created_at: string;
  updated_at: string;
}

export interface LoanInstallmentRow {
  id: string;
  loan_id: string;
  user_id: number;
  number: number;
  due_date: string;
  opening_balance: number | string;
  interest: number | string;
  principal: number | string;
  payment: number | string;
  ending_balance: number | string;
  status: LoanInstallmentStatus;
  transaction_id: string | null;
  paid_at: string | null;
}

export type ImportSource = "telegram_audio" | "telegram_photo" | "telegram_file" | "web_file" | "web_photo";

export interface ImportItem {
  type: "expense" | "income";
  amount: number;
  description: string;
  occurred_on: string; // YYYY-MM-DD
  category_id: string | null;
  category_name: string;
  account_id: string;
  account_name: string;
  confidence?: number;
  warning?: string | null;
}

export interface ImportSummary {
  count: number;
  incomeCount: number;
  incomeTotal: number;
  expenseCount: number;
  expenseTotal: number;
  warnings: number;
}

export interface ImportBatchRow {
  id: string;
  user_id: number;
  source: ImportSource;
  filename: string | null;
  status: "pending" | "confirmed" | "cancelled";
  items: ImportItem[];
  summary: ImportSummary | Record<string, unknown>;
  created_at: string;
  resolved_at: string | null;
}

export interface ParsedTransaction {
  type: TransactionType;
  amount: number;
  description: string;
  occurredOn: string; // YYYY-MM-DD
  categoryName?: string;
  accountName?: string;
  confidence: number; // 0..1
  engine: "rules" | "llm" | "hybrid";
  needsReview: boolean;
  /** true cuando no hay señal clara de gasto/ingreso y conviene preguntar antes de registrar. */
  typeUncertain?: boolean;
}
