-- Gute Nudel – Datenbankschema
-- Im Supabase-Dashboard unter "SQL Editor" einfügen und einmal ausführen.

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now()
);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  kind text not null check (kind in ('recurring', 'once', 'anytime')),
  interval_days int,
  next_due date,
  done boolean not null default false,
  -- wer dran ist (null = egal wer); bei rotate rückt die Zuweisung nach dem Erledigen weiter
  assignee uuid references public.profiles (id) on delete set null,
  rotate boolean not null default false,
  note text,
  -- wer die Aufgabe angelegt hat; nur diese Person darf sie löschen (null = alle)
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);

-- Verlauf: wer hat was wann erledigt. Der Titel wird mitgespeichert,
-- damit der Eintrag bleibt, auch wenn die Aufgabe gelöscht wird.
create table public.completions (
  id uuid primary key default gen_random_uuid(),
  task_id uuid references public.tasks (id) on delete set null,
  title text not null,
  done_by uuid not null references public.profiles (id),
  done_at timestamptz not null default now(),
  -- Stand der Aufgabe vor dem Abhaken, damit sich das Abhaken zurücknehmen lässt
  prev_due date,
  prev_assignee uuid references public.profiles (id) on delete set null
);
create index completions_done_at on public.completions (done_at desc);

create table public.shopping_items (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  added_by uuid not null references public.profiles (id),
  -- für wen der Artikel ist (null = für alle)
  for_user uuid references public.profiles (id) on delete set null,
  note text,
  checked boolean not null default false,
  checked_by uuid references public.profiles (id),
  checked_at timestamptz,
  created_at timestamptz not null default now()
);

-- Zugriff: nur angemeldete Nutzer. Alle Angemeldeten teilen sich einen Haushalt –
-- deshalb nach euren beiden Registrierungen neue Anmeldungen abschalten (siehe README).
alter table public.profiles enable row level security;
alter table public.tasks enable row level security;
alter table public.completions enable row level security;
alter table public.shopping_items enable row level security;

create policy "profiles lesen" on public.profiles for select to authenticated using (true);
create policy "eigenes profil anlegen" on public.profiles for insert to authenticated with check (id = auth.uid());
create policy "eigenes profil ändern" on public.profiles for update to authenticated using (id = auth.uid());

create policy "tasks lesen" on public.tasks for select to authenticated using (true);
create policy "tasks anlegen" on public.tasks for insert to authenticated with check (true);
create policy "tasks ändern" on public.tasks for update to authenticated using (true) with check (true);
create policy "tasks löschen" on public.tasks for delete to authenticated
  using (created_by is null or created_by = auth.uid());
create policy "shopping alles" on public.shopping_items for all to authenticated using (true) with check (true);

create policy "verlauf lesen" on public.completions for select to authenticated using (true);
create policy "verlauf eintragen" on public.completions for insert to authenticated with check (done_by = auth.uid());
create policy "eigenen eintrag löschen" on public.completions for delete to authenticated using (done_by = auth.uid());

-- Neue Supabase-Projekte geben Tabellen nicht mehr von selbst frei: Rechte nur für Angemeldete
grant select, insert, update, delete
  on public.profiles, public.tasks, public.completions, public.shopping_items
  to authenticated;

-- Echtzeit-Sync zwischen beiden Handys
alter publication supabase_realtime add table public.profiles, public.tasks, public.completions, public.shopping_items;
