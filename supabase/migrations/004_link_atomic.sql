-- Vinculación atómica de Telegram + límite de intentos persistente.
-- Ejecutar en Supabase > SQL Editor después de 001_init.sql, 002_login_codes.sql y 003_web_accounts.sql.

-- 1. Contador persistente de intentos (funciona en serverless con varias instancias).
create table if not exists public.auth_attempts (
  key          text primary key,
  count        int not null default 0,
  window_start timestamptz not null default now()
);

alter table public.auth_attempts enable row level security;

-- Incrementa el contador dentro de la ventana y devuelve si aún está permitido.
create or replace function public.consume_auth_attempt(
  p_key text,
  p_max_attempts int,
  p_window_seconds int
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.auth_attempts%rowtype;
  v_now timestamptz := now();
begin
  insert into public.auth_attempts as aa (key, count, window_start)
  values (p_key, 1, v_now)
  on conflict (key) do update
    set count = case
          when aa.window_start < v_now - make_interval(secs => p_window_seconds) then 1
          else aa.count + 1
        end,
        window_start = case
          when aa.window_start < v_now - make_interval(secs => p_window_seconds) then v_now
          else aa.window_start
        end
  returning * into v_row;

  if random() < 0.01 then
    delete from public.auth_attempts where window_start < v_now - interval '1 day';
  end if;

  return jsonb_build_object('allowed', v_row.count <= p_max_attempts, 'count', v_row.count);
end;
$$;

create or replace function public.clear_auth_attempts(p_key text)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.auth_attempts where key = p_key;
$$;

-- 2. Vinculación completa en una sola transacción, con bloqueo de filas:
--    valida y consume el código, fusiona datos, recalcula saldos y guarda el enlace.
--    Devuelve: 'ok' | 'invalid_code' | 'same_account'; cualquier otro fallo lanza excepción
--    y hace rollback completo (el código NO queda consumido).
create or replace function public.link_telegram_account(
  p_code_hash text,
  p_tg_user_id bigint,
  p_chat_id bigint,
  p_telegram_username text default null
) returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code          public.login_codes%rowtype;
  v_web_acc       public.web_accounts%rowtype;
  v_owner         bigint;
  v_web_user_id   bigint;
  v_acc           record;
  v_cat           record;
  v_tx            record;
  v_rule          record;
  v_account_id    uuid;
  v_to_account_id uuid;
  v_category_id   uuid;
  v_tg_exists     boolean;
begin
  -- Bloquea el código de forma atómica: dos /vincular simultáneos no pueden usar el mismo.
  select * into v_code
  from public.login_codes
  where code_hash = p_code_hash
    and purpose = 'link'
    and consumed_at is null
    and expires_at > now()
  order by created_at desc
  limit 1
  for update;

  if not found or v_code.target_user_id is null then
    return 'invalid_code';
  end if;

  v_web_user_id := v_code.target_user_id;
  if v_web_user_id = p_tg_user_id then
    return 'same_account';
  end if;

  -- Bloqueo determinista de usuarios para evitar carreras entre vinculaciones concurrentes.
  perform 1 from public.users
  where id in (least(v_web_user_id, p_tg_user_id), greatest(v_web_user_id, p_tg_user_id))
  order by id
  for update;

  select * into v_web_acc from public.web_accounts where user_id = v_web_user_id for update;
  if not found then
    raise exception 'Cuenta web no encontrada';
  end if;

  -- Reintento idempotente de la misma vinculación.
  if v_web_acc.telegram_user_id = p_tg_user_id then
    update public.users set chat_id = p_chat_id, updated_at = now() where id = v_web_user_id;
    update public.login_codes set consumed_at = now() where id = v_code.id;
    return 'ok';
  end if;
  if v_web_acc.telegram_user_id is not null then
    raise exception 'Esta cuenta web ya tiene un Telegram vinculado';
  end if;

  select user_id into v_owner from public.web_accounts where telegram_user_id = p_tg_user_id for update;
  if found then
    raise exception 'Ese Telegram ya está vinculado a otra cuenta web';
  end if;

  -- Cuentas: si ya existe una con el mismo nombre en la web, se reutiliza; si no, se mueve.
  for v_acc in select * from public.accounts where user_id = p_tg_user_id loop
    if not exists (select 1 from public.accounts where user_id = v_web_user_id and name = v_acc.name) then
      update public.accounts set user_id = v_web_user_id where id = v_acc.id;
    end if;
  end loop;

  -- Categorías: se fusionan por (nombre, tipo).
  for v_cat in select * from public.categories where user_id = p_tg_user_id loop
    if not exists (
      select 1 from public.categories
      where user_id = v_web_user_id and name = v_cat.name and kind = v_cat.kind
    ) then
      update public.categories set user_id = v_web_user_id where id = v_cat.id;
    end if;
  end loop;

  -- Movimientos: se reasignan a las cuentas/categorías correspondientes de la web.
  for v_tx in select * from public.transactions where user_id = p_tg_user_id loop
    select w.id into v_account_id
      from public.accounts src
      join public.accounts w on w.user_id = v_web_user_id and w.name = src.name
      where src.id = v_tx.account_id
      limit 1;
    if not found then v_account_id := v_tx.account_id; end if;

    v_to_account_id := null;
    if v_tx.to_account_id is not null then
      select w.id into v_to_account_id
        from public.accounts src
        join public.accounts w on w.user_id = v_web_user_id and w.name = src.name
        where src.id = v_tx.to_account_id
        limit 1;
      if not found then v_to_account_id := v_tx.to_account_id; end if;
    end if;

    v_category_id := null;
    if v_tx.category_id is not null then
      select w.id into v_category_id
        from public.categories src
        join public.categories w on w.user_id = v_web_user_id and w.name = src.name and w.kind = src.kind
        where src.id = v_tx.category_id
        limit 1;
      if not found then v_category_id := v_tx.category_id; end if;
    end if;

    update public.transactions
      set user_id = v_web_user_id,
          account_id = v_account_id,
          to_account_id = v_to_account_id,
          category_id = v_category_id
      where id = v_tx.id;
  end loop;

  -- Reglas recurrentes.
  for v_rule in select * from public.recurring_rules where user_id = p_tg_user_id loop
    select w.id into v_account_id
      from public.accounts src
      join public.accounts w on w.user_id = v_web_user_id and w.name = src.name
      where src.id = v_rule.account_id
      limit 1;
    if not found then v_account_id := v_rule.account_id; end if;

    v_category_id := null;
    if v_rule.category_id is not null then
      select w.id into v_category_id
        from public.categories src
        join public.categories w on w.user_id = v_web_user_id and w.name = src.name and w.kind = src.kind
        where src.id = v_rule.category_id
        limit 1;
      if not found then v_category_id := v_rule.category_id; end if;
    end if;

    update public.recurring_rules
      set user_id = v_web_user_id,
          account_id = v_account_id,
          category_id = v_category_id
      where id = v_rule.id;
  end loop;

  update public.users set chat_id = p_chat_id, updated_at = now() where id = v_web_user_id;

  -- Recalcula saldos con los movimientos combinados.
  perform public.recompute_balances(v_web_user_id);

  -- Limpia restos del usuario temporal de Telegram.
  delete from public.notifications_log where user_id = p_tg_user_id;
  delete from public.login_codes where user_id = p_tg_user_id;
  delete from public.transactions where user_id = p_tg_user_id;
  delete from public.recurring_rules where user_id = p_tg_user_id;
  delete from public.accounts where user_id = p_tg_user_id;
  delete from public.categories where user_id = p_tg_user_id;

  -- web_accounts.telegram_user_id referencia users(id): conservamos una fila inactiva
  -- (chat_id negativo => runJobs la omite) para no romper la FK.
  select exists(select 1 from public.users where id = p_tg_user_id) into v_tg_exists;
  if v_tg_exists then
    update public.users set chat_id = -p_tg_user_id, updated_at = now() where id = p_tg_user_id;
  else
    insert into public.users (id, chat_id, username, first_name, settings)
    values (
      p_tg_user_id,
      -p_tg_user_id,
      p_telegram_username,
      'Telegram',
      '{"reminder_enabled":true,"reminder_time":"20:00","summary_enabled":true,"summary_frequency":"weekly","summary_time":"21:00","summary_weekday":0,"budget_alert_pct":80,"global_budget":0,"llm_enabled":false,"notifications_enabled":true}'::jsonb
    );
  end if;

  update public.web_accounts
    set telegram_user_id = p_tg_user_id,
        telegram_username = p_telegram_username,
        updated_at = now()
    where user_id = v_web_user_id;

  update public.login_codes set consumed_at = now() where id = v_code.id;
  return 'ok';
end;
$$;

-- Solo el servidor puede invocar estas funciones.
revoke all on function public.consume_auth_attempt(text, int, int) from public, anon, authenticated;
revoke all on function public.clear_auth_attempts(text) from public, anon, authenticated;
revoke all on function public.link_telegram_account(text, bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.consume_auth_attempt(text, int, int) to service_role;
grant execute on function public.clear_auth_attempts(text) to service_role;
grant execute on function public.link_telegram_account(text, bigint, bigint, text) to service_role;

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all functions in schema public to service_role;
