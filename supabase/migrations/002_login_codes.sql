-- Códigos de acceso de un solo uso para la app web (generados con /login en el bot).
-- Ejecutar en Supabase > SQL Editor después de 001_init.sql.

create extension if not exists pgcrypto;

create table if not exists public.login_codes (
  id          uuid primary key default gen_random_uuid(),
  user_id     bigint not null references public.users(id) on delete cascade,
  chat_id     bigint not null,
  code_hash   text not null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  consumed_at timestamptz
);

create index if not exists login_codes_code_hash_idx on public.login_codes (code_hash);
create index if not exists login_codes_user_id_idx on public.login_codes (user_id);

-- RLS activado: solo el servidor (service_role) accede a esta tabla.
alter table public.login_codes enable row level security;

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all functions in schema public to service_role;
