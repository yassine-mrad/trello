import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Task, TaskInput, TeamMember } from '../../shared/domain';
import { ApiError, del, get, patch, post, session, setUnauthorizedHandler } from './api';
import { toast } from '../components/Toasts';

interface Store {
  username: string;
  tasks: Task[];
  loaded: boolean;
  /** Increments on every server-side change (anyone's). Pages use it to refetch derived data. */
  revision: number;
  online: string[];
  live: boolean;
  /** Names usable as assignees: registered users + names already used on tasks. */
  people: string[];
  categories: string[];
  refresh(): Promise<void>;
  createTask(input: TaskInput): Promise<Task>;
  updateTask(id: number, changes: Partial<TaskInput> & { version?: number }): Promise<Task>;
  moveTask(id: number, status: Task['status']): Promise<void>;
  deleteTask(id: number): Promise<void>;
  setUsername(name: string): void;
  signOut(): void;
}

const Ctx = createContext<Store | null>(null);

export function useStore() {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore outside provider');
  return s;
}

export function StoreProvider({ username, onSignOut, onRename, children }: { username: string; onSignOut(): void; onRename(n: string): void; children: ReactNode }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [revision, setRevision] = useState(0);
  const [online, setOnline] = useState<string[]>([]);
  const [live, setLive] = useState(false);
  const pending = useRef(0);
  const skipped = useRef(false);

  useEffect(() => setUnauthorizedHandler(onSignOut), [onSignOut]);

  const refresh = useCallback(async () => {
    try {
      const [t, tm] = await Promise.all([get<Task[]>('/tasks'), get<{ members: TeamMember[]; online: string[] }>('/team')]);
      setTasks(t);
      setTeam(tm.members);
      setOnline(tm.online);
      setLoaded(true);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) toast.error((e as Error).message);
    }
  }, []);

  // Initial load + live updates via Server-Sent Events, with polling as a fallback.
  useEffect(() => {
    void refresh();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleRefresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        // Don't clobber an in-flight optimistic change; it will refetch when done.
        if (pending.current === 0) void refresh();
        else skipped.current = true;
        setRevision((r) => r + 1);
      }, 150);
    };
    const es = new EventSource(`/api/events?key=${encodeURIComponent(session.key ?? '')}`);
    es.addEventListener('open', () => setLive(true));
    es.addEventListener('error', () => setLive(false));
    es.addEventListener('changed', scheduleRefresh);
    es.addEventListener('presence', (e) => setOnline(JSON.parse((e as MessageEvent).data).online));
    const poll = setInterval(() => {
      if (es.readyState !== EventSource.OPEN && document.visibilityState === 'visible') scheduleRefresh();
    }, 30_000);
    const onFocus = () => document.visibilityState === 'visible' && scheduleRefresh();
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      es.close();
      clearInterval(poll);
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [refresh]);

  const upsert = (t: Task) => setTasks((all) => (all.some((x) => x.id === t.id) ? all.map((x) => (x.id === t.id ? t : x)) : [t, ...all]));

  const track = async <T,>(p: Promise<T>) => {
    pending.current++;
    try {
      return await p;
    } finally {
      pending.current--;
      if (pending.current === 0 && skipped.current) {
        skipped.current = false;
        void refresh();
      }
    }
  };

  const store = useMemo<Store>(() => {
    const names = new Map<string, string>();
    for (const m of team) names.set(m.name.toLowerCase(), m.name);
    for (const t of tasks) if (t.assignee && !names.has(t.assignee.toLowerCase())) names.set(t.assignee.toLowerCase(), t.assignee);
    if (!names.has(username.toLowerCase())) names.set(username.toLowerCase(), username);
    const categories = [...new Set(tasks.map((t) => t.category).filter((c): c is string => !!c))].sort((a, b) => a.localeCompare(b));
    return {
      username,
      tasks,
      loaded,
      revision,
      online,
      live,
      people: [...names.values()].sort((a, b) => a.localeCompare(b)),
      categories,
      refresh,
      async createTask(input) {
        const t = await track(post<Task>('/tasks', input));
        upsert(t);
        return t;
      },
      async updateTask(id, changes) {
        const t = await track(patch<Task>(`/tasks/${id}`, changes));
        upsert(t);
        return t;
      },
      async moveTask(id, status) {
        const before = tasks.find((t) => t.id === id);
        if (!before || before.status === status) return;
        setTasks((all) => all.map((t) => (t.id === id ? { ...t, status } : t))); // optimistic
        try {
          upsert(await track(patch<Task>(`/tasks/${id}`, { status })));
        } catch (e) {
          setTasks((all) => all.map((t) => (t.id === id ? before : t)));
          toast.error((e as Error).message);
          void refresh();
        }
      },
      async deleteTask(id) {
        await track(del(`/tasks/${id}`));
        setTasks((all) => all.filter((t) => t.id !== id));
      },
      setUsername: onRename,
      signOut: onSignOut,
    };
  }, [tasks, team, loaded, revision, online, live, username, refresh, onRename, onSignOut]);

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}
