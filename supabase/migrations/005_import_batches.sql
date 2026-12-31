-- Lotes de importación pendientes de confirmación + confirmación atómica.
-- Ejecutar en Supabase > SQL Editor después de 004_link_atomic.sql.

create extension if not exists pgcrypto;

create table if not exists public.import_batches (
  id          uuid primary key default gen_random_uuid(),
  user_id     bigint not null references public.users(id) on delete cascade,
  source      text not null check (source in ('telegram_audio', 'telegram_photo', 'telegram_file', 'web_file', 'web_photo')),
  filename    text,
  status      text not null default 'pending' check (status in ('pending', 'confirmed', 'cancelled')),
  items       jsonb not null default '[]'::jsonb,
  summary     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  resolved_at timestamptz
);

create index if not exists idx_import_batches_user_status
  on public.import_batches (user_id, status, created_at desc);

alter table public.import_batches enable row level security;

-- Confirma un lote pendiente e inserta todos sus movimientos en una sola transacción.
-- Devuelve: ok | already_confirmed | cancelled | not_found.
create or replace function public.confirm_import_batch(
  p_batch_id uuid,
  p_user_id bigint
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_batch           public.import_batches%rowtype;
  v_item            jsonb;
  v_account_id      uuid;
  v_category_id     uuid;
  v_default_account uuid;
  v_type            text;
  v_amount          numeric(14,2);
  v_desc            text;
  v_date            date;
  v_source          text;
  v_count           int := 0;
begin
  select * into v_batch
  from public.import_batches
  where id = p_batch_id and user_id = p_user_id
  for update;

  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_batch.status = 'confirmed' then
    return jsonb_build_object('status', 'already_confirmed', 'inserted', jsonb_array_length(v_batch.items));
  end if;
  if v_batch.status <> 'pending' then
    return jsonb_build_object('status', 'cancelled');
  end if;

  select id into v_default_account
  from public.accounts
  where user_id = p_user_id and active = true
  order by sort_order, created_at
  limit 1;
  if v_default_account is null then
    select id into v_default_account
    from public.accounts
    where user_id = p_user_id
    order by created_at
    limit 1;
  end if;
  if v_default_account is null then
    raise exception 'El usuario no tiene cuentas para importar';
  end if;

  v_source := case when v_batch.source like 'telegram%' then 'telegram' else 'web' end;

  for v_item in select value from jsonb_array_elements(v_batch.items) loop
    v_type := coalesce(v_item->>'type', 'expense');
    if v_type not in ('expense', 'income') then
      continue;
    end if;

    v_amount := nullif(v_item->>'amount', '')::numeric;
    if v_amount is null or v_amount <= 0 then
      continue;
    end if;

    v_desc := left(coalesce(nullif(trim(v_item->>'description'), ''), 'Importado'), 200);

    begin
      v_date := coalesce(nullif(v_item->>'occurred_on', '')::date, current_date);
    exception when others then
      v_date := current_date;
    end;

    v_account_id := null;
    begin
      v_account_id := nullif(v_item->>'account_id', '')::uuid;
    exception when others then
      v_account_id := null;
    end;
    if v_account_id is null or not exists (
      select 1 from public.accounts where id = v_account_id and user_id = p_user_id
    ) then
      v_account_id := v_default_account;
    end if;

    v_category_id := null;
    begin
      v_category_id := nullif(v_item->>'category_id', '')::uuid;
    exception when others then
      v_category_id := null;
    end;
    if v_category_id is not null and not exists (
      select 1 from public.categories where id = v_category_id and user_id = p_user_id
    ) then
      v_category_id := null;
    end if;

    insert into public.transactions (
      user_id, account_id, category_id, type, amount, description, occurred_on, source, raw_message
    ) values (
      p_user_id, v_account_id, v_category_id, v_type, round(v_amount, 2), v_desc, v_date, v_source,
      'import:' || v_batch.id
    );
    v_count := v_count + 1;
  end loop;

  update public.import_batches
    set status = 'confirmed', resolved_at = now()
    where id = v_batch.id;

  perform public.recompute_balances(p_user_id);

  return jsonb_build_object('status', 'ok', 'inserted', v_count);
end;
$$;

-- Cancela un lote pendiente sin insertar movimientos.
create or replace function public.cancel_import_batch(
  p_batch_id uuid,
  p_user_id bigint
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.import_batches
    set status = 'cancelled', resolved_at = now()
    where id = p_batch_id and user_id = p_user_id and status = 'pending';

  if not found then
    return jsonb_build_object('status', 'not_pending');
  end if;
  return jsonb_build_object('status', 'cancelled');
end;
$$;

revoke all on function public.confirm_import_batch(uuid, bigint) from public, anon, authenticated;
revoke all on function public.cancel_import_batch(uuid, bigint) from public, anon, authenticated;
grant execute on function public.confirm_import_batch(uuid, bigint) to service_role;
grant execute on function public.cancel_import_batch(uuid, bigint) to service_role;

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all functions in schema public to service_role;
