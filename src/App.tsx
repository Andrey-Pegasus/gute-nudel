import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { announceDone, disablePush, enablePush, pushEnabled, pushSupported } from './push';
import {
  backend,
  supabase,
  today,
  addDays,
  LOCAL_USER,
  type Completion,
  type Data,
  type Kind,
  type Profile,
  type Task,
} from './store';

const EMPTY: Data = { profiles: [], tasks: [], completions: [], items: [] };
const COLORS = ['#ff9a3c', '#5bb8e8', '#8fd16a', '#c79bf2'];
/** Rhythmus = Einheit × Abstand, gespeichert in Tagen: [Tage, Name, Wort für „jede"] */
const UNITS: [number, string, string][] = [
  [1, 'Tag', 'jeden'],
  [7, 'Woche', 'jede'],
  [30, 'Monat', 'jeden'],
];
const splitInterval = (days: number): [number, number] => {
  const unit = days % 30 === 0 ? 30 : days % 7 === 0 ? 7 : 1;
  return [unit, days / unit];
};

const dayDiff = (date: string) => Math.round((Date.parse(date) - Date.parse(today())) / 864e5);
const localDay = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
/** Montag der Woche als Abstand in Tagen zu heute; offset zählt Wochen zurück (0 = diese Woche) */
const weekStart = (offset: number) => -((new Date().getDay() + 6) % 7) + offset * 7;
const shortDate = (iso: string) => {
  const diff = dayDiff(localDay(iso));
  if (diff === 0) return 'heute';
  if (diff === -1) return 'gestern';
  return new Date(iso).toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' });
};

type Tab = 'tasks' | 'shop' | 'log';
type Run = (fn: () => Promise<void>) => void;
/** Etwas, das gerade gelöscht wurde und sich noch zurückholen lässt */
type Gone = { kind: 'task' | 'item'; id: string; title: string };
type Remove = (g: Gone) => void;
/** Kurze Einblendung mit „Rückgängig“ nach dem Löschen oder Abhaken */
type Snack = { id: string; title: string; icon: string; undo: () => void };
type Person = { name: string; color: string };

// ---------- Pixel-Grafiken (eigene Zeichnungen, ein Zeichen = ein Pixel) ----------

const PAL: Record<string, string> = {
  k: 'var(--ink)',
  y: '#ffd23f',
  w: '#fffaf0',
  p: '#ff9aa2',
  g: '#7ed06a',
  n: '#e9b168',
  b: '#5bb8e8',
};
const NUDEL = [
  '....kkkkkk....',
  '..kkyyyyyykk..',
  '.kyyykyyykyyyk',
  'kkkkkkkkkkkkkk',
  'kwwwwwwwwwwwwk',
  'kwwkwwwwwwkwwk',
  'kwwkwwwwwwkwwk',
  'kwpwwwwwwwwpwk',
  '.kwwkwwwwkwwk.',
  '.kwwwkkkkwwwk.',
  '..kwwwwwwwwk..',
  '...kkkkkkkk...',
];
/** Traurig: Mundwinkel unten und eine Träne (diese Woche noch nichts gemacht) */
const NUDEL_SAD = [
  ...NUDEL.slice(0, 7),
  'kwwbwwwwwwwwwk',
  '.kwwwkkkkwwwk.',
  '.kwwkwwwwkwwk.',
  ...NUDEL.slice(10),
];
/** Neutral: gerader Mund (ein oder zwei Dinge gemacht) */
const NUDEL_OK = [...NUDEL.slice(0, 8), '.kwwwwwwwwwwk.', ...NUDEL.slice(9)];

/** Die Nudel beim Jubeln: lachende Augen, offener Mund */
const NUDEL_HAPPY = [
  '....kkkkkk....',
  '..kkyyyyyykk..',
  '.kyyykyyykyyyk',
  'kkkkkkkkkkkkkk',
  'kwwwwwwwwwwwwk',
  'kwwkwwwwwwkwwk',
  'kwkwkwwwwkwkwk',
  'kwpwwwwwwwwpwk',
  '.kwwkkkkkkwwk.',
  '.kwwwkppkwwwk.',
  '..kwwwkkwwwk..',
  '...kkkkkkkk...',
];
const ICON_TASKS = [
  '..........kk',
  '.........kgk',
  '........kgk.',
  '.kk....kgk..',
  'kggk..kgk...',
  '.kggkkgk....',
  '..kgggk.....',
  '...kgk......',
  '....k.......',
];
const ICON_SHOP = [
  '....kkkk....',
  '...k....k...',
  '..k......k..',
  'kkkkkkkkkkkk',
  'knnnnnnnnnnk',
  'knknnknnknnk',
  'knknnknnknnk',
  '.knnnnnnnnk.',
  '.kkkkkkkkkk.',
];
const ICON_LOG = [
  '...kkkkkk...',
  '..kwwwwwwk..',
  '.kwwwkwwwwk.',
  'kwwwwkwwwwwk',
  'kwwwwkwwwwwk',
  'kwwwwkkkkwwk',
  'kwwwwwwwwwwk',
  'kwwwwwwwwwwk',
  '.kwwwwwwwwk.',
  '..kwwwwwwk..',
  '...kkkkkk...',
];

