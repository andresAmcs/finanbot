-- Cuentas web con correo y contraseña + vinculación posterior con Telegram.
-- Ejecutar en Supabase > SQL Editor después de 001_init.sql y 002_login_codes.sql.

create extension if not exists pgcrypto;

-- IDs de usuarios creados desde la web (no colisionan con IDs de Telegram).
create sequence if not exists public.web_user_id_seq start with 900000000000;

create or replace function public.next_web_user_id()
returns bigint
language sql
as $$
  select nextval('public.web_user_id_seq');
$$;

create table if not exists public.web_accounts (
  user_id          bigint primary key references public.users(id) on delete cascade,
  email            text not null unique,
  password_hash    text not null,
  telegram_user_id bigint unique references public.users(id) on delete set null,
  telegram_username text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- Los códigos de login_codes también sirven para vincular Telegram desde la web.
alter table public.login_codes
  add column if not exists purpose text not null default 'login' check (purpose in ('login', 'link')),
  add column if not exists target_user_id bigint;

create index if not exists login_codes_purpose_idx on public.login_codes (purpose);
create index if not exists web_accounts_telegram_idx on public.web_accounts (telegram_user_id);

alter table public.web_accounts enable row level security;

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all functions in schema public to service_role;
