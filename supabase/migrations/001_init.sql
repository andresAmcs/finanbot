-- Gestor de finanzas personales (COP) · esquema inicial
-- Ejecutar en Supabase > SQL Editor (una sola vez).

create extension if not exists pgcrypto;

-- 1. Usuarios vinculados a Telegram (id = Telegram user id)
create table if not exists public.users (
  id            bigint primary key,
  chat_id       bigint not null,
  username      text,
  first_name    text not null default 'Usuario',
  currency      text not null default 'COP',
  timezone      text not null default 'America/Bogota',
  settings      jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- settings esperado:
-- {
--   "reminder_enabled": true,
--   "reminder_time": "20:00",
--   "summary_enabled": true,
--   "summary_frequency": "weekly",   // "daily" | "weekly"
--   "summary_time": "21:00",
--   "summary_weekday": 0,            // 0=domingo .. 6=sábado
--   "budget_alert_pct": 80,
--   "global_budget": 0,              // 0 = sin límite global
--   "llm_enabled": false,
--   "notifications_enabled": true
-- }

-- 2. Cuentas
create table if not exists public.accounts (
  id            uuid primary key default gen_random_uuid(),
  user_id       bigint not null references public.users(id) on delete cascade,
  name          text not null,
  type          text not null check (type in ('cash', 'debit', 'credit', 'wallet', 'savings')),
  balance       numeric(14,2) not null default 0,
  credit_limit  numeric(14,2),
  cutoff_day    int check (cutoff_day between 1 and 28),
  due_day       int check (due_day between 1 and 28),
  color         text not null default '#6366f1',
  icon          text not null default 'wallet',
  sort_order    int not null default 0,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  unique (user_id, name)
);

-- 3. Categorías (con presupuesto mensual opcional)
create table if not exists public.categories (
  id              uuid primary key default gen_random_uuid(),
  user_id         bigint not null references public.users(id) on delete cascade,
  name            text not null,
  kind            text not null check (kind in ('expense', 'income')),
  icon            text not null default 'tag',
  color           text not null default '#64748b',
  budget_monthly  numeric(14,2) not null default 0,
  keywords        text[] not null default '{}'::text[],
  is_system       boolean not null default false,
  sort_order      int not null default 0,
  created_at      timestamptz not null default now(),
  unique (user_id, name, kind)
);

-- 4. Movimientos
create table if not exists public.transactions (
  id              uuid primary key default gen_random_uuid(),
  user_id         bigint not null references public.users(id) on delete cascade,
  account_id      uuid not null references public.accounts(id) on delete restrict,
  to_account_id   uuid references public.accounts(id) on delete restrict,
  category_id     uuid references public.categories(id) on delete set null,
  type            text not null check (type in ('expense', 'income', 'transfer')),
  amount          numeric(14,2) not null check (amount > 0),
  description     text not null,
  occurred_on     date not null,
  note            text,
  source          text not null default 'telegram' check (source in ('telegram', 'web', 'recurring', 'system')),
  recurring_id    uuid,
  raw_message     text,
  created_at      timestamptz not null default now()
);

create index if not exists idx_tx_user_date on public.transactions (user_id, occurred_on desc);
create index if not exists idx_tx_user_category on public.transactions (user_id, category_id);

-- 5. Reglas recurrentes
create table if not exists public.recurring_rules (
  id                     uuid primary key default gen_random_uuid(),
  user_id                bigint not null references public.users(id) on delete cascade,
  name                   text not null,
  type                   text not null check (type in ('expense', 'income')),
  amount                 numeric(14,2) not null check (amount > 0),
  category_id            uuid references public.categories(id) on delete set null,
  account_id             uuid not null references public.accounts(id) on delete restrict,
  frequency              text not null check (frequency in ('weekly', 'biweekly', 'monthly', 'yearly')),
  day_of_month           int check (day_of_month between 1 and 28),
  next_due               date not null,
  confirm_before_posting boolean not null default true,
  pending_confirmation   boolean not null default false,
  active                 boolean not null default true,
  last_posted_on         date,
  created_at             timestamptz not null default now()
);

create index if not exists idx_recurring_due on public.recurring_rules (next_due) where active;

-- 6. Registro de notificaciones enviadas (evita duplicados si el cron se re-ejecuta)
create table if not exists public.notifications_log (
  id         uuid primary key default gen_random_uuid(),
  user_id    bigint not null references public.users(id) on delete cascade,
  kind       text not null,
  dedupe_key text not null unique,
  payload    jsonb not null default '{}'::jsonb,
  sent_at    timestamptz not null default now()
);

-- 7. Función para actualizar saldos de forma consistente
create or replace function public.recompute_balances(p_user_id bigint)
returns void
language plpgsql
as $$
begin
  update public.accounts a
  set balance = coalesce((
    select sum(case
      when t.type = 'income' then t.amount
      when t.type = 'expense' then -t.amount
      when t.type = 'transfer' and t.to_account_id = a.id then t.amount
      when t.type = 'transfer' and t.account_id = a.id then -t.amount
      else 0
    end)
    from public.transactions t
    where t.user_id = p_user_id
      and (t.account_id = a.id or t.to_account_id = a.id)
  ), 0)
  where a.user_id = p_user_id;
end;
$$;

-- Seguridad: todo el acceso se hace con service_role desde la API; RLS bloquea anon/authenticated.
alter table public.users enable row level security;
alter table public.accounts enable row level security;
alter table public.categories enable row level security;
alter table public.transactions enable row level security;
alter table public.recurring_rules enable row level security;
alter table public.notifications_log enable row level security;

-- El servidor accede con service_role (RLS bloquea anon/authenticated).
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all functions in schema public to service_role;
