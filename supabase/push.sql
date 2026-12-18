-- Gute Nudel – Push-Benachrichtigungen. Nach schema.sql einmal im SQL Editor ausführen.
-- Vorher DEIN-PROJEKT unten durch die Projekt-Kennung ersetzen und die Funktion
-- supabase/functions/push als Edge Function „push“ anlegen (JWT-Prüfung aus).

-- Ein Eintrag je Gerät, das Benachrichtigungen bekommen soll
create table if not exists public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
create policy "eigene geräte" on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.push_subscriptions to authenticated;

-- Schlüssel für den Versand. Die Funktion erzeugt das Schlüsselpaar beim ersten Aufruf selbst.
-- Keine Regeln und keine Rechte für Angemeldete: nur die Funktion kommt heran.
create table if not exists public.push_config (
  id int primary key default 1 check (id = 1),
  vapid jsonb,
  cron_secret text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
alter table public.push_config enable row level security;
insert into public.push_config (id) values (1) on conflict do nothing;

grant select, update on public.push_config to service_role;
grant select, delete on public.push_subscriptions to service_role;
grant select on public.profiles, public.tasks, public.completions to service_role;

-- Stündlicher Anstoß; die Funktion verschickt die Erinnerung nur um 18 Uhr deutscher Zeit
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule(
  'gute-nudel-erinnerung',
  '0 * * * *',
  $$
  select net.http_post(
    url := 'https://DEIN-PROJEKT.supabase.co/functions/v1/push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select cron_secret from public.push_config)
    ),
    body := '{"type":"reminder"}'::jsonb,
    -- der erste Aufruf nach einer Pause braucht länger als die üblichen 5 Sekunden
    timeout_milliseconds := 30000
  );
  $$
);