function Sprite({ rows, size, className = '' }: { rows: string[]; size: number; className?: string }) {
  const w = Math.max(...rows.map((r) => r.length));
  const h = rows.length;
  return (
    <svg
      className={`sprite ${className}`}
      width={size}
      height={(size * h) / w}
      viewBox={`0 0 ${w} ${h}`}
      shapeRendering="crispEdges"
      aria-hidden
    >
      {rows.flatMap((row, y) =>
        [...row].map((c, x) =>
          PAL[c] ? <rect key={`${x}-${y}`} x={x} y={y} width={1.03} height={1.03} style={{ fill: PAL[c] }} /> : null
        )
      )}
    </svg>
  );
}

const CONFETTI = ['#ffd23f', '#ff9aa2', '#7ed06a', '#5bb8e8', '#ff9a3c', '#c79bf2'];

/** Ein Konfetti-Knall: Teile schießen von (cx, cy) nach außen und fallen dann */
const burst = (cx: number, cy: number, count: number, power: number, delay: number) =>
  Array.from({ length: count }, (_, i) => {
    const angle = Math.random() * Math.PI * 2;
    const dist = power * (0.35 + Math.random() * 0.65);
    const size = 7 + Math.round(Math.random() * 2) * 3;
    const shape = i % 3; // Quadrat, Streifen, Punkt
    return {
      x: cx,
      y: cy,
      dx: Math.cos(angle) * dist,
      dy: Math.sin(angle) * dist - power * 0.25,
      color: CONFETTI[i % CONFETTI.length],
      w: shape === 1 ? 5 : size,
      h: shape === 1 ? size + 6 : size,
      round: shape === 2,
      delay: delay + Math.random() * 60,
      spin: Math.round(Math.random() * 720 - 360),
    };
  });

/** Jubel beim Abhaken: Konfetti platzt am Tipp-Punkt und neben der Nudel, die hochspringt */
function Cheer({ x, y }: { x: number; y: number }) {
  const { pops, bits } = useMemo(() => {
    const mx = window.innerWidth / 2;
    const my = window.innerHeight * 0.38 + 50;
    const pops = [
      { x, y, power: 180, count: 44, delay: 0 },
      { x: mx - 100, y: my, power: 130, count: 20, delay: 180 },
      { x: mx + 100, y: my, power: 130, count: 20, delay: 330 },
    ];
    return { pops, bits: pops.flatMap((p) => burst(p.x, p.y, p.count, p.power, p.delay)) };
  }, [x, y]);
  return (
    <div className="cheer" aria-hidden>
      {pops.map((p, i) => (
        <b key={i} style={{ left: p.x, top: p.y, animationDelay: `${p.delay}ms` }} />
      ))}
      {bits.map((b, i) => (
        <i
          key={i}
          style={
            {
              left: b.x,
              top: b.y,
              width: b.w,
              height: b.h,
              background: b.color,
              borderRadius: b.round ? '50%' : 0,
              animationDelay: `${b.delay}ms`,
              '--dx': `${b.dx}px`,
              '--dy': `${b.dy}px`,
              '--spin': `${b.spin}deg`,
            } as CSSProperties
          }
        />
      ))}
      <div className="cheer-nudel">
        <Sprite rows={NUDEL_HAPPY} size={150} />
      </div>
    </div>
  );
}

