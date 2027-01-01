-- Movimientos pendientes de aclaración (gasto vs ingreso) antes de registrarse.
-- Ejecutar en Supabase > SQL Editor después de 006_clear_finance_data.sql.

create extension if not exists pgcrypto;

create table if not exists public.pending_transactions (
  id           uuid primary key default gen_random_uuid(),
  user_id      bigint not null references public.users(id) on delete cascade,
  chat_id      bigint not null,
  amount       numeric(14,2) not null check (amount > 0),
  description  text not null,
  occurred_on  date not null,
  account_id   uuid references public.accounts(id) on delete set null,
  raw_message  text,
  status       text not null default 'pending' check (status in ('pending', 'confirmed', 'cancelled', 'expired')),
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null default now() + interval '30 minutes',
  resolved_at  timestamptz
);

create index if not exists idx_pending_transactions_user_status
  on public.pending_transactions (user_id, status);
create index if not exists idx_pending_transactions_expires
  on public.pending_transactions (expires_at);

alter table public.pending_transactions enable row level security;

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all functions in schema public to service_role;
