import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// ---------- Typen ----------

/** recurring = wiederkehrend, once = einmalig, anytime = spontan/jederzeit abhakbar */
export type Kind = 'recurring' | 'once' | 'anytime';

export interface Profile {
  id: string;
  name: string;
}
export interface Task {
  id: string;
  title: string;
  kind: Kind;
  interval_days: number | null;
  next_due: string | null; // YYYY-MM-DD
  done: boolean;
  /** wer dran ist; null = egal wer */
  assignee: string | null;
  /** nach dem Erledigen ist die nächste Person dran */
  rotate: boolean;
  /** was man beachten muss */
  note: string | null;
  /** wer die Aufgabe angelegt hat; nur diese Person darf zuweisen und löschen (null = alle) */
  created_by: string | null;
  created_at: string;
}
export interface Completion {
  id: string;
  task_id: string | null;
  title: string;
  done_by: string;
  done_at: string;
  /** Stand der Aufgabe vor dem Abhaken, damit sich das Abhaken zurücknehmen lässt */
  prev_due: string | null;
  prev_assignee: string | null;
}
export interface Item {
  id: string;
  title: string;
  added_by: string;
  /** für wen der Artikel ist; null = für alle */
  for_user: string | null;
  note: string | null;
  checked: boolean;
  checked_by: string | null;
  checked_at: string | null;
  created_at: string;
}
export interface Data {
  profiles: Profile[];
  tasks: Task[];
  completions: Completion[];
  items: Item[];
}
export interface NewTask {
  title: string;
  kind: Kind;
  interval_days: number | null;
  assignee: string | null;
  rotate: boolean;
}
export type TaskPatch = Partial<Pick<Task, 'assignee' | 'rotate' | 'next_due' | 'interval_days' | 'note'>>;

/** Wer ist nach dem Erledigen dran? Bei Rotation die Person nach der, die es gemacht hat. */
export const nextAssignee = (t: Task, doneBy: string, profiles: Profile[]) => {
  if (!t.rotate || profiles.length < 2) return t.assignee;
  const i = profiles.findIndex((p) => p.id === doneBy);
  return profiles[(i + 1) % profiles.length].id;
};

export interface Backend {
  load(): Promise<Data>;
  onChange(cb: () => void): () => void;
  saveProfile(id: string, name: string): Promise<void>;
  /** gibt die Kennung der neuen Aufgabe zurück */
  addTask(t: NewTask): Promise<string>;
  completeTask(t: Task, userId: string, profiles: Profile[]): Promise<Completion>;
  updateTask(id: string, patch: TaskPatch): Promise<void>;
  deleteTask(id: string): Promise<void>;
  /** restore: die Aufgabe auf den Stand vor dem Abhaken zurücksetzen (nur bei der letzten Erledigung sinnvoll) */
  undoCompletion(c: Completion, restore: boolean): Promise<void>;
  addItem(title: string, userId: string, forUser: string | null): Promise<void>;
  toggleItem(i: Item, userId: string): Promise<void>;
  updateItem(id: string, patch: { note: string | null }): Promise<void>;
  deleteItem(id: string): Promise<void>;
  clearChecked(): Promise<void>;
}

// ---------- Datum ----------

const pad = (n: number) => String(n).padStart(2, '0');
export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => ymd(new Date());
export const addDays = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return ymd(d);
};

// ---------- Supabase ----------

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
export const supabase: SupabaseClient | null = url && key ? createClient(url, key) : null;

function cloudBackend(sb: SupabaseClient): Backend {
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((f) => f());
  const ok = async <T>(p: PromiseLike<{ data: T; error: { message: string } | null }>) => {
    const { data, error } = await p;
    if (error) throw new Error(error.message);
    return data;
  };
  // Echtzeit: jede Änderung der anderen Person löst ein Neuladen aus
  sb.channel('db').on('postgres_changes', { event: '*', schema: 'public' }, notify).subscribe();

  return {
    async load() {
      const [profiles, tasks, completions, items] = await Promise.all([
        ok(sb.from('profiles').select('*').order('created_at')),
        ok(sb.from('tasks').select('*').order('created_at')),
        ok(sb.from('completions').select('*').order('done_at', { ascending: false }).limit(300)),
        ok(sb.from('shopping_items').select('*').order('created_at')),
      ]);
      return {
        profiles: (profiles ?? []) as Profile[],
        tasks: (tasks ?? []) as Task[],
        completions: (completions ?? []) as Completion[],
        items: (items ?? []) as Item[],
      };
    },
    onChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    async saveProfile(id, name) {
      await ok(sb.from('profiles').upsert({ id, name }));
      notify();
    },
    async addTask(t) {
      const row = await ok(
        sb
          .from('tasks')
          .insert({ ...t, next_due: t.kind === 'recurring' ? today() : null })
          .select('id')
          .single()
      );
      notify();
      return (row as { id: string }).id;
    },
    async completeTask(t, userId, profiles) {
      const c = await ok(
        sb
          .from('completions')
          .insert({
            task_id: t.id,
            title: t.title,
            done_by: userId,
            prev_due: t.kind === 'recurring' ? t.next_due : null,
            prev_assignee: t.assignee,
          })
          .select()
          .single()
      );
      if (t.kind === 'recurring')
        await ok(
          sb
            .from('tasks')
            .update({ next_due: addDays(t.interval_days ?? 7), assignee: nextAssignee(t, userId, profiles) })
            .eq('id', t.id)
        );
      if (t.kind === 'once') await ok(sb.from('tasks').update({ done: true }).eq('id', t.id));
      notify();
      return c as Completion;
    },
    async updateTask(id, patch) {
      await ok(sb.from('tasks').update(patch).eq('id', id));
      notify();
    },
    async deleteTask(id) {
      await ok(sb.from('tasks').delete().eq('id', id));
      notify();
    },
    async undoCompletion(c, restore) {
      await ok(sb.from('completions').delete().eq('id', c.id));
      if (c.task_id) {
        await ok(sb.from('tasks').update({ done: false }).eq('id', c.task_id).eq('kind', 'once'));
        if (restore)
          await ok(
            sb
              .from('tasks')
              .update(c.prev_due ? { next_due: c.prev_due, assignee: c.prev_assignee } : { next_due: today() })
              .eq('id', c.task_id)
              .eq('kind', 'recurring')
          );
      }
      notify();
    },
    async addItem(title, userId, forUser) {
      await ok(sb.from('shopping_items').insert({ title, added_by: userId, for_user: forUser }));
      notify();
    },
    async toggleItem(i, userId) {
      const checked = !i.checked;
      await ok(
        sb
          .from('shopping_items')
          .update({
            checked,
            checked_by: checked ? userId : null,
            checked_at: checked ? new Date().toISOString() : null,
          })
          .eq('id', i.id)
      );
      notify();
    },
    async updateItem(id, patch) {
      await ok(sb.from('shopping_items').update(patch).eq('id', id));
      notify();
    },
    async deleteItem(id) {
      await ok(sb.from('shopping_items').delete().eq('id', id));
      notify();
    },
    async clearChecked() {
      await ok(sb.from('shopping_items').delete().eq('checked', true));
      notify();
    },
  };
}