function Avatar({ p, small }: { p: Person; small?: boolean }) {
  return (
    <span className={`ava ${small ? 'small' : ''}`} style={{ background: p.color }} title={p.name}>
      {p.name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Notiz: speichert beim Verlassen des Felds oder mit Enter */
function NoteField({ value, onSave }: { value: string | null; onSave: (note: string | null) => void }) {
  const [text, setText] = useState(value ?? '');
  const save = () => {
    const v = text.trim() || null;
    if (v !== (value ?? null)) onSave(v);
  };
  return (
    <input
      placeholder="Notiz"
      aria-label="Notiz"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
    />
  );
}

function Sheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>
  );
}

function useProfiles(data: Data) {
  return useMemo(() => {
    const map = new Map<string, Person>();
    data.profiles.forEach((p, i) => map.set(p.id, { name: p.name, color: COLORS[i % COLORS.length] }));
    return (id: string | null): Person => (id && map.get(id)) || { name: '?', color: '#b9b1a3' };
  }, [data.profiles]);
}

// ---------- App ----------

export default function App() {
  // undefined = wird noch geprüft, null = nicht angemeldet
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  const [raw, setData] = useState<Data>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<Tab>('tasks');
  const [toast, setToast] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  const [cheer, setCheer] = useState<{ x: number; y: number; key: number } | null>(null);
  const celebrate = useCallback((x: number, y: number) => {
    const key = Date.now();
    setCheer({ x, y, key });
    window.setTimeout(() => setCheer((c) => (c?.key === key ? null : c)), 1800);
  }, []);
  const who = useProfiles(raw);

  useEffect(() => {
    if (!supabase) return setUserId(LOCAL_USER);
    supabase.auth.getSession().then(({ data }) => setUserId(data.session?.user.id ?? null));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setUserId(s?.user.id ?? null));
    return () => sub.subscription.unsubscribe();
  }, []);

  const say = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 2000);
  }, []);

  const reload = useCallback(async () => {
    try {
      setData(await backend.load());
      setLoaded(true);
    } catch (e) {
      say('Laden fehlgeschlagen: ' + (e as Error).message);
    }
  }, [say]);

  useEffect(() => {
    if (!userId) return setLoaded(false);
    reload();
    const off = backend.onChange(reload);
    // Beim Zurückkehren in die App neu laden (Echtzeit-Verbindung schläft im Hintergrund ein)
    const onVisible = () => document.visibilityState === 'visible' && reload();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      off();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [userId, reload]);

  const run: Run = useCallback(
    (fn) => {
      fn().catch((e: Error) => say('Fehler: ' + e.message));
    },
    [say]
  );

  // Löschen mit Bedenkzeit: erst ausblenden, nach 5 Sekunden wirklich löschen
  const [hidden, setHidden] = useState<string[]>([]);
  const [snack, setSnack] = useState<Snack | null>(null);
  const pending = useRef<{ g: Gone; timer: number } | null>(null);
  const commit = useCallback(() => {
    const p = pending.current;
    if (!p) return;
    window.clearTimeout(p.timer);
    pending.current = null;
    setSnack((cur) => (cur?.id === p.g.id ? null : cur));
    run(async () => {
      try {
        await (p.g.kind === 'task' ? backend.deleteTask(p.g.id) : backend.deleteItem(p.g.id));
      } catch (e) {
        setHidden((h) => h.filter((x) => x !== p.g.id));
        throw e;
      }
    });
  }, [run]);
  const undo = useCallback(() => {
    const p = pending.current;
    if (!p) return;
    window.clearTimeout(p.timer);
    pending.current = null;
    setHidden((h) => h.filter((x) => x !== p.g.id));
    setSnack(null);
  }, []);
  const remove: Remove = useCallback(
    (g) => {
      commit();
      pending.current = { g, timer: window.setTimeout(commit, 5000) };
      setHidden((h) => [...h, g.id]);
      setSnack({ id: g.id, title: g.title, icon: '×', undo });
    },
    [commit, undo]
  );
  // Nach dem Abhaken: kurz anbieten, es zurückzunehmen
  const announce = useRef<{ id: string; timer: number } | null>(null);
  const flushAnnounce = useCallback(() => {
    const a = announce.current;
    if (!a) return;
    window.clearTimeout(a.timer);
    announce.current = null;
    announceDone(a.id);
  }, []);
  const done = useCallback(
    (c: Completion) => {
      commit();
      // Den anderen erst Bescheid geben, wenn es nicht mehr zurückgenommen wird
      flushAnnounce();
      announce.current = { id: c.id, timer: window.setTimeout(flushAnnounce, 5000) };
      setSnack({
        id: c.id,
        title: c.title,
        icon: '✓',
        undo: () => {
          setSnack(null);
          if (announce.current?.id === c.id) {
            window.clearTimeout(announce.current.timer);
            announce.current = null;
          }
          run(() => backend.undoCompletion(c, true));
        },
      });
      window.setTimeout(() => setSnack((cur) => (cur?.id === c.id ? null : cur)), 5000);
    },
    [commit, run, flushAnnounce]
  );
  useEffect(() => {
    // App wird geschlossen oder in den Hintergrund gelegt: nicht mehr warten
    const leave = () => {
      commit();
      flushAnnounce();
    };
    const hide = () => document.visibilityState === 'hidden' && flushAnnounce();
    window.addEventListener('pagehide', leave);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('pagehide', leave);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [commit, flushAnnounce]);

  const loading = (
    <div className="center">
      <Sprite rows={NUDEL} size={96} className="bounce" />
    </div>
  );
  if (userId === undefined) return loading;
  if (userId === null) return <AuthScreen />;
  if (!loaded) return loading;

  const data: Data = hidden.length
    ? {
        ...raw,
        tasks: raw.tasks.filter((t) => !hidden.includes(t.id)),
        items: raw.items.filter((i) => !hidden.includes(i.id)),
      }
    : raw;
  const me = data.profiles.find((p) => p.id === userId);
  if (!me) return <NameScreen onSave={(name) => run(() => backend.saveProfile(userId, name))} />;

  // Laune des Logos: was ich diese Woche schon gemacht habe
  const doneThisWeek = data.completions.filter(
    (c) => c.done_by === me.id && dayDiff(localDay(c.done_at)) >= weekStart(0)
  ).length;
  const mood = doneThisWeek === 0 ? NUDEL_SAD : doneThisWeek < 3 ? NUDEL_OK : NUDEL;
  // Nichts mehr offen: dann hüpft das Logo
  const nothingDue = !data.tasks.some(
    (t) => (t.kind === 'recurring' && dayDiff(t.next_due ?? today()) <= 0) || (t.kind === 'once' && !t.done)
  );
  const openItems = data.items.filter((i) => !i.checked).length;

  return (
    <div className="app">
      <header>
        <div className="brand">
          <Sprite rows={mood} size={40} className={nothingDue ? 'hop' : ''} />
          <h1>Gute Nudel</h1>
        </div>
        <button className="avabtn" onClick={() => setSettings(true)} aria-label="Einstellungen">
          <Avatar p={who(me.id)} />
        </button>
      </header>

      <main>
        {tab === 'tasks' && <Tasks data={data} me={me} run={run} celebrate={celebrate} remove={remove} done={done} />}
        {tab === 'shop' && <Shopping data={data} me={me} run={run} remove={remove} />}
        {tab === 'log' && <History data={data} me={me} run={run} />}
      </main>

      <nav>
        <TabButton id="tasks" tab={tab} setTab={setTab} icon={ICON_TASKS} label="Aufgaben" />
        <TabButton id="shop" tab={tab} setTab={setTab} icon={ICON_SHOP} label="Einkauf" badge={openItems} />
        <TabButton id="log" tab={tab} setTab={setTab} icon={ICON_LOG} label="Verlauf" />
      </nav>

      {settings && <Settings me={me} person={who(me.id)} run={run} onClose={() => setSettings(false)} />}
      {toast && <div className="toast">{toast}</div>}
      {snack && (
        <div className="toast undo" key={snack.id} role="status">
          <span>
            {snack.icon} {snack.title}
          </span>
          <button onClick={snack.undo}>Rückgängig</button>
        </div>
      )}
      {cheer && <Cheer key={cheer.key} x={cheer.x} y={cheer.y} />}
    </div>
  );
}

function TabButton(p: {
  id: Tab;
  tab: Tab;
  setTab: (t: Tab) => void;
  icon: string[];
  label: string;
  badge?: number;
}) {
  return (
    <button className={p.tab === p.id ? 'active' : ''} onClick={() => p.setTab(p.id)} aria-label={p.label}>
      <Sprite rows={p.icon} size={30} />
      {!!p.badge && <span className="badge">{p.badge}</span>}
    </button>
  );
}

// ---------- Aufgaben ----------

function useLongPress(fn: () => void) {
  const timer = useRef<number>();
  const fired = useRef(false);
  const stop = () => window.clearTimeout(timer.current);
  return {
    fired,
    handlers: {
      onPointerDown: () => {
        fired.current = false;
        timer.current = window.setTimeout(() => {
          fired.current = true;
          fn();
        }, 450);
      },
      onPointerUp: stop,
      onPointerLeave: stop,
      onPointerCancel: stop,
      onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault(),
    },
  };
}

/** Vorlage: Tippen = als offene Aufgabe eintragen, lange drücken = Details */
function QuickChip({ t, onDone, onOpen }: { t: Task; onDone: () => void; onOpen: () => void }) {
  const lp = useLongPress(onOpen);
  return (
    <button className="quick" {...lp.handlers} onClick={() => !lp.fired.current && onDone()}>
      {t.title}
    </button>
  );
}

function Tasks({
  data,
  me,
  run,
  celebrate,
  remove,
  done,
}: {
  data: Data;
  me: Profile;
  run: Run;
  celebrate: (x: number, y: number) => void;
  remove: Remove;
  done: (c: Completion) => void;
}) {
  const who = useProfiles(data);
  const [adding, setAdding] = useState(false);
  const [openId, setOpen] = useState<string | null>(null);
  const open = data.tasks.find((t) => t.id === openId) ?? null;

  const last = useMemo(() => {
    const m = new Map<string, Completion>();
    for (const c of data.completions) if (c.task_id && !m.has(c.task_id)) m.set(c.task_id, c);
    return m;
  }, [data.completions]);

  const recurring = data.tasks
    .filter((t) => t.kind === 'recurring')
    .sort((a, b) => (a.next_due ?? '').localeCompare(b.next_due ?? ''));
  const due = recurring.filter((t) => dayDiff(t.next_due ?? today()) <= 0);
  const later = recurring.filter((t) => dayDiff(t.next_due ?? today()) > 0);
  const once = data.tasks.filter((t) => t.kind === 'once' && !t.done);
  const anytime = data.tasks.filter((t) => t.kind === 'anytime');
  const now = [...due, ...once];
  // Mit mehreren Personen: erst meine, dann freie zum Nehmen, dann die der anderen
  const shared = data.profiles.length > 1;
  const groups = [
    { id: me.id, tasks: now.filter((t) => t.assignee === me.id) },
    { id: null, tasks: now.filter((t) => !t.assignee) },
    ...data.profiles
      .filter((p) => p.id !== me.id)
      .map((p) => ({ id: p.id as string | null, tasks: now.filter((t) => t.assignee === p.id) })),
  ].filter((g) => g.tasks.length > 0);
  const take = (t: Task) => run(() => backend.updateTask(t.id, { assignee: me.id }));

  const complete = (t: Task, at: { clientX: number; clientY: number }) => {
    celebrate(at.clientX, at.clientY);
    run(async () => done(await backend.completeTask(t, me.id, data.profiles)));
  };

  const row = (t: Task, grouped = false) => {
    const diff = t.kind === 'recurring' && t.next_due ? dayDiff(t.next_due) : 0;
    return (
      <li key={t.id}>
        <button className="check" onClick={(e) => complete(t, e)} aria-label={`${t.title} erledigen`} />
        <button className="title" onClick={() => setOpen(t.id)}>
          {t.title}
          {t.note && <small>{t.note}</small>}
        </button>
        {!grouped && t.assignee && <Avatar p={who(t.assignee)} small />}
        {grouped && !t.assignee && (
          <button className="take" onClick={() => take(t)} aria-label={`${t.title} nehmen`}>
            Nehmen
          </button>
        )}
        {diff < 0 && (
          <span className="due late" aria-label="überfällig">
            !
          </span>
        )}
        {diff > 0 && <span className="due">{diff === 1 ? 'morgen' : `${diff} Tage`}</span>}
      </li>
    );
  };

  const l = open && last.get(open.id);

  // Flexible Planung: Fälligkeit tageweise verschieben oder einmal aussetzen
  const dueDiff = open?.next_due ? dayDiff(open.next_due) : 0;
  const dueLabel =
    dueDiff < 0 ? 'überfällig' : dueDiff === 0 ? 'heute' : dueDiff === 1 ? 'morgen' : `${dueDiff} Tage`;
  const move = (n: number) => {
    if (open) run(() => backend.updateTask(open.id, { next_due: addDays(Math.max(dueDiff, 0) + n) }));
  };
  const skip = () => {
    if (!open) return;
    run(() => backend.updateTask(open.id, { next_due: addDays(open.interval_days ?? 7) }));
    setOpen(null);
  };

  return (
    <>
      {!shared && now.length > 0 && <ul className="list">{now.map((t) => row(t))}</ul>}

      {shared &&
        groups.map((g) => (
          <section className="group" key={g.id ?? 'frei'}>
            <div className="personhead">
              {g.id ? <Avatar p={who(g.id)} small /> : <span className="ava small free" />}
              {g.id ? who(g.id).name : 'Frei'}
            </div>
            <ul className="list">{g.tasks.map((t) => row(t, true))}</ul>
          </section>
        ))}

      {later.length > 0 && <ul className="list later">{later.map((t) => row(t))}</ul>}

      <button
        className={`fab ${data.tasks.length === 0 ? 'pulse' : ''}`}
        onClick={() => setAdding(true)}
        aria-label="Neue Aufgabe"
      >
        +
      </button>

      {adding && (
        <AddTask
          data={data}
          me={me}
          run={run}
          presets={anytime}
          onOpen={(id) => {
            setAdding(false);
            setOpen(id);
          }}
          onClose={() => setAdding(false)}
        />
      )}

      {open && (
        <Sheet onClose={() => setOpen(null)}>
          <h2>{open.title}</h2>
          <NoteField key={open.id} value={open.note} onSave={(note) => run(() => backend.updateTask(open.id, { note }))} />
          <div className="meta">
            {l && (
              <span className="lastdone">
                <Avatar p={who(l.done_by)} small /> {shortDate(l.done_at)}
              </span>
            )}
          </div>
          {open.kind === 'recurring' && (
            <>
              <div className="stepper">
                <button className="btn round" disabled={dueDiff <= 0} aria-label="Einen Tag früher" onClick={() => move(-1)}>
                  −
                </button>
                <span>{dueLabel}</span>
                <button className="btn round" aria-label="Einen Tag später" onClick={() => move(1)}>
                  +
                </button>
                <button className="btn" onClick={skip}>
                  Überspringen
                </button>
              </div>
              <Rhythm
                value={open.interval_days ?? 7}
                onChange={(d) => run(() => backend.updateTask(open.id, { interval_days: d }))}
              />
            </>
          )}
          {open.kind !== 'anytime' && (
            <Assign
              data={data}
              meId={me.id}
              assignee={open.assignee}
              rotate={open.rotate}
              canRotate={open.kind === 'recurring'}
              onChange={(assignee, rotate) => run(() => backend.updateTask(open.id, { assignee, rotate }))}
            />
          )}
          <div className="rowbtns">
            <button
              className="btn danger"
              onClick={() => {
                remove({ kind: 'task', id: open.id, title: open.title });
                setOpen(null);
              }}
            >
              Löschen
            </button>
            <button
              className="btn primary"
              onClick={(e) => {
                complete(open, e);
                setOpen(null);
              }}
            >
              Erledigt
            </button>
          </div>
        </Sheet>
      )}
    </>
  );
}

/** Rhythmus wählen: erst die Einheit, dann der Abstand */
function Rhythm({ value, onChange }: { value: number; onChange: (days: number) => void }) {
  const [unit, n] = splitInterval(value);
  const each = UNITS.find((u) => u[0] === unit)![2];
  return (
    <>
      <div className="segment" role="group" aria-label="Einheit">
        {UNITS.map(([d, label]) => (
          <button
            type="button"
            key={d}
            className={unit === d ? 'active' : ''}
            aria-pressed={unit === d}
            onClick={() => onChange(d * Math.min(n, 3))}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="segment" role="group" aria-label="Abstand">
        {[1, 2, 3].map((k) => (
          <button type="button" key={k} className={n === k ? 'active' : ''} aria-pressed={n === k} onClick={() => onChange(unit * k)}>
            {k === 1 ? each : `alle ${k}`}
          </button>
        ))}
      </div>
    </>
  );
}

/** Wer ist dran? Person antippen = fest zugewiesen, ↻ = reihum. */
function Assign(p: {
  data: Data;
  meId: string;
  assignee: string | null;
  rotate: boolean;
  canRotate: boolean;
  onChange: (assignee: string | null, rotate: boolean) => void;
}) {
  const who = useProfiles(p.data);
  if (p.data.profiles.length < 2) return null;
  return (
    <div className="people">
      {p.data.profiles.map((x) => {
        const on = p.assignee === x.id;
        return (
          <button
            type="button"
            key={x.id}
            className={on ? 'active' : ''}
            aria-pressed={on}
            aria-label={x.name}
            onClick={() => p.onChange(on ? null : x.id, on ? false : p.rotate)}
          >
            <Avatar p={who(x.id)} />
            <span>{x.name}</span>
          </button>
        );
      })}
      {p.canRotate && (
        <button
          type="button"
          className={`rot ${p.rotate ? 'active' : ''}`}
          aria-pressed={p.rotate}
          onClick={() => p.onChange(p.assignee ?? p.meId, !p.rotate)}
        >
          <b>↻</b> Abwechselnd
        </button>
      )}
    </div>
  );
}

function AddTask({
  data,
  me,
  run,
  presets,
  onOpen,
  onClose,
}: {
  data: Data;
  me: Profile;
  run: Run;
  presets: Task[];
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  // Vorlage antippen: als offene Aufgabe in die Liste legen (nicht doppelt)
  const pick = (t: Task) => {
    if (!data.tasks.some((x) => x.kind === 'once' && !x.done && x.title === t.title))
      run(() => backend.addTask({ title: t.title, kind: 'once', interval_days: null, assignee: null, rotate: false }));
    onClose();
  };
  // Schritt für Schritt: was + Art -> (wie oft) -> (wer)
  const [step, setStep] = useState<'what' | 'often' | 'who'>('what');
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<Kind>('once');
  const [interval, setIntervalDays] = useState(7);
  const [assignee, setAssignee] = useState<string | null>(null);
  const [rotate, setRotate] = useState(false);
  const t = title.trim();
  const hasPeople = data.profiles.length > 1;

  const create = (k: Kind) => {
    run(() =>
      backend.addTask({
        title: t,
        kind: k,
        interval_days: k === 'recurring' ? interval : null,
        assignee,
        rotate: k === 'recurring' && rotate,
      })
    );
    onClose();
  };
  // Art antippen heißt zugleich „weiter"
  const choose = (k: Kind) => {
    if (!t) return;
    setKind(k);
    if (k === 'recurring') setStep('often');
    else if (hasPeople) setStep('who');
    else create(k);
  };
  const next = () => {
    if (step === 'what') choose('once');
    else if (step === 'often' && hasPeople) setStep('who');
    else create(kind);
  };
  const back = () => setStep(step === 'who' && kind === 'recurring' ? 'often' : 'what');

  return (
    <Sheet onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          next();
        }}
      >
        {step !== 'what' && (
          <div className="stephead">
            <button type="button" className="btn round" aria-label="Zurück" onClick={back}>
              ‹
            </button>
            <h2>{t}</h2>
          </div>
        )}

        {step === 'what' && (
          <>
            <input autoFocus={presets.length === 0} placeholder="Was?" aria-label="Aufgabe" value={title} onChange={(e) => setTitle(e.target.value)} />
            {presets.length > 0 && (
              <div className="quicks">
                {presets.map((p) => (
                  <QuickChip key={p.id} t={p} onDone={() => pick(p)} onOpen={() => onOpen(p.id)} />
                ))}
              </div>
            )}
            <div className="rowbtns">
              <button type="button" className="btn primary" disabled={!t} onClick={() => choose('once')}>
                Einmal
              </button>
              <button type="button" className="btn" disabled={!t} onClick={() => choose('recurring')}>
                Regelmäßig
              </button>
            </div>
          </>
        )}

        {step === 'often' && (
          <>
            <Rhythm value={interval} onChange={setIntervalDays} />
            <button className="btn primary wide">{hasPeople ? 'Weiter' : 'OK'}</button>
          </>
        )}

        {step === 'who' && (
          <>
            <Assign
              data={data}
              meId={me.id}
              assignee={assignee}
              rotate={kind === 'recurring' && rotate}
              canRotate={kind === 'recurring'}
              onChange={(a, r) => {
                setAssignee(a);
                setRotate(r);
              }}
            />
            <button className="btn primary wide">OK</button>
          </>
        )}
      </form>
    </Sheet>
  );
}

// ---------- Einkauf ----------

function Shopping({ data, me, run, remove }: { data: Data; me: Profile; run: Run; remove: Remove }) {
  const who = useProfiles(data);
  const [title, setTitle] = useState('');
  const [forUser, setForUser] = useState<string | null>(null);
  const [detailId, setDetail] = useState<string | null>(null);
  const detail = data.items.find((i) => i.id === detailId) ?? null;
  // Meine Artikel zuerst, dann die für alle, dann die der anderen
  const rank = (f: string | null) => (f === me.id ? 0 : f ? 2 : 1);
  const open = data.items.filter((i) => !i.checked).sort((a, b) => rank(a.for_user) - rank(b.for_user));
  const checked = data.items.filter((i) => i.checked);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = title.trim();
    if (!t) return;
    run(() => backend.addItem(t, me.id, forUser));
    setTitle('');
  };

  return (
    <>
      <form className="addrow" onSubmit={submit}>
        <input placeholder="Was fehlt?" aria-label="Neuer Artikel" value={title} onChange={(e) => setTitle(e.target.value)} />
        <button className="btn primary round" disabled={!title.trim()} aria-label="Hinzufügen">
          +
        </button>
      </form>

      {data.profiles.length > 1 && title.trim() && (
        <div className="people" role="group" aria-label="Für wen">
          {data.profiles.map((p) => (
            <button
              type="button"
              key={p.id}
              className={forUser === p.id ? 'active' : ''}
              aria-pressed={forUser === p.id}
              onClick={() => setForUser(forUser === p.id ? null : p.id)}
            >
              <Avatar p={who(p.id)} />
              <span>{p.name}</span>
            </button>
          ))}
        </div>
      )}

      {open.length > 0 && (
        <ul className="list">
          {open.map((i) => (
            <li key={i.id}>
              <button className="check" onClick={() => run(() => backend.toggleItem(i, me.id))} aria-label={`${i.title} abhaken`} />
              <button className="title" onClick={() => setDetail(i.id)}>
                {i.title}
                {i.note && <small>{i.note}</small>}
              </button>
              {i.for_user && <Avatar p={who(i.for_user)} small />}
            </li>
          ))}
        </ul>
      )}

      {checked.length > 0 && (
        <>
          <ul className="list later">
            {checked.map((i) => (
              <li key={i.id} className="checked">
                <button className="check on" onClick={() => run(() => backend.toggleItem(i, me.id))} aria-label={`${i.title} zurücklegen`}>
                  ✓
                </button>
                <span className="title">{i.title}</span>
                <Avatar p={who(i.checked_by)} small />
              </li>
            ))}
          </ul>
          <button className="btn wide" onClick={() => run(() => backend.clearChecked())}>
            Aufräumen
          </button>
        </>
      )}

      {detail && (
        <Sheet onClose={() => setDetail(null)}>
          <h2>{detail.title}</h2>
          <NoteField key={detail.id} value={detail.note} onSave={(note) => run(() => backend.updateItem(detail.id, { note }))} />
          <div className="rowbtns">
            <button
              className="btn danger"
              onClick={() => {
                remove({ kind: 'item', id: detail.id, title: detail.title });
                setDetail(null);
              }}
            >
              Löschen
            </button>
            <button className="btn primary" onClick={() => setDetail(null)}>
              OK
            </button>
          </div>
        </Sheet>
      )}
    </>
  );
}

// ---------- Verlauf: wer hat in der Woche was gemacht ----------

function History({ data, me, run }: { data: Data; me: Profile; run: Run }) {
  const who = useProfiles(data);
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState<Completion | null>(null);
  const from = weekStart(offset);

  // Person -> Aufgabe -> Einträge dieser Woche (neueste zuerst)
  const byPerson = useMemo(() => {
    const m = new Map<string, Map<string, Completion[]>>();
    for (const c of data.completions) {
      const d = dayDiff(localDay(c.done_at));
      if (d < from || d >= from + 7) continue;
      const titles = m.get(c.done_by) ?? new Map<string, Completion[]>();
      titles.set(c.title, [...(titles.get(c.title) ?? []), c]);
      m.set(c.done_by, titles);
    }
    return m;
  }, [data.completions, from]);

  // Was diese Woche noch offen ist
  const todo =
    offset === 0
      ? data.tasks.filter(
          (t) =>
            (t.kind === 'recurring' && dayDiff(t.next_due ?? today()) < from + 7) || (t.kind === 'once' && !t.done)
        )
      : [];

  const fmt = (n: number) =>
    new Date(addDays(from + n) + 'T12:00').toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' });
  const label = offset === 0 ? 'Diese Woche' : offset === -1 ? 'Letzte Woche' : `${fmt(0)} – ${fmt(6)}`;

  return (
    <>
      <div className="weeknav">
        <button className="btn round" aria-label="Woche davor" onClick={() => setOffset(offset - 1)}>
          ‹
        </button>
        <span>{label}</span>
        <button className="btn round" aria-label="Woche danach" disabled={offset === 0} onClick={() => setOffset(offset + 1)}>
          ›
        </button>
      </div>

      {data.profiles.map((p) => {
        const titles = [...(byPerson.get(p.id)?.entries() ?? [])];
        return (
          <section key={p.id}>
            <div className={`personhead ${titles.length ? '' : 'idle'}`}>
              <Avatar p={who(p.id)} />
              <span>{p.name}</span>
            </div>
            {titles.length > 0 && (
              <ul className="list">
                {titles.map(([title, list]) => (
                  <li key={title}>
                    <span className="tick">✓</span>
                    {p.id === me.id ? (
                      <button className="title" onClick={() => setOpen(list[0])}>
                        {title}
                      </button>
                    ) : (
                      <span className="title">{title}</span>
                    )}
                    {list.length > 1 && <span className="due">×{list.length}</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}

      {todo.length > 0 && (
        <ul className="list later" aria-label="Noch offen">
          {todo.map((t) => (
            <li key={t.id}>
              <span className="tick open" />
              <span className="title">{t.title}</span>
              {t.assignee && <Avatar p={who(t.assignee)} small />}
            </li>
          ))}
        </ul>
      )}

      {open && (
        <Sheet onClose={() => setOpen(null)}>
          <h2>{open.title}</h2>
          <div className="meta">
            <span className="due">{shortDate(open.done_at)}</span>
          </div>
          <button
            className="btn danger wide"
            onClick={() => {
              const latest = !data.completions.some((x) => x.task_id === open.task_id && x.done_at > open.done_at);
              run(() => backend.undoCompletion(open, latest));
              setOpen(null);
            }}
          >
            Rückgängig
          </button>
        </Sheet>
      )}
    </>
  );
}

// ---------- Anmeldung, Name, Einstellungen ----------

function AuthScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [signup, setSignup] = useState(false);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setMsg('');
    const { data, error } = signup
      ? await supabase.auth.signUp({ email, password })
      : await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (error) setMsg(error.message);
    else if (signup && !data.session) setMsg('Bitte bestätige die E-Mail, die wir dir geschickt haben, und melde dich dann an.');
  };

  return (
    <form className="center auth" onSubmit={submit}>
      <Sprite rows={NUDEL} size={96} className="bounce" />
      <h1>Gute Nudel</h1>
      <input type="email" autoComplete="email" required placeholder="E-Mail" value={email} onChange={(e) => setEmail(e.target.value)} />
      <input
        type="password"
        autoComplete={signup ? 'new-password' : 'current-password'}
        required
        minLength={6}
        placeholder="Passwort"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <button className="btn primary wide" disabled={busy}>
        {signup ? 'Konto anlegen' : 'Anmelden'}
      </button>
      <button type="button" className="link" onClick={() => setSignup(!signup)}>
        {signup ? 'Schon dabei?' : 'Neu hier?'}
      </button>
      {msg && <p className="note">{msg}</p>}
    </form>
  );
}

function NameScreen({ onSave }: { onSave: (name: string) => void }) {
  const [name, setName] = useState('');
  return (
    <form
      className="center auth"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onSave(name.trim());
      }}
    >
      <Sprite rows={NUDEL} size={96} className="bounce" />
      <h1>Wie heißt du?</h1>
      <input autoFocus placeholder="Dein Name" value={name} onChange={(e) => setName(e.target.value)} />
      <button className="btn primary wide" disabled={!name.trim()}>
        Los
      </button>
    </form>
  );
}

function Settings({ me, person, run, onClose }: { me: Profile; person: Person; run: Run; onClose: () => void }) {
  const [name, setName] = useState(me.name);
  // null = wird noch geprüft
  const [push, setPush] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    pushEnabled().then(setPush, () => setPush(false));
  }, []);
  const togglePush = () => {
    setBusy(true);
    run(async () => {
      try {
        if (push) await disablePush();
        else await enablePush(me.id);
        setPush(!push);
      } finally {
        setBusy(false);
      }
    });
  };
  return (
    <Sheet onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) run(() => backend.saveProfile(me.id, name.trim()));
          onClose();
        }}
      >
        <div className="namerow">
          <Avatar p={{ ...person, name: name || person.name }} />
          <input aria-label="Dein Name" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        {supabase &&
          (pushSupported() ? (
            <button
              type="button"
              className={`btn wide ${push ? 'on' : ''}`}
              aria-pressed={!!push}
              disabled={busy || push === null}
              onClick={togglePush}
            >
              {push ? '🔔 Benachrichtigungen an' : '🔕 Benachrichtigungen aus'}
            </button>
          ) : (
            <p className="hint">🔔 Für Benachrichtigungen die App zum Startbildschirm hinzufügen</p>
          ))}
        <div className="rowbtns">
          {supabase && (
            <button
              type="button"
              className="btn"
              onClick={() =>
                disablePush()
                  .catch(() => {})
                  .then(() => supabase!.auth.signOut())
              }
            >
              Abmelden
            </button>
          )}
          <button className="btn primary">OK</button>
        </div>
      </form>
    </Sheet>
  );
}
