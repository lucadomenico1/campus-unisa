-- Campus 3D UNISA – database su Supabase
-- Incolla tutto in Supabase → SQL Editor → New query → Run. Si può rieseguire senza problemi.

-- Chi può modificare: solo account con mail universitaria
create or replace function public.is_studente() returns boolean
language sql stable as $$
  select coalesce(
    lower(auth.jwt() ->> 'email') like '%@studenti.unisa.it'
    or lower(auth.jwt() ->> 'email') like '%@unisa.it', false)
$$;

-- Nome e numero di piani degli edifici (correzioni ai dati di OpenStreetMap)
create table if not exists public.edifici (
  osm_id        text primary key,
  nome          text check (char_length(nome) <= 80),
  piani         int  check (piani between 1 and 15),
  aggiornato_da uuid default auth.uid() references auth.users on delete set null,
  aggiornato_il timestamptz not null default now()
);

-- Aule, laboratori, scale, ascensori, ingressi… segnati dagli studenti
create table if not exists public.punti (
  id            uuid primary key default gen_random_uuid(),
  osm_id        text not null,
  piano         int  not null check (piano between 0 and 15),
  tipo          text not null check (tipo in ('aula','laboratorio','ufficio','bagno','scale','ascensore','ingresso','altro')),
  nome          text not null check (char_length(nome) between 1 and 60),
  u             real not null,   -- metri lungo l'asse principale dell'edificio
  v             real not null,   -- metri di lato rispetto all'asse
  creato_da     uuid default auth.uid() references auth.users on delete set null,
  creato_il     timestamptz not null default now(),
  aggiornato_il timestamptz not null default now()
);
create index if not exists punti_osm_idx on public.punti (osm_id);

-- Una conferma per persona per punto
create table if not exists public.conferme (
  punto_id  uuid not null references public.punti on delete cascade,
  utente    uuid not null default auth.uid() references auth.users on delete cascade,
  creato_il timestamptz not null default now(),
  primary key (punto_id, utente)
);

-- Storico di ogni modifica, per poter rimediare a errori o scherzi
create table if not exists public.storico (
  id        bigint generated always as identity primary key,
  punto_id  uuid,
  azione    text not null,
  prima     jsonb,
  dopo      jsonb,
  utente    uuid default auth.uid(),
  il        timestamptz not null default now()
);

create or replace function public.registra_storico() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.aggiornato_il := now();
    insert into storico (punto_id, azione, prima, dopo) values (old.id, 'modifica', to_jsonb(old), to_jsonb(new));
    return new;
  elsif tg_op = 'DELETE' then
    insert into storico (punto_id, azione, prima) values (old.id, 'eliminazione', to_jsonb(old));
    return old;
  end if;
  insert into storico (punto_id, azione, dopo) values (new.id, 'creazione', to_jsonb(new));
  return new;
end $$;

drop trigger if exists punti_storico on public.punti;
create trigger punti_storico before insert or update or delete on public.punti
  for each row execute function public.registra_storico();

-- Vista con il numero di conferme
create or replace view public.punti_con_conferme with (security_invoker = true) as
  select p.*, (select count(*) from public.conferme c where c.punto_id = p.id)::int as conferme
  from public.punti p;

-- Regole di accesso (Row Level Security)
alter table public.edifici  enable row level security;
alter table public.punti    enable row level security;
alter table public.conferme enable row level security;
alter table public.storico  enable row level security;

drop policy if exists "leggono tutti" on public.edifici;
drop policy if exists "studenti inseriscono" on public.edifici;
drop policy if exists "studenti modificano" on public.edifici;
create policy "leggono tutti"        on public.edifici for select using (true);
create policy "studenti inseriscono" on public.edifici for insert with check (public.is_studente());
create policy "studenti modificano"  on public.edifici for update using (public.is_studente()) with check (public.is_studente());

drop policy if exists "leggono tutti" on public.punti;
drop policy if exists "studenti inseriscono" on public.punti;
drop policy if exists "studenti modificano" on public.punti;
drop policy if exists "autore elimina se poco confermato" on public.punti;
create policy "leggono tutti"        on public.punti for select using (true);
create policy "studenti inseriscono" on public.punti for insert with check (public.is_studente() and creato_da = auth.uid());
create policy "studenti modificano"  on public.punti for update using (public.is_studente()) with check (public.is_studente());
create policy "autore elimina se poco confermato" on public.punti for delete using (
  creato_da = auth.uid() and (select count(*) from public.conferme c where c.punto_id = punti.id) < 3);

drop policy if exists "leggono tutti" on public.conferme;
drop policy if exists "studenti confermano" on public.conferme;
drop policy if exists "ritiro la mia conferma" on public.conferme;
create policy "leggono tutti"          on public.conferme for select using (true);
create policy "studenti confermano"    on public.conferme for insert with check (public.is_studente() and utente = auth.uid());
create policy "ritiro la mia conferma" on public.conferme for delete using (utente = auth.uid());

drop policy if exists "leggono gli studenti" on public.storico;
create policy "leggono gli studenti" on public.storico for select using (public.is_studente());

-- Aggiornamenti in tempo reale
do $$ begin
  alter publication supabase_realtime add table public.punti, public.conferme, public.edifici;
exception when duplicate_object then null; end $$;

-- Permessi per l'app (le regole qui sopra decidono poi riga per riga chi può fare cosa)
grant usage on schema public to anon, authenticated;
grant select on public.edifici, public.punti, public.conferme, public.punti_con_conferme to anon, authenticated;
grant select on public.storico to authenticated;
grant insert, update on public.edifici to authenticated;
grant insert, update, delete on public.punti to authenticated;
grant insert, delete on public.conferme to authenticated;
