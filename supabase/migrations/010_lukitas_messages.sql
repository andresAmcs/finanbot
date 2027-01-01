-- Historial de conversaciones del asistente Lukitas en la web.
-- Ejecutar en Supabase > SQL Editor después de 009_loans.sql.

create table if not exists public.lukitas_messages (
  id         uuid primary key default gen_random_uuid(),
  user_id    bigint not null references public.users(id) on delete cascade,
  role       text not null check (role in ('user', 'assistant')),
  content    text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_lukitas_messages_user_created
  on public.lukitas_messages (user_id, created_at asc);

alter table public.lukitas_messages enable row level security;

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all functions in schema public to service_role;
