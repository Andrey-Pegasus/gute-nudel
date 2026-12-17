import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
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
const INTERVALS: [number, string][] = [
  [1, 'täglich'],
  [2, 'alle 2 Tage'],
  [7, 'wöchentlich'],
  [14, 'alle 2 Wochen'],
  [30, 'monatlich'],
];

const dayDiff = (date: string) => Math.round((Date.parse(date) - Date.parse(today())) / 864e5);
const localDay = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const dayLabel = (day: string) => {
  const diff = dayDiff(day);
  if (diff === 0) return 'Heute';
  if (diff === -1) return 'Gestern';
  return new Date(day + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' });
};
const timeLabel = (iso: string) =>
  new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
const shortDate = (iso: string) => {
  const diff = dayDiff(localDay(iso));
  if (diff === 0) return 'heute';
  if (diff === -1) return 'gestern';
  return new Date(iso).toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' });
};

type Tab = 'tasks' | 'shop' | 'log';
type Run = (fn: () => Promise<void>) => void;
type Person = { name: string; color: string };

// ---------- Pixel-Grafiken (eigene Zeichnungen, ein Zeichen = ein Pixel) ----------

const PAL: Record<string, string> = {
  k: 'var(--ink)',
  y: '#ffd23f',
  w: '#fffaf0',
  p: '#ff9aa2',
  g: '#7ed06a',
  n: '#e9b168',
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

function Avatar({ p, small }: { p: Person; small?: boolean }) {
  return (
    <span className={`ava ${small ? 'small' : ''}`} style={{ background: p.color }} title={p.name}>
      {p.name.slice(0, 1).toUpperCase()}
    </span>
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
  const [data, setData] = useState<Data>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<Tab>('tasks');
  const [toast, setToast] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  const who = useProfiles(data);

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

  const loading = (
    <div className="center">
      <Sprite rows={NUDEL} size={96} className="bounce" />
    </div>
  );
  if (userId === undefined) return loading;
  if (userId === null) return <AuthScreen />;
  if (!loaded) return loading;

  const me = data.profiles.find((p) => p.id === userId);
  if (!me) return <NameScreen onSave={(name) => run(() => backend.saveProfile(userId, name))} />;

  const openItems = data.items.filter((i) => !i.checked).length;

  return (
    <div className="app">
      <header>
        <div className="brand">
          <Sprite rows={NUDEL} size={40} />
          <h1>Gute Nudel</h1>
        </div>
        <button className="avabtn" onClick={() => setSettings(true)} aria-label="Einstellungen">
          <Avatar p={who(me.id)} />
        </button>
      </header>

      <main>
        {tab === 'tasks' && <Tasks data={data} me={me} run={run} say={say} />}
        {tab === 'shop' && <Shopping data={data} me={me} run={run} />}
        {tab === 'log' && <History data={data} me={me} run={run} />}
      </main>

      <nav>
        <TabButton id="tasks" tab={tab} setTab={setTab} icon={ICON_TASKS} label="Aufgaben" />
        <TabButton id="shop" tab={tab} setTab={setTab} icon={ICON_SHOP} label="Einkauf" badge={openItems} />
        <TabButton id="log" tab={tab} setTab={setTab} icon={ICON_LOG} label="Verlauf" />
      </nav>

      {settings && <Settings me={me} person={who(me.id)} run={run} onClose={() => setSettings(false)} />}
      {toast && <div className="toast">{toast}</div>}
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

/** Spontane Aufgabe: Tippen = erledigt, lange drücken = Details */
function QuickChip({ t, onDone, onOpen }: { t: Task; onDone: () => void; onOpen: () => void }) {
  const lp = useLongPress(onOpen);
  return (
    <button className="quick" {...lp.handlers} onClick={() => !lp.fired.current && onDone()}>
      {t.title}
    </button>
  );
}

function Tasks({ data, me, run, say }: { data: Data; me: Profile; run: Run; say: (m: string) => void }) {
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
  // Meine Aufgaben zuerst, dann freie, dann die der anderen
  const rank = (t: Task) => (t.assignee === me.id ? 0 : t.assignee ? 2 : 1);
  const now = [...due, ...once].sort((a, b) => rank(a) - rank(b));

  const complete = (t: Task) =>
    run(async () => {
      await backend.completeTask(t, me.id, data.profiles);
      say(`✓ ${t.title}`);
    });

  const row = (t: Task) => {
    const diff = t.kind === 'recurring' && t.next_due ? dayDiff(t.next_due) : 0;
    return (
      <li key={t.id}>
        <button className="check" onClick={() => complete(t)} aria-label={`${t.title} erledigen`} />
        <button className="title" onClick={() => setOpen(t.id)}>
          {t.title}
        </button>
        {t.assignee && <Avatar p={who(t.assignee)} small />}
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
      {anytime.length > 0 && (
        <div className="quicks">
          {anytime.map((t) => (
            <QuickChip key={t.id} t={t} onDone={() => complete(t)} onOpen={() => setOpen(t.id)} />
          ))}
        </div>
      )}

      {now.length > 0 && <ul className="list">{now.map(row)}</ul>}

      {now.length === 0 && (
        <div className="happy">
          <Sprite rows={NUDEL} size={120} className="bounce" />
        </div>
      )}

      {later.length > 0 && <ul className="list later">{later.map(row)}</ul>}

      <button
        className={`fab ${data.tasks.length === 0 ? 'pulse' : ''}`}
        onClick={() => setAdding(true)}
        aria-label="Neue Aufgabe"
      >
        +
      </button>

      {adding && <AddTask data={data} me={me} run={run} onClose={() => setAdding(false)} />}

      {open && (
        <Sheet onClose={() => setOpen(null)}>
          <h2>{open.title}</h2>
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
              <div className="segment wrap">
                {INTERVALS.map(([d, label]) => (
                  <button
                    type="button"
                    key={d}
                    className={open.interval_days === d ? 'active' : ''}
                    aria-pressed={open.interval_days === d}
                    onClick={() => run(() => backend.updateTask(open.id, { interval_days: d }))}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </>
          )}
          <Effort value={open.effort} onChange={(effort) => run(() => backend.updateTask(open.id, { effort }))} />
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
                run(() => backend.deleteTask(open.id));
                setOpen(null);
              }}
            >
              Löschen
            </button>
            <button
              className="btn primary"
              onClick={() => {
                complete(open);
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

/** Aufwand in Sternen: zählt im Fairness-Überblick */
function Effort({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <div className="segment" role="group" aria-label="Aufwand">
      {[1, 2, 3].map((n) => (
        <button
          type="button"
          key={n}
          className={value === n ? 'active' : ''}
          aria-pressed={value === n}
          aria-label={`Aufwand ${n}`}
          onClick={() => onChange(n)}
        >
          {'★'.repeat(n)}
        </button>
      ))}
    </div>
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
          aria-label="Abwechselnd"
          onClick={() => p.onChange(p.assignee ?? p.meId, !p.rotate)}
        >
          ↻
        </button>
      )}
    </div>
  );
}

function AddTask({ data, me, run, onClose }: { data: Data; me: Profile; run: Run; onClose: () => void }) {
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<Kind>('recurring');
  const [interval, setIntervalDays] = useState(7);
  const [assignee, setAssignee] = useState<string | null>(null);
  const [rotate, setRotate] = useState(false);
  const [effort, setEffort] = useState(1);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = title.trim();
    if (!t) return;
    run(() =>
      backend.addTask({
        title: t,
        kind,
        interval_days: kind === 'recurring' ? interval : null,
        assignee: kind === 'anytime' ? null : assignee,
        rotate: kind === 'recurring' && rotate,
        effort,
      })
    );
    onClose();
  };

  return (
    <Sheet onClose={onClose}>
      <form onSubmit={submit}>
        <input autoFocus placeholder="Was?" aria-label="Aufgabe" value={title} onChange={(e) => setTitle(e.target.value)} />
        <div className="segment">
          {(
            [
              ['recurring', 'Regelmäßig'],
              ['once', 'Einmal'],
              ['anytime', 'Spontan'],
            ] as [Kind, string][]
          ).map(([k, label]) => (
            <button type="button" key={k} className={kind === k ? 'active' : ''} onClick={() => setKind(k)}>
              {label}
            </button>
          ))}
        </div>
        {kind === 'recurring' && (
          <div className="segment wrap">
            {INTERVALS.map(([d, label]) => (
              <button type="button" key={d} className={interval === d ? 'active' : ''} onClick={() => setIntervalDays(d)}>
                {label}
              </button>
            ))}
          </div>
        )}
        <Effort value={effort} onChange={setEffort} />
        {kind !== 'anytime' && (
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
        )}
        <button className="btn primary wide" disabled={!title.trim()}>
          OK
        </button>
      </form>
    </Sheet>
  );
}

// ---------- Einkauf ----------

function Shopping({ data, me, run }: { data: Data; me: Profile; run: Run }) {
  const who = useProfiles(data);
  const [title, setTitle] = useState('');
  const open = data.items.filter((i) => !i.checked);
  const checked = data.items.filter((i) => i.checked);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = title.trim();
    if (!t) return;
    run(() => backend.addItem(t, me.id));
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

      {open.length > 0 && (
        <ul className="list">
          {open.map((i) => (
            <li key={i.id}>
              <button className="check" onClick={() => run(() => backend.toggleItem(i, me.id))} aria-label={`${i.title} abhaken`} />
              <span className="title">{i.title}</span>
              <Avatar p={who(i.added_by)} small />
            </li>
          ))}
        </ul>
      )}

      {data.items.length === 0 && (
        <div className="happy">
          <Sprite rows={NUDEL} size={120} className="bounce" />
        </div>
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
    </>
  );
}

// ---------- Verlauf ----------

function History({ data, me, run }: { data: Data; me: Profile; run: Run }) {
  const who = useProfiles(data);
  const [filter, setFilter] = useState<string | null>(null);
  const [open, setOpen] = useState<Completion | null>(null);

  // Fairness: Sterne je Person in den letzten 30 Tagen
  const scores = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of data.completions)
      if (dayDiff(localDay(c.done_at)) > -30) m.set(c.done_by, (m.get(c.done_by) ?? 0) + c.effort);
    return m;
  }, [data.completions]);
  const total = [...scores.values()].reduce((a, b) => a + b, 0);

  const days = useMemo(() => {
    const groups = new Map<string, Completion[]>();
    for (const c of data.completions) {
      if (filter && c.done_by !== filter) continue;
      const day = localDay(c.done_at);
      groups.set(day, [...(groups.get(day) ?? []), c]);
    }
    return [...groups.entries()];
  }, [data.completions, filter]);

  return (
    <>
      {data.profiles.length > 1 && total > 0 && (
        <div className="balance" role="img" aria-label="Verteilung der letzten 30 Tage">
          {data.profiles.map((p) => (
            <span key={p.id} style={{ flexGrow: scores.get(p.id) ?? 0, background: who(p.id).color }} />
          ))}
        </div>
      )}

      {data.profiles.length > 1 && (
        <div className="people">
          {data.profiles.map((p) => (
            <button
              key={p.id}
              className={filter === p.id ? 'active' : ''}
              onClick={() => setFilter(filter === p.id ? null : p.id)}
              aria-label={`Nur ${p.name}`}
              aria-pressed={filter === p.id}
            >
              <Avatar p={who(p.id)} />
              <span>★ {scores.get(p.id) ?? 0}</span>
            </button>
          ))}
        </div>
      )}

      {days.length === 0 && (
        <div className="happy">
          <Sprite rows={NUDEL} size={120} className="bounce" />
        </div>
      )}

      {days.map(([day, list]) => (
        <section key={day}>
          <h2>{dayLabel(day)}</h2>
          <ul className="list">
            {list.map((c) => (
              <li key={c.id}>
                <span className="time">{timeLabel(c.done_at)}</span>
                {c.done_by === me.id ? (
                  <button className="title" onClick={() => setOpen(c)}>
                    {c.title}
                  </button>
                ) : (
                  <span className="title">{c.title}</span>
                )}
                <Avatar p={who(c.done_by)} small />
              </li>
            ))}
          </ul>
        </section>
      ))}

      {open && (
        <Sheet onClose={() => setOpen(null)}>
          <h2>{open.title}</h2>
          <div className="meta">
            <span className="due">
              {shortDate(open.done_at)}, {timeLabel(open.done_at)}
            </span>
          </div>
          <button
            className="btn danger wide"
            onClick={() => {
              run(() => backend.undoCompletion(open));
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
        <div className="rowbtns">
          {supabase && (
            <button type="button" className="btn" onClick={() => supabase!.auth.signOut()}>
              Abmelden
            </button>
          )}
          <button className="btn primary">OK</button>
        </div>
      </form>
    </Sheet>
  );
}