// ---------- Lokaler Testmodus (ohne Supabase, nur dieses Gerät) ----------

export const LOCAL_USER = 'local';
const LS_KEY = 'gute-nudel-data';

function localBackend(): Backend {
  const listeners = new Set<() => void>();
  const read = (): Data => {
    try {
      const d = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
      if (d) {
        // ältere lokale Daten kennen die Zuweisung noch nicht
        d.tasks = d.tasks.map((t: Task) => ({
          ...t,
          assignee: t.assignee ?? null,
          rotate: t.rotate ?? false,
          note: t.note ?? null,
          created_by: t.created_by ?? null,
        }));
        d.items = d.items.map((i: Item) => ({ ...i, for_user: i.for_user ?? null, note: i.note ?? null }));
        return d;
      }
    } catch {
      /* kaputte Daten ignorieren */
    }
    return { profiles: [], tasks: [], completions: [], items: [] };
  };
  const change = async (fn: (d: Data) => void) => {
    const d = read();
    fn(d);
    localStorage.setItem(LS_KEY, JSON.stringify(d));
    listeners.forEach((f) => f());
  };
  const id = () => crypto.randomUUID();
  const now = () => new Date().toISOString();

  return {
    async load() {
      const d = read();
      d.completions.sort((a, b) => b.done_at.localeCompare(a.done_at));
      return d;
    },
    onChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    saveProfile: (pid, name) =>
      change((d) => {
        d.profiles = [...d.profiles.filter((p) => p.id !== pid), { id: pid, name }];
      }),
    addTask: async (t) => {
      const tid = id();
      await change((d) => {
        d.tasks.push({
          ...t,
          id: tid,
          next_due: t.kind === 'recurring' ? today() : null,
          done: false,
          note: null,
          created_by: LOCAL_USER,
          created_at: now(),
        });
      });
      return tid;
    },
    completeTask: async (t, userId) => {
      const c: Completion = {
        id: id(),
        task_id: t.id,
        title: t.title,
        done_by: userId,
        done_at: now(),
        prev_due: t.kind === 'recurring' ? t.next_due : null,
        prev_assignee: t.assignee,
      };
      await change((d) => {
        d.completions.push(c);
        const task = d.tasks.find((x) => x.id === t.id);
        if (!task) return;
        if (task.kind === 'recurring') {
          task.next_due = addDays(task.interval_days ?? 7);
          task.assignee = nextAssignee(task, userId, d.profiles);
        }
        if (task.kind === 'once') task.done = true;
      });
      return c;
    },
    updateTask: (tid, patch) =>
      change((d) => {
        const task = d.tasks.find((x) => x.id === tid);
        if (task) Object.assign(task, patch);
      }),
    deleteTask: (tid) =>
      change((d) => {
        d.tasks = d.tasks.filter((t) => t.id !== tid);
      }),
    undoCompletion: (c, restore) =>
      change((d) => {
        d.completions = d.completions.filter((x) => x.id !== c.id);
        const task = d.tasks.find((x) => x.id === c.task_id);
        if (task?.kind === 'once') task.done = false;
        if (task?.kind === 'recurring' && restore) {
          task.next_due = c.prev_due ?? today();
          if (c.prev_due) task.assignee = c.prev_assignee;
        }
      }),
    addItem: (title, userId, forUser) =>
      change((d) => {
        d.items.push({
          id: id(),
          title,
          added_by: userId,
          for_user: forUser,
          note: null,
          checked: false,
          checked_by: null,
          checked_at: null,
          created_at: now(),
        });
      }),
    toggleItem: (i, userId) =>
      change((d) => {
        const item = d.items.find((x) => x.id === i.id);
        if (!item) return;
        item.checked = !item.checked;
        item.checked_by = item.checked ? userId : null;
        item.checked_at = item.checked ? now() : null;
      }),
    updateItem: (iid, patch) =>
      change((d) => {
        const item = d.items.find((x) => x.id === iid);
        if (item) Object.assign(item, patch);
      }),
    deleteItem: (iid) =>
      change((d) => {
        d.items = d.items.filter((x) => x.id !== iid);
      }),
    clearChecked: () =>
      change((d) => {
        d.items = d.items.filter((x) => !x.checked);
      }),
  };
}

export const backend: Backend = supabase ? cloudBackend(supabase) : localBackend();
