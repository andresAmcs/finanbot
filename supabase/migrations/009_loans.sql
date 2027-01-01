-- Préstamos con plazo fijo, amortización, pagos de cuotas, abonos extra y respaldo.
-- Ejecutar en Supabase > SQL Editor después de 008_onboarding_recurring.sql.

create extension if not exists pgcrypto;

-- 1. Préstamos (deuda propia o dinero que me deben).
create table if not exists public.loans (
  id              uuid primary key default gen_random_uuid(),
  user_id         bigint not null references public.users(id) on delete cascade,
  name            text not null,
  direction       text not null check (direction in ('debt', 'receivable')),
  principal       numeric(14,2) not null check (principal > 0),
  rate_type       text not null check (rate_type in ('EA', 'monthly')),
  rate_pct        numeric(12,6) not null check (rate_pct >= 0),
  monthly_rate    numeric(12,8) not null check (monthly_rate >= 0),
  term_months     int not null check (term_months between 1 and 600),
  payment_amount  numeric(14,2) not null check (payment_amount > 0),
  current_balance numeric(14,2) not null check (current_balance >= 0),
  first_due       date not null,
  day_of_month    int not null check (day_of_month between 1 and 28),
  account_id      uuid references public.accounts(id) on delete set null,
  category_id     uuid references public.categories(id) on delete set null,
  status          text not null default 'active' check (status in ('active', 'paid', 'cancelled')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists idx_loans_user_status on public.loans (user_id, status, created_at desc);

-- 2. Tabla de amortización/cuotas por préstamo.
create table if not exists public.loan_installments (
  id              uuid primary key default gen_random_uuid(),
  loan_id         uuid not null references public.loans(id) on delete cascade,
  user_id         bigint not null references public.users(id) on delete cascade,
  number          int not null,
  due_date        date not null,
  opening_balance numeric(14,2) not null,
  interest        numeric(14,2) not null,
  principal       numeric(14,2) not null,
  payment         numeric(14,2) not null check (payment >= 0),
  ending_balance  numeric(14,2) not null,
  status          text not null default 'pending' check (status in ('pending', 'paid', 'skipped')),
  transaction_id  uuid references public.transactions(id) on delete set null,
  paid_at         timestamptz,
  created_at      timestamptz not null default now(),
  unique (loan_id, number)
);

create index if not exists idx_loan_installments_loan on public.loan_installments (loan_id, number);
create index if not exists idx_loan_installments_user_due on public.loan_installments (user_id, status, due_date);

alter table public.loans enable row level security;
alter table public.loan_installments enable row level security;

-- 3. Registrar pago de una cuota (crea movimiento y actualiza saldo del préstamo atómicamente).
create or replace function public.pay_loan_installment(
  p_loan_id uuid,
  p_installment_id uuid,
  p_user_id bigint,
  p_today date,
  p_source text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_loan        public.loans%rowtype;
  v_installment public.loan_installments%rowtype;
  v_account     uuid;
  v_tx_id       uuid;
  v_tx_type     text;
  v_remaining   int;
  v_loan_status text;
  v_balance     numeric(14,2);
  v_desc        text;
begin
  select * into v_loan
  from public.loans
  where id = p_loan_id and user_id = p_user_id
  for update;
  if not found then
    return jsonb_build_object('status', 'loan_not_found');
  end if;
  if v_loan.status <> 'active' then
    return jsonb_build_object('status', 'loan_not_active', 'loan_status', v_loan.status);
  end if;

  select * into v_installment
  from public.loan_installments
  where id = p_installment_id and loan_id = p_loan_id and user_id = p_user_id
  for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_installment.status = 'paid' then
    return jsonb_build_object('status', 'already_paid');
  end if;
  if v_installment.status <> 'pending' then
    return jsonb_build_object('status', 'not_pending');
  end if;

  -- Solo se puede pagar la siguiente cuota pendiente en orden.
  if exists (
    select 1 from public.loan_installments
    where loan_id = p_loan_id and status = 'pending' and number < v_installment.number
  ) then
    return jsonb_build_object('status', 'not_next');
  end if;

  select a.id into v_account
  from public.accounts a
  where a.id = v_loan.account_id and a.user_id = p_user_id;
  if not found then
    select a.id into v_account
    from public.accounts a
    where a.user_id = p_user_id
    order by a.sort_order, a.created_at
    limit 1;
  end if;
  if v_account is null then
    raise exception 'El usuario no tiene cuentas para registrar el pago';
  end if;

  v_tx_type := case when v_loan.direction = 'debt' then 'expense' else 'income' end;
  v_desc := left(coalesce(v_loan.name, 'Préstamo') || ' · cuota ' || v_installment.number || '/' || v_loan.term_months, 200);

  insert into public.transactions (
    user_id, account_id, category_id, type, amount, description, occurred_on, source, raw_message
  ) values (
    p_user_id, v_account, v_loan.category_id, v_tx_type, v_installment.payment, v_desc,
    p_today, coalesce(nullif(p_source, ''), 'web'), 'loan:' || v_loan.id || ':' || v_installment.id
  )
  returning id into v_tx_id;

  update public.loan_installments
    set status = 'paid', paid_at = now(), transaction_id = v_tx_id
    where id = v_installment.id;

  select count(*) into v_remaining
  from public.loan_installments
  where loan_id = p_loan_id and status = 'pending';

  if v_remaining = 0 or v_installment.ending_balance <= 0.01 then
    v_loan_status := 'paid';
    v_balance := 0;
  else
    v_loan_status := 'active';
    v_balance := v_installment.ending_balance;
  end if;

  update public.loans
    set current_balance = v_balance, status = v_loan_status, updated_at = now()
    where id = p_loan_id;

  perform public.recompute_balances(p_user_id);

  return jsonb_build_object(
    'status', 'ok',
    'loan_status', v_loan_status,
    'current_balance', v_balance,
    'installment_number', v_installment.number,
    'payment', v_installment.payment,
    'transaction_id', v_tx_id
  );
end;
$$;

-- 4. Aplicar abono extra a capital y reemplazar cuotas pendientes por el nuevo cronograma.
create or replace function public.apply_loan_extra_payment(
  p_loan_id uuid,
  p_user_id bigint,
  p_amount numeric,
  p_new_payment numeric,
  p_new_term int,
  p_installments jsonb,
  p_today date,
  p_source text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_loan        public.loans%rowtype;
  v_item        jsonb;
  v_account     uuid;
  v_new_balance numeric(14,2);
  v_paid        numeric(14,2);
  v_status      text;
  v_tx_id       uuid;
  v_tx_type     text;
  v_payment     numeric(14,2);
  v_term        int;
begin
  select * into v_loan
  from public.loans
  where id = p_loan_id and user_id = p_user_id
  for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_loan.status <> 'active' then
    return jsonb_build_object('status', 'not_active', 'loan_status', v_loan.status);
  end if;
  if p_amount is null or p_amount <= 0 then
    return jsonb_build_object('status', 'invalid_amount');
  end if;

  v_paid := least(round(p_amount, 2), v_loan.current_balance);
  if v_paid <= 0 then
    return jsonb_build_object('status', 'invalid_amount');
  end if;
  v_new_balance := greatest(round(v_loan.current_balance - v_paid, 2), 0);
  v_payment := greatest(coalesce(p_new_payment, v_loan.payment_amount), 0.01);
  v_term := greatest(coalesce(p_new_term, v_loan.term_months), 1);

  select a.id into v_account
  from public.accounts a
  where a.id = v_loan.account_id and a.user_id = p_user_id;
  if not found then
    select a.id into v_account
    from public.accounts a
    where a.user_id = p_user_id
    order by a.sort_order, a.created_at
    limit 1;
  end if;
  if v_account is null then
    raise exception 'El usuario no tiene cuentas para registrar el abono';
  end if;

  v_tx_type := case when v_loan.direction = 'debt' then 'expense' else 'income' end;

  insert into public.transactions (
    user_id, account_id, category_id, type, amount, description, occurred_on, source, raw_message
  ) values (
    p_user_id, v_account, v_loan.category_id, v_tx_type, v_paid,
    left('Abono extra - ' || coalesce(v_loan.name, 'Préstamo'), 200),
    p_today, coalesce(nullif(p_source, ''), 'web'), 'loan-extra:' || v_loan.id
  )
  returning id into v_tx_id;

  delete from public.loan_installments where loan_id = p_loan_id and status = 'pending';

  if v_new_balance <= 0.01 then
    v_status := 'paid';
    v_new_balance := 0;
  else
    v_status := 'active';
  end if;

  update public.loans
    set current_balance = v_new_balance,
        payment_amount = v_payment,
        term_months = v_term,
        status = v_status,
        updated_at = now()
    where id = p_loan_id;

  if v_status = 'active' then
    for v_item in select value from jsonb_array_elements(coalesce(p_installments, '[]'::jsonb)) loop
      insert into public.loan_installments (
        loan_id, user_id, number, due_date, opening_balance, interest, principal, payment, ending_balance, status
      ) values (
        p_loan_id, p_user_id,
        (v_item->>'number')::int,
        (v_item->>'due_date')::date,
        (v_item->>'opening_balance')::numeric,
        (v_item->>'interest')::numeric,
        (v_item->>'principal')::numeric,
        (v_item->>'payment')::numeric,
        (v_item->>'ending_balance')::numeric,
        'pending'
      );
    end loop;
  end if;

  perform public.recompute_balances(p_user_id);

  return jsonb_build_object(
    'status', 'ok',
    'loan_status', v_status,
    'current_balance', v_new_balance,
    'payment', v_payment,
    'term_months', v_term,
    'paid_amount', v_paid,
    'transaction_id', v_tx_id
  );
end;
$$;

-- 5. Actualizar Limpiar todo y restauración para incluir préstamos y cuotas en el backup.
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

  delete from public.finance_backups where user_id = p_user_id;

  insert into public.finance_backups (user_id, payload, expires_at)
  values (
    p_user_id,
    jsonb_build_object(
      'accounts', coalesce((select jsonb_agg(to_jsonb(a)) from public.accounts a where a.user_id = p_user_id), '[]'::jsonb),
      'categories', coalesce((select jsonb_agg(to_jsonb(c)) from public.categories c where c.user_id = p_user_id), '[]'::jsonb),
      'transactions', coalesce((select jsonb_agg(to_jsonb(t)) from public.transactions t where t.user_id = p_user_id), '[]'::jsonb),
      'recurring_rules', coalesce((select jsonb_agg(to_jsonb(r)) from public.recurring_rules r where r.user_id = p_user_id), '[]'::jsonb),
      'loans', coalesce((select jsonb_agg(to_jsonb(l)) from public.loans l where l.user_id = p_user_id), '[]'::jsonb),
      'loan_installments', coalesce((select jsonb_agg(to_jsonb(i)) from public.loan_installments i where i.user_id = p_user_id), '[]'::jsonb),
      'finance_settings', jsonb_build_object(
        'global_budget', coalesce(v_settings->'global_budget', '0'::jsonb),
        'budget_alert_pct', coalesce(v_settings->'budget_alert_pct', '80'::jsonb)
      )
    ),
    v_expires
  )
  returning id into v_backup_id;

  delete from public.loan_installments where user_id = p_user_id;
  delete from public.loans where user_id = p_user_id;
  delete from public.import_batches where user_id = p_user_id;
  delete from public.transactions where user_id = p_user_id;
  delete from public.recurring_rules where user_id = p_user_id;
  delete from public.accounts where user_id = p_user_id;
  delete from public.categories where user_id = p_user_id;

  for v_acc in select value from jsonb_array_elements(coalesce(p_defaults->'accounts', '[]'::jsonb)) loop
    insert into public.accounts (user_id, name, type, balance, color, icon, sort_order, active)
    values (
      p_user_id, v_acc->>'name', v_acc->>'type', 0,
      coalesce(v_acc->>'color', '#6366f1'), coalesce(v_acc->>'icon', 'wallet'),
      coalesce((v_acc->>'sort_order')::int, 0), true
    );
  end loop;

  for v_cat in select value from jsonb_array_elements(coalesce(p_defaults->'categories', '[]'::jsonb)) loop
    insert into public.categories (user_id, name, kind, icon, color, budget_monthly, keywords, is_system, sort_order)
    values (
      p_user_id, v_cat->>'name', v_cat->>'kind',
      coalesce(v_cat->>'icon', 'tag'), coalesce(v_cat->>'color', '#64748b'), 0,
      coalesce((select array_agg(value) from jsonb_array_elements_text(v_cat->'keywords')), '{}'::text[]),
      false, coalesce((v_cat->>'sort_order')::int, 0)
    );
  end loop;

  update public.users
    set settings = v_settings || jsonb_build_object('global_budget', 0), updated_at = now()
    where id = p_user_id;

  return jsonb_build_object('status', 'ok', 'backup_id', v_backup_id, 'expires_at', v_expires);
end;
$$;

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
  v_loan   jsonb;
  v_inst   jsonb;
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

  delete from public.loan_installments where user_id = p_user_id;
  delete from public.loans where user_id = p_user_id;
  delete from public.import_batches where user_id = p_user_id;
  delete from public.transactions where user_id = p_user_id;
  delete from public.recurring_rules where user_id = p_user_id;
  delete from public.accounts where user_id = p_user_id;
  delete from public.categories where user_id = p_user_id;

  for v_acc in select value from jsonb_array_elements(coalesce(v_backup.payload->'accounts', '[]'::jsonb)) loop
    insert into public.accounts (
      id, user_id, name, type, balance, credit_limit, cutoff_day, due_day, color, icon, sort_order, active, created_at
    ) values (
      (v_acc->>'id')::uuid, p_user_id, v_acc->>'name', v_acc->>'type',
      coalesce((v_acc->>'balance')::numeric, 0),
      nullif(v_acc->>'credit_limit', '')::numeric,
      nullif(v_acc->>'cutoff_day', '')::int,
      nullif(v_acc->>'due_day', '')::int,
      coalesce(v_acc->>'color', '#6366f1'), coalesce(v_acc->>'icon', 'wallet'),
      coalesce((v_acc->>'sort_order')::int, 0),
      coalesce((v_acc->>'active')::boolean, true),
      coalesce((v_acc->>'created_at')::timestamptz, now())
    );
  end loop;

  for v_cat in select value from jsonb_array_elements(coalesce(v_backup.payload->'categories', '[]'::jsonb)) loop
    insert into public.categories (
      id, user_id, name, kind, icon, color, budget_monthly, keywords, is_system, sort_order, created_at
    ) values (
      (v_cat->>'id')::uuid, p_user_id, v_cat->>'name', v_cat->>'kind',
      coalesce(v_cat->>'icon', 'tag'), coalesce(v_cat->>'color', '#64748b'),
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
      (v_rule->>'id')::uuid, p_user_id, v_rule->>'name', v_rule->>'type',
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

  for v_loan in select value from jsonb_array_elements(coalesce(v_backup.payload->'loans', '[]'::jsonb)) loop
    insert into public.loans (
      id, user_id, name, direction, principal, rate_type, rate_pct, monthly_rate, term_months,
      payment_amount, current_balance, first_due, day_of_month, account_id, category_id, status, created_at, updated_at
    ) values (
      (v_loan->>'id')::uuid, p_user_id, v_loan->>'name', v_loan->>'direction',
      (v_loan->>'principal')::numeric,
      v_loan->>'rate_type',
      (v_loan->>'rate_pct')::numeric,
      (v_loan->>'monthly_rate')::numeric,
      (v_loan->>'term_months')::int,
      (v_loan->>'payment_amount')::numeric,
      (v_loan->>'current_balance')::numeric,
      (v_loan->>'first_due')::date,
      (v_loan->>'day_of_month')::int,
      nullif(v_loan->>'account_id', '')::uuid,
      nullif(v_loan->>'category_id', '')::uuid,
      coalesce(v_loan->>'status', 'active'),
      coalesce((v_loan->>'created_at')::timestamptz, now()),
      coalesce((v_loan->>'updated_at')::timestamptz, now())
    );
  end loop;

  for v_tx in select value from jsonb_array_elements(coalesce(v_backup.payload->'transactions', '[]'::jsonb)) loop
    insert into public.transactions (
      id, user_id, account_id, to_account_id, category_id, type, amount, description, occurred_on,
      note, source, recurring_id, raw_message, created_at
    ) values (
      (v_tx->>'id')::uuid, p_user_id,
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

  for v_inst in select value from jsonb_array_elements(coalesce(v_backup.payload->'loan_installments', '[]'::jsonb)) loop
    insert into public.loan_installments (
      id, loan_id, user_id, number, due_date, opening_balance, interest, principal, payment,
      ending_balance, status, transaction_id, paid_at, created_at
    ) values (
      (v_inst->>'id')::uuid,
      (v_inst->>'loan_id')::uuid,
      p_user_id,
      (v_inst->>'number')::int,
      (v_inst->>'due_date')::date,
      (v_inst->>'opening_balance')::numeric,
      (v_inst->>'interest')::numeric,
      (v_inst->>'principal')::numeric,
      (v_inst->>'payment')::numeric,
      (v_inst->>'ending_balance')::numeric,
      coalesce(v_inst->>'status', 'pending'),
      nullif(v_inst->>'transaction_id', '')::uuid,
      nullif(v_inst->>'paid_at', '')::timestamptz,
      coalesce((v_inst->>'created_at')::timestamptz, now())
    );
  end loop;

  update public.users
    set settings = settings || coalesce(v_backup.payload->'finance_settings', '{}'::jsonb), updated_at = now()
    where id = p_user_id;

  perform public.recompute_balances(p_user_id);

  update public.finance_backups set restored_at = now() where id = v_backup.id;

  return jsonb_build_object(
    'status', 'ok',
    'accounts', jsonb_array_length(coalesce(v_backup.payload->'accounts', '[]'::jsonb)),
    'transactions', jsonb_array_length(coalesce(v_backup.payload->'transactions', '[]'::jsonb)),
    'recurring_rules', jsonb_array_length(coalesce(v_backup.payload->'recurring_rules', '[]'::jsonb)),
    'loans', jsonb_array_length(coalesce(v_backup.payload->'loans', '[]'::jsonb))
  );
end;
$$;

revoke all on function public.pay_loan_installment(uuid, uuid, bigint, date, text) from public, anon, authenticated;
revoke all on function public.apply_loan_extra_payment(uuid, bigint, numeric, numeric, int, jsonb, date, text) from public, anon, authenticated;
grant execute on function public.pay_loan_installment(uuid, uuid, bigint, date, text) to service_role;
grant execute on function public.apply_loan_extra_payment(uuid, bigint, numeric, numeric, int, jsonb, date, text) to service_role;

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all functions in schema public to service_role;
