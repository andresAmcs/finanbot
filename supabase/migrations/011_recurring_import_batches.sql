-- Importación de varios conceptos recurrentes con confirmación previa.
-- Ejecutar en Supabase > SQL Editor después de 010_lukitas_messages.sql.

create extension if not exists pgcrypto;

create table if not exists public.recurring_import_batches (
  id          uuid primary key default gen_random_uuid(),
  user_id     bigint not null references public.users(id) on delete cascade,
  source      text not null check (source in ('telegram_audio', 'telegram_photo', 'telegram_file', 'web_file', 'web_photo')),
  filename    text,
  status      text not null default 'pending' check (status in ('pending', 'confirmed', 'cancelled')),
  items       jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '30 minutes',
  resolved_at timestamptz
);

create index if not exists idx_recurring_import_batches_user_status
  on public.recurring_import_batches (user_id, status, created_at desc);
create index if not exists idx_recurring_import_batches_expires
  on public.recurring_import_batches (expires_at);

alter table public.recurring_import_batches enable row level security;

-- Crea las reglas recurrentes del lote de forma atómica.
create or replace function public.confirm_recurring_import_batch(
  p_batch_id uuid,
  p_user_id bigint
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_batch   public.recurring_import_batches%rowtype;
  v_item    jsonb;
  v_account uuid;
  v_cat     uuid;
  v_count   int := 0;
  v_next    date;
  v_day     int;
  v_freq    text;
  v_type    text;
  v_amount  numeric(14,2);
  v_name    text;
begin
  select * into v_batch
  from public.recurring_import_batches
  where id = p_batch_id and user_id = p_user_id
  for update;

  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_batch.status = 'confirmed' then
    return jsonb_build_object('status', 'already_confirmed', 'created', jsonb_array_length(v_batch.items));
  end if;
  if v_batch.status <> 'pending' then
    return jsonb_build_object('status', 'cancelled');
  end if;
  if v_batch.expires_at <= now() then
    return jsonb_build_object('status', 'expired');
  end if;

  for v_item in select value from jsonb_array_elements(v_batch.items) loop
    v_type := case when v_item->>'type' = 'income' then 'income' else 'expense' end;
    begin
      v_amount := nullif(v_item->>'amount', '')::numeric;
    exception when others then
      v_amount := null;
    end;
    if v_amount is null or v_amount <= 0 then
      continue;
    end if;

    v_name := left(coalesce(nullif(trim(v_item->>'name'), ''), 'Recurrente'), 100);
    begin
      v_day := least(28, greatest(1, coalesce(nullif(v_item->>'day_of_month', '')::int, 1)));
    exception when others then
      v_day := 1;
    end;

    v_freq := coalesce(nullif(v_item->>'frequency', ''), 'monthly');
    if v_freq not in ('weekly', 'biweekly', 'monthly', 'yearly') then
      v_freq := 'monthly';
    end if;

    begin
      v_next := coalesce(nullif(v_item->>'next_due', '')::date, current_date);
    exception when others then
      v_next := current_date;
    end;

    v_account := null;
    begin
      v_account := nullif(v_item->>'account_id', '')::uuid;
    exception when others then
      v_account := null;
    end;
    if v_account is null or not exists (
      select 1 from public.accounts a where a.id = v_account and a.user_id = p_user_id
    ) then
      select a.id into v_account
      from public.accounts a
      where a.user_id = p_user_id
      order by a.sort_order, a.created_at
      limit 1;
    end if;
    if v_account is null then
      raise exception 'El usuario no tiene cuentas para crear los recurrentes';
    end if;

    v_cat := null;
    begin
      v_cat := nullif(v_item->>'category_id', '')::uuid;
    exception when others then
      v_cat := null;
    end;
    if v_cat is not null and not exists (
      select 1 from public.categories c where c.id = v_cat and c.user_id = p_user_id
    ) then
      v_cat := null;
    end if;

    insert into public.recurring_rules (
      user_id, name, type, amount, category_id, account_id, frequency, day_of_month,
      next_due, confirm_before_posting, pending_confirmation, active
    ) values (
      p_user_id, v_name, v_type, round(v_amount, 2), v_cat, v_account, v_freq,
      case when v_freq = 'monthly' then v_day else null end,
      v_next, true, false, true
    );
    v_count := v_count + 1;
  end loop;

  update public.recurring_import_batches
    set status = 'confirmed', resolved_at = now()
    where id = v_batch.id;

  return jsonb_build_object('status', 'ok', 'created', v_count);
end;
$$;

create or replace function public.cancel_recurring_import_batch(
  p_batch_id uuid,
  p_user_id bigint
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.recurring_import_batches
    set status = 'cancelled', resolved_at = now()
    where id = p_batch_id and user_id = p_user_id and status = 'pending';

  if not found then
    return jsonb_build_object('status', 'not_pending');
  end if;
  return jsonb_build_object('status', 'cancelled');
end;
$$;

revoke all on function public.confirm_recurring_import_batch(uuid, bigint) from public, anon, authenticated;
revoke all on function public.cancel_recurring_import_batch(uuid, bigint) from public, anon, authenticated;
grant execute on function public.confirm_recurring_import_batch(uuid, bigint) to service_role;
grant execute on function public.cancel_recurring_import_batch(uuid, bigint) to service_role;

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all functions in schema public to service_role;
