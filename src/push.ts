// Push-Benachrichtigungen: dieses Gerät an- und abmelden, Erledigtes weitersagen.
import { supabase } from './store';

const FN = (import.meta.env.VITE_SUPABASE_URL as string | undefined) + '/functions/v1/push';

/** Geht nur mit Supabase und in Browsern, die Push können (iPhone: erst nach „Zum Home-Bildschirm“) */
export const pushSupported = () =>
  !!supabase && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

const registration = () => navigator.serviceWorker.ready;

/** base64url → Bytes; Safari nimmt den Schlüssel nicht als Text */
const bytes = (b64url: string) => {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0));
};

async function call(body?: unknown, keepalive = false) {
  const { data } = await supabase!.auth.getSession();
  const res = await fetch(FN, {
    method: body ? 'POST' : 'GET',
    keepalive,
    headers: body
      ? { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token ?? ''}` }
      : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error('Push: ' + res.status);
  return res.json();
}

/** Ist dieses Gerät gerade angemeldet? */
export async function pushEnabled() {
  if (!pushSupported() || Notification.permission !== 'granted') return false;
  // Ohne Service Worker (lokale Entwicklung) gibt es nichts zu prüfen
  const reg = await navigator.serviceWorker.getRegistration();
  return !!reg && !!(await reg.pushManager.getSubscription());
}

/** Fragt nach der Erlaubnis und meldet das Gerät an. Muss aus einem Tipp heraus aufgerufen werden. */
export async function enablePush(userId: string) {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Benachrichtigungen sind blockiert');
  const { key } = await call();
  const reg = await registration();
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) }));
  const j = sub.toJSON();
  const { error } = await supabase!
    .from('push_subscriptions')
    .upsert({ endpoint: sub.endpoint, user_id: userId, p256dh: j.keys?.p256dh, auth: j.keys?.auth });
  if (error) throw new Error(error.message);
  await call({ type: 'test' });
}

export async function disablePush() {
  if (!pushSupported()) return;
  const sub = await (await registration()).pushManager.getSubscription();
  if (!sub) return;
  await supabase!.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
  await sub.unsubscribe();
}

/** Neue oder jemandem zugewiesene Aufgabe weitersagen; wer sie bekommt, entscheidet die Funktion */
export function announceTask(taskId: string) {
  if (!supabase) return;
  call({ type: 'added', id: taskId }).catch(() => {});
}

/** Den anderen sagen, dass etwas erledigt ist. Fehler sind egal: die Aufgabe ist trotzdem abgehakt. */
export function announceDone(completionId: string) {
  if (!supabase) return;
  call({ type: 'done', id: completionId }, true).catch(() => {});
}
