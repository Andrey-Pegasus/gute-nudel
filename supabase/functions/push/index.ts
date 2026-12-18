// Gute Nudel – verschickt Push-Benachrichtigungen.
// Als Supabase Edge Function „push“ anlegen, „Verify JWT“ ausschalten (die Funktion prüft selbst).
//
//   GET                      → öffentlicher Schlüssel, mit dem sich ein Gerät anmeldet
//   POST {type:'test'}       → Probe an die eigenen Geräte (angemeldet)
//   POST {type:'done', id}   → „X hat Y erledigt“ an alle anderen (angemeldet)
//   POST {type:'added', id}  → neue oder zugewiesene Aufgabe: an die Person, sonst an alle anderen
//   POST {type:'reminder'}   → tägliche Erinnerung (nur der Zeitplan der Datenbank)
import { createClient } from 'npm:@supabase/supabase-js@2';
import * as webpush from 'jsr:@negrel/webpush@0.5.0';

const APP_URL = 'https://andrey-pegasus.github.io/gute-nudel/';
const REMIND_HOUR = 18; // deutsche Zeit

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

type Sub = { endpoint: string; user_id: string; p256dh: string; auth: string };
type Message = { title: string; body: string; tag: string };

/** Schlüsselpaar laden; beim allerersten Aufruf erzeugen und ablegen */
async function vapidKeys() {
  let { data } = await admin.from('push_config').select('vapid').eq('id', 1).single();
  if (!data?.vapid) {
    const fresh = await webpush.exportVapidKeys(await webpush.generateVapidKeys({ extractable: true }));
    await admin.from('push_config').update({ vapid: fresh }).eq('id', 1).is('vapid', null);
    ({ data } = await admin.from('push_config').select('vapid').eq('id', 1).single());
  }
  if (!data?.vapid) throw new Error('push_config fehlt');
  return webpush.importVapidKeys(data.vapid, { extractable: false });
}

async function send(subs: Sub[], msg: (userId: string) => Message | null) {
  if (subs.length === 0) return 0;
  const server = await webpush.ApplicationServer.new({ contactInformation: APP_URL, vapidKeys: await vapidKeys() });
  let sent = 0;
  for (const s of subs) {
    const m = msg(s.user_id);
    if (!m) continue;
    try {
      await server
        .subscribe({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } })
        .pushTextMessage(JSON.stringify(m), { ttl: 60 * 60 * 12 });
      sent++;
    } catch (e) {
      // Gerät hat die Anmeldung zurückgezogen: Eintrag aufräumen
      const status = e instanceof webpush.PushMessageError ? e.response.status : 0;
      if (status === 404 || status === 410) await admin.from('push_subscriptions').delete().eq('endpoint', s.endpoint);
      else console.error('push fehlgeschlagen', status, String(e));
    }
  }
  return sent;
}

const berlin = (opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', ...opts }).format(new Date());

const list = (titles: string[]) =>
  titles.length <= 3 ? titles.join(', ') : `${titles.slice(0, 3).join(', ')} und ${titles.length - 3} weitere`;

Deno.serve(async (req) => {
  try {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
    if (req.method === 'GET') return json({ key: await webpush.exportApplicationServerKey(await vapidKeys()) });

    const body = await req.json().catch(() => ({}));

    if (body.type === 'reminder') {
      const { data: cfg } = await admin.from('push_config').select('cron_secret').eq('id', 1).single();
      if (!cfg || req.headers.get('x-cron-secret') !== cfg.cron_secret) return json({ error: 'nicht erlaubt' }, 401);
      // force: zum Ausprobieren sofort verschicken, unabhängig von der Uhrzeit
      if (!body.force && Number(berlin({ hour: '2-digit', hour12: false })) !== REMIND_HOUR)
        return json({ skipped: true });

      const today = berlin({ year: 'numeric', month: '2-digit', day: '2-digit' });
      const [{ data: subs }, { data: tasks }] = await Promise.all([
        admin.from('push_subscriptions').select('*'),
        admin.from('tasks').select('title, kind, next_due, done, assignee'),
      ]);
      // Fällige regelmäßige Aufgaben (eigene und freie) und eigene offene einmalige
      const sent = await send((subs ?? []) as Sub[], (userId) => {
        const mine = (tasks ?? []).filter(
          (t) =>
            (t.kind === 'recurring' && t.next_due && t.next_due <= today && (!t.assignee || t.assignee === userId)) ||
            (t.kind === 'once' && !t.done && t.assignee === userId)
        );
        if (mine.length === 0) return null;
        return { title: 'Heute dran', body: list(mine.map((t) => t.title)), tag: 'erinnerung' };
      });
      return json({ sent });
    }

    // Alles Weitere nur für Angemeldete
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
    const { data: auth } = await admin.auth.getUser(token);
    const user = auth?.user;
    if (!user) return json({ error: 'nicht angemeldet' }, 401);

    if (body.type === 'test') {
      const { data: subs } = await admin.from('push_subscriptions').select('*').eq('user_id', user.id);
      const sent = await send((subs ?? []) as Sub[], () => ({
        title: 'Gute Nudel',
        body: 'Benachrichtigungen sind an',
        tag: 'test',
      }));
      return json({ sent });
    }

    if (body.type === 'done') {
      const { data: c } = await admin.from('completions').select('title, done_by').eq('id', body.id).single();
      // Nicht mehr da (zurückgenommen) oder nicht die eigene: nichts verschicken
      if (!c || c.done_by !== user.id) return json({ sent: 0 });
      const [{ data: subs }, { data: me }] = await Promise.all([
        admin.from('push_subscriptions').select('*').neq('user_id', user.id),
        admin.from('profiles').select('name').eq('id', user.id).single(),
      ]);
      const sent = await send((subs ?? []) as Sub[], () => ({
        title: `${me?.name ?? 'Jemand'} war fleißig`,
        body: `${c.title} ist erledigt`,
        tag: `erledigt-${body.id}`,
      }));
      return json({ sent });
    }

    if (body.type === 'added') {
      const { data: t } = await admin.from('tasks').select('title, assignee').eq('id', body.id).single();
      // Sich selbst zugewiesen oder schon wieder gelöscht: nichts verschicken
      if (!t || t.assignee === user.id) return json({ sent: 0 });
      const others = admin.from('push_subscriptions').select('*');
      const [{ data: subs }, { data: me }] = await Promise.all([
        t.assignee ? others.eq('user_id', t.assignee) : others.neq('user_id', user.id),
        admin.from('profiles').select('name').eq('id', user.id).single(),
      ]);
      const name = me?.name ?? 'Jemand';
      const sent = await send((subs ?? []) as Sub[], () => ({
        title: t.assignee ? `${name} hat was für dich` : `${name} hat was Neues`,
        body: t.assignee ? t.title : `${t.title} ist frei`,
        tag: `neu-${body.id}`,
      }));
      return json({ sent });
    }

    return json({ error: 'unbekannt' }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: String(e) }, 500);
  }
});
