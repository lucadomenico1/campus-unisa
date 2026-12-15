-- Campus 3D UNISA – rinforzi di sicurezza (da eseguire dopo schema.sql; si può rieseguire)

-- 1. Funzione di controllo con search_path fisso
create or replace function public.is_studente() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(
    lower(auth.jwt() ->> 'email') like '%@studenti.unisa.it'
    or lower(auth.jwt() ->> 'email') like '%@unisa.it', false)
$$;

-- 2. Iscrizioni solo con mail universitaria (da attivare in Authentication → Auth Hooks
--    → "Before User Created" → Postgres → public.hook_solo_unisa)
create or replace function public.hook_solo_unisa(event jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare email text := lower(coalesce(event -> 'user' ->> 'email', ''));
begin
  if email like '%@studenti.unisa.it' or email like '%@unisa.it' then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403, 'message', 'Puoi accedere solo con la mail universitaria (@studenti.unisa.it o @unisa.it).'));
end $$;
grant execute on function public.hook_solo_unisa(jsonb) to supabase_auth_admin;
revoke execute on function public.hook_solo_unisa(jsonb) from public, anon, authenticated;

-- 3. Storico anche per gli edifici
alter table public.storico add column if not exists osm_id text;

-- 4. Trigger dei punti: protegge autore e data di creazione, limita gli inserimenti, registra tutto
create or replace function public.registra_storico() returns trigger
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if tg_op = 'INSERT' then
    new.creato_da := auth.uid();
    new.creato_il := now();
    new.aggiornato_il := now();
    if auth.uid() is not null then
      select count(*) into n from punti where creato_da = auth.uid() and creato_il > now() - interval '1 hour';
      if n >= 30 then
        raise exception 'Hai segnato troppi punti in poco tempo: riprova tra un''ora.' using errcode = 'P0001';
      end if;
    end if;
    insert into storico (punto_id, osm_id, azione, dopo) values (new.id, new.osm_id, 'creazione', to_jsonb(new));
    return new;
  elsif tg_op = 'UPDATE' then
    new.id := old.id;
    new.creato_da := old.creato_da;
    new.creato_il := old.creato_il;
    new.aggiornato_il := now();
    if auth.uid() is not null then
      select count(*) into n from storico where utente = auth.uid() and azione = 'modifica' and il > now() - interval '1 hour';
      if n >= 60 then
        raise exception 'Hai fatto troppe modifiche in poco tempo: riprova tra un''ora.' using errcode = 'P0001';
      end if;
    end if;
    insert into storico (punto_id, osm_id, azione, prima, dopo) values (old.id, old.osm_id, 'modifica', to_jsonb(old), to_jsonb(new));
    return new;
  end if;
  insert into storico (punto_id, osm_id, azione, prima) values (old.id, old.osm_id, 'eliminazione', to_jsonb(old));
  return old;
end $$;
revoke execute on function public.registra_storico() from public, anon, authenticated;

create or replace function public.registra_storico_edifici() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.osm_id := old.osm_id;
  end if;
  new.aggiornato_da := auth.uid();
  new.aggiornato_il := now();
  insert into storico (osm_id, azione, prima, dopo)
    values (new.osm_id, case when tg_op = 'INSERT' then 'edificio creato' else 'edificio modificato' end,
            case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new));
  return new;
end $$;
revoke execute on function public.registra_storico_edifici() from public, anon, authenticated;
drop trigger if exists edifici_storico on public.edifici;
create trigger edifici_storico before insert or update on public.edifici
  for each row execute function public.registra_storico_edifici();

-- 5. Valori sensati per la posizione dentro l'edificio
do $$ begin
  alter table public.punti add constraint punti_uv_sensati check (abs(u) < 1000 and abs(v) < 1000);
exception when duplicate_object then null; end $$;

-- 6. Lo storico registra chi ha fatto cosa: non si può scrivere a mano
revoke insert, update, delete on public.storico from anon, authenticated;
