-- Limpiar todos los datos financieros con backup temporal de 24 horas y restauración.
-- Ejecutar en Supabase > SQL Editor después de 005_import_batches.sql.

create extension if not exists pgcrypto;

create table if not exists public.finance_backups (
  id          uuid primary key default gen_random_uuid(),
  user_id     bigint not null references public.users(id) on delete cascade,
  payload     jsonb not null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  restored_at timestamptz
);

create index if not exists idx_finance_backups_user_created
  on public.finance_backups (user_id, created_at desc);
create index if not exists idx_finance_backups_expires
  on public.finance_backups (expires_at);

alter table public.finance_backups enable row level security;

-- 1) Limpia todo el dinero del usuario:
--    - guarda un backup de cuentas, categorías, movimientos, recurrentes y ajustes financieros
--    - borra movimientos, recurrentes, cuentas, categorías e importaciones pendientes
--    - recrea cuentas y categorías por defecto con saldos y presupuestos en 0
--    - deja global_budget en 0
--    El backup vence a las 24 horas.
create or replace function public.clear_finance_data(
  p_user_id bigint,
  p_defaults jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_settings  jsonb;
  v_backup_id uuid;
  v_expires   timestamptz := now() + interval '24 hours';
  v_acc       jsonb;
  v_cat       jsonb;
begin
  select coalesce(settings, '{}'::jsonb) into v_settings
  from public.users
  where id = p_user_id
  for update;

  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  -- Solo un backup vigente por usuario: el más reciente reemplaza a los anteriores.
  delete from public.finance_backups where user_id = p_user_id;

  insert into public.finance_backups (user_id, payload, expires_at)
  values (
    p_user_id,
    jsonb_build_object(
      'accounts', coalesce((select jsonb_agg(to_jsonb(a)) from public.accounts a where a.user_id = p_user_id), '[]'::jsonb),
      'categories', coalesce((select jsonb_agg(to_jsonb(c)) from public.categories c where c.user_id = p_user_id), '[]'::jsonb),
      'transactions', coalesce((select jsonb_agg(to_jsonb(t)) from public.transactions t where t.user_id = p_user_id), '[]'::jsonb),
      'recurring_rules', coalesce((select jsonb_agg(to_jsonb(r)) from public.recurring_rules r where r.user_id = p_user_id), '[]'::jsonb),
      'finance_settings', jsonb_build_object(
        'global_budget', coalesce(v_settings->'global_budget', '0'::jsonb),
        'budget_alert_pct', coalesce(v_settings->'budget_alert_pct', '80'::jsonb)
      )
    ),
    v_expires
  )
  returning id into v_backup_id;

  delete from public.import_batches where user_id = p_user_id;
  delete from public.transactions where user_id = p_user_id;
  delete from public.recurring_rules where user_id = p_user_id;
  delete from public.accounts where user_id = p_user_id;
  delete from public.categories where user_id = p_user_id;

  for v_acc in select value from jsonb_array_elements(coalesce(p_defaults->'accounts', '[]'::jsonb)) loop
    insert into public.accounts (user_id, name, type, balance, color, icon, sort_order, active)
    values (
      p_user_id,
      v_acc->>'name',
      v_acc->>'type',
      0,
      coalesce(v_acc->>'color', '#6366f1'),
      coalesce(v_acc->>'icon', 'wallet'),
      coalesce((v_acc->>'sort_order')::int, 0),
      true
    );
  end loop;

  for v_cat in select value from jsonb_array_elements(coalesce(p_defaults->'categories', '[]'::jsonb)) loop
    insert into public.categories (user_id, name, kind, icon, color, budget_monthly, keywords, is_system, sort_order)
    values (
      p_user_id,
      v_cat->>'name',
      v_cat->>'kind',
      coalesce(v_cat->>'icon', 'tag'),
      coalesce(v_cat->>'color', '#64748b'),
      0,
      coalesce((select array_agg(value) from jsonb_array_elements_text(v_cat->'keywords')), '{}'::text[]),
      false,
      coalesce((v_cat->>'sort_order')::int, 0)
    );
  end loop;

  update public.users
    set settings = v_settings || jsonb_build_object('global_budget', 0),
        updated_at = now()
    where id = p_user_id;

  return jsonb_build_object('status', 'ok', 'backup_id', v_backup_id, 'expires_at', v_expires);
end;
$$;

-- 2) Restaura el backup si aún no vence (24 horas) y reemplaza los datos actuales.
--    Devuelve: ok | not_found | expired | already_restored.
create or replace function public.restore_finance_backup(
  p_backup_id uuid,
  p_user_id bigint
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_backup public.finance_backups%rowtype;
  v_acc    jsonb;
  v_cat    jsonb;
  v_rule   jsonb;
  v_tx     jsonb;
begin
  select * into v_backup
  from public.finance_backups
  where id = p_backup_id and user_id = p_user_id
  for update;

  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  if v_backup.expires_at <= now() then
    delete from public.finance_backups where id = v_backup.id;
    return jsonb_build_object('status', 'expired');
  end if;

  if v_backup.restored_at is not null then
    return jsonb_build_object('status', 'already_restored');
  end if;

  perform 1 from public.users where id = p_user_id for update;

  delete from public.import_batches where user_id = p_user_id;
  delete from public.transactions where user_id = p_user_id;
  delete from public.recurring_rules where user_id = p_user_id;
  delete from public.accounts where user_id = p_user_id;
  delete from public.categories where user_id = p_user_id;

  for v_acc in select value from jsonb_array_elements(coalesce(v_backup.payload->'accounts', '[]'::jsonb)) loop
    insert into public.accounts (
      id, user_id, name, type, balance, credit_limit, cutoff_day, due_day, color, icon, sort_order, active, created_at
    ) values (
      (v_acc->>'id')::uuid,
      p_user_id,
      v_acc->>'name',
      v_acc->>'type',
      coalesce((v_acc->>'balance')::numeric, 0),
      nullif(v_acc->>'credit_limit', '')::numeric,
      nullif(v_acc->>'cutoff_day', '')::int,
      nullif(v_acc->>'due_day', '')::int,
      coalesce(v_acc->>'color', '#6366f1'),
      coalesce(v_acc->>'icon', 'wallet'),
      coalesce((v_acc->>'sort_order')::int, 0),
      coalesce((v_acc->>'active')::boolean, true),
      coalesce((v_acc->>'created_at')::timestamptz, now())
    );
  end loop;

  for v_cat in select value from jsonb_array_elements(coalesce(v_backup.payload->'categories', '[]'::jsonb)) loop
    insert into public.categories (
      id, user_id, name, kind, icon, color, budget_monthly, keywords, is_system, sort_order, created_at
    ) values (
      (v_cat->>'id')::uuid,
      p_user_id,
      v_cat->>'name',
      v_cat->>'kind',
      coalesce(v_cat->>'icon', 'tag'),
      coalesce(v_cat->>'color', '#64748b'),
      coalesce((v_cat->>'budget_monthly')::numeric, 0),
      coalesce((select array_agg(value) from jsonb_array_elements_text(v_cat->'keywords')), '{}'::text[]),
      coalesce((v_cat->>'is_system')::boolean, false),
      coalesce((v_cat->>'sort_order')::int, 0),
      coalesce((v_cat->>'created_at')::timestamptz, now())
    );
  end loop;

  for v_rule in select value from jsonb_array_elements(coalesce(v_backup.payload->'recurring_rules', '[]'::jsonb)) loop
    insert into public.recurring_rules (
      id, user_id, name, type, amount, category_id, account_id, frequency, day_of_month, next_due,
      confirm_before_posting, pending_confirmation, active, last_posted_on, created_at
    ) values (
      (v_rule->>'id')::uuid,
      p_user_id,
      v_rule->>'name',
      v_rule->>'type',
      (v_rule->>'amount')::numeric,
      nullif(v_rule->>'category_id', '')::uuid,
      (v_rule->>'account_id')::uuid,
      v_rule->>'frequency',
      nullif(v_rule->>'day_of_month', '')::int,
      (v_rule->>'next_due')::date,
      coalesce((v_rule->>'confirm_before_posting')::boolean, true),
      coalesce((v_rule->>'pending_confirmation')::boolean, false),
      coalesce((v_rule->>'active')::boolean, true),
      nullif(v_rule->>'last_posted_on', '')::date,
      coalesce((v_rule->>'created_at')::timestamptz, now())
    );
  end loop;

  for v_tx in select value from jsonb_array_elements(coalesce(v_backup.payload->'transactions', '[]'::jsonb)) loop
    insert into public.transactions (
      id, user_id, account_id, to_account_id, category_id, type, amount, description, occurred_on,
      note, source, recurring_id, raw_message, created_at
    ) values (
      (v_tx->>'id')::uuid,
      p_user_id,
      (v_tx->>'account_id')::uuid,
      nullif(v_tx->>'to_account_id', '')::uuid,
      nullif(v_tx->>'category_id', '')::uuid,
      v_tx->>'type',
      (v_tx->>'amount')::numeric,
      v_tx->>'description',
      (v_tx->>'occurred_on')::date,
      v_tx->>'note',
      coalesce(v_tx->>'source', 'telegram'),
      nullif(v_tx->>'recurring_id', '')::uuid,
      v_tx->>'raw_message',
      coalesce((v_tx->>'created_at')::timestamptz, now())
    );
  end loop;

  update public.users
    set settings = settings || coalesce(v_backup.payload->'finance_settings', '{}'::jsonb),
        updated_at = now()
    where id = p_user_id;

  perform public.recompute_balances(p_user_id);

  update public.finance_backups
    set restored_at = now()
    where id = v_backup.id;

  return jsonb_build_object(
    'status', 'ok',
    'accounts', jsonb_array_length(coalesce(v_backup.payload->'accounts', '[]'::jsonb)),
    'transactions', jsonb_array_length(coalesce(v_backup.payload->'transactions', '[]'::jsonb)),
    'recurring_rules', jsonb_array_length(coalesce(v_backup.payload->'recurring_rules', '[]'::jsonb))
  );
end;
$$;

revoke all on function public.clear_finance_data(bigint, jsonb) from public, anon, authenticated;
revoke all on function public.restore_finance_backup(uuid, bigint) from public, anon, authenticated;
grant execute on function public.clear_finance_data(bigint, jsonb) to service_role;
grant execute on function public.restore_finance_backup(uuid, bigint) to service_role;

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all functions in schema public to service_role;
