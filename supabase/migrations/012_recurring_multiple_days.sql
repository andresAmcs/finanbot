-- Recurrentes con varios días de pago al mes (mismo concepto) y agrupación de duplicados.
-- Ejecutar en Supabase > SQL Editor después de 011_recurring_import_batches.sql.

alter table public.recurring_rules
  add column if not exists days_of_month int[] not null default '{}';

alter table public.pending_recurring
  add column if not exists days_of_month int[] not null default '{}';

update public.recurring_rules
set days_of_month = array[day_of_month]
where day_of_month is not null
  and coalesce(array_length(days_of_month, 1), 0) = 0;

update public.pending_recurring
set days_of_month = array[day_of_month]
where day_of_month is not null
  and coalesce(array_length(days_of_month, 1), 0) = 0;

-- Fusiona reglas activas mensuales duplicadas del mismo concepto/valor en una sola
-- con todos sus días de pago (ej. Motilada día 1 y Motilada día 15 -> una regla [1,15]).
do $$
declare
  v_group record;
  v_keep  uuid;
  v_days  int[];
  v_next  date;
begin
  for v_group in
    select user_id, lower(name) as norm_name, type, amount, frequency
    from public.recurring_rules
    where active = true
      and frequency = 'monthly'
      and day_of_month is not null
      and pending_confirmation = false
    group by user_id, lower(name), type, amount, frequency
    having count(*) > 1
  loop
    select id into v_keep
    from public.recurring_rules
    where user_id = v_group.user_id
      and lower(name) = v_group.norm_name
      and type = v_group.type
      and amount = v_group.amount
      and frequency = v_group.frequency
      and active = true
      and frequency = 'monthly'
      and day_of_month is not null
      and pending_confirmation = false
    order by created_at, id
    limit 1;

    select array_agg(distinct d order by d) into v_days
    from (
      select unnest(days_of_month) as d
      from public.recurring_rules
      where user_id = v_group.user_id
        and lower(name) = v_group.norm_name
        and type = v_group.type
        and amount = v_group.amount
        and frequency = v_group.frequency
        and active = true
        and frequency = 'monthly'
        and day_of_month is not null
        and pending_confirmation = false
    ) s;

    select min(next_due) into v_next
    from public.recurring_rules
    where user_id = v_group.user_id
      and lower(name) = v_group.norm_name
      and type = v_group.type
      and amount = v_group.amount
      and frequency = v_group.frequency
      and active = true
      and frequency = 'monthly'
      and day_of_month is not null
      and pending_confirmation = false;

    if coalesce(array_length(v_days, 1), 0) > 0 then
      update public.recurring_rules
        set days_of_month = v_days,
            day_of_month = v_days[1],
            next_due = coalesce(v_next, next_due)
        where id = v_keep;

      delete from public.recurring_rules
      where user_id = v_group.user_id
        and lower(name) = v_group.norm_name
        and type = v_group.type
        and amount = v_group.amount
        and frequency = v_group.frequency
        and active = true
        and frequency = 'monthly'
        and day_of_month is not null
        and pending_confirmation = false
        and id <> v_keep;
    end if;
  end loop;
end $$;

-- Actualiza la confirmación de importaciones recurrentes para guardar days_of_month.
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
  v_days    int[];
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

    v_days := '{}'::int[];
    if jsonb_typeof(v_item->'days_of_month') = 'array' then
      select array_agg(d order by d) into v_days
      from (
        select distinct least(28, greatest(1, value::int)) as d
        from jsonb_array_elements_text(v_item->'days_of_month')
      ) s
      where d between 1 and 28;
    end if;
    if coalesce(array_length(v_days, 1), 0) = 0 then
      v_days := array[v_day];
    end if;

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
      user_id, name, type, amount, category_id, account_id, frequency,
      day_of_month, days_of_month, next_due, confirm_before_posting, pending_confirmation, active
    ) values (
      p_user_id, v_name, v_type, round(v_amount, 2), v_cat, v_account, v_freq,
      case when v_freq = 'monthly' then v_days[1] else null end,
      case when v_freq = 'monthly' then v_days else '{}'::int[] end,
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

revoke all on function public.confirm_recurring_import_batch(uuid, bigint) from public, anon, authenticated;
grant execute on function public.confirm_recurring_import_batch(uuid, bigint) to service_role;

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all functions in schema public to service_role;
