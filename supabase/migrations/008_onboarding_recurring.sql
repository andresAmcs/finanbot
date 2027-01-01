-- Onboarding (puesta a punto), saldos iniciales en bloque y borradores de recurrentes.
-- Ejecutar en Supabase > SQL Editor después de 007_pending_movements.sql.

create extension if not exists pgcrypto;

-- 1. Estado del checklist de puesta a punto por usuario.
create table if not exists public.user_onboarding (
  user_id        bigint primary key references public.users(id) on delete cascade,
  balances_done  boolean not null default false,
  recurring_done boolean not null default false,
  movements_done boolean not null default false,
  dismissed      boolean not null default false,
  updated_at     timestamptz not null default now()
);

alter table public.user_onboarding enable row level security;

-- 2. Borradores de reglas recurrentes (para confirmar antes de crearlas desde lenguaje natural).
create table if not exists public.pending_recurring (
  id                     uuid primary key default gen_random_uuid(),
  user_id                bigint not null references public.users(id) on delete cascade,
  name                   text not null,
  type                   text not null check (type in ('expense', 'income')),
  amount                 numeric(14,2) not null check (amount > 0),
  account_id             uuid references public.accounts(id) on delete set null,
  category_id            uuid references public.categories(id) on delete set null,
  frequency              text not null check (frequency in ('weekly', 'biweekly', 'monthly', 'yearly')),
  day_of_month           int check (day_of_month between 1 and 28),
  next_due               date not null,
  confirm_before_posting boolean not null default true,
  status                 text not null default 'pending' check (status in ('pending', 'confirmed', 'cancelled')),
  created_at             timestamptz not null default now(),
  expires_at             timestamptz not null default now() + interval '30 minutes'
);

create index if not exists idx_pending_recurring_user_status
  on public.pending_recurring (user_id, status);
create index if not exists idx_pending_recurring_expires
  on public.pending_recurring (expires_at);

alter table public.pending_recurring enable row level security;

-- 3. Guarda saldos iniciales en bloque:
--    por cada cuenta inserta un ajuste "Saldo inicial" por la diferencia entre el saldo actual
--    y el deseado, recalcula balances y marca balances_done en el onboarding.
create or replace function public.save_initial_balances(
  p_user_id bigint,
  p_balances jsonb,
  p_today date
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item    jsonb;
  v_acc     public.accounts%rowtype;
  v_desired numeric;
  v_delta   numeric;
  v_cat     uuid;
  v_count   int := 0;
begin
  perform 1 from public.users where id = p_user_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  for v_item in select value from jsonb_array_elements(coalesce(p_balances, '[]'::jsonb)) loop
    select * into v_acc
    from public.accounts a
    where a.id = nullif(v_item->>'account_id', '')::uuid
      and a.user_id = p_user_id
    for update;
    if not found then
      continue;
    end if;

    v_desired := round(coalesce(nullif(v_item->>'balance', '')::numeric, 0), 2);
    v_delta := v_desired - coalesce(v_acc.balance, 0);
    if abs(v_delta) < 0.01 then
      continue;
    end if;

    if v_delta > 0 then
      select c.id into v_cat
      from public.categories c
      where c.user_id = p_user_id and c.kind = 'income'
      order by (c.name = 'Otros ingresos') desc, c.sort_order, c.created_at
      limit 1;
      insert into public.transactions (user_id, account_id, category_id, type, amount, description, occurred_on, source)
      values (p_user_id, v_acc.id, v_cat, 'income', v_delta, 'Saldo inicial', p_today, 'system');
    else
      select c.id into v_cat
      from public.categories c
      where c.user_id = p_user_id and c.kind = 'expense'
      order by (c.name = 'Otros gastos') desc, c.sort_order, c.created_at
      limit 1;
      insert into public.transactions (user_id, account_id, category_id, type, amount, description, occurred_on, source)
      values (p_user_id, v_acc.id, v_cat, 'expense', abs(v_delta), 'Saldo inicial', p_today, 'system');
    end if;
    v_count := v_count + 1;
  end loop;

  perform public.recompute_balances(p_user_id);

  insert into public.user_onboarding (user_id, balances_done, updated_at)
  values (p_user_id, true, now())
  on conflict (user_id) do update set balances_done = true, updated_at = now();

  return jsonb_build_object('status', 'ok', 'adjusted', v_count);
end;
$$;

revoke all on function public.save_initial_balances(bigint, jsonb, date) from public, anon, authenticated;
grant execute on function public.save_initial_balances(bigint, jsonb, date) to service_role;

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all functions in schema public to service_role;
