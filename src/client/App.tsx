import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { ApiError, get, session } from './lib/api';
import { StoreProvider, useStore } from './lib/store';
import { navigate, useLocation } from './lib/router';
import { useTheme } from './lib/theme';
import { TaskModalProvider, useTaskModal } from './components/TaskModal';
import { Toasts } from './components/Toasts';
import { Avatar, Icon, Spinner } from './components/ui';
import Welcome from './pages/Welcome';
import Board from './pages/Board';
import TaskList from './pages/TaskList';
import Team from './pages/Team';
import Settings from './pages/Settings';

// Heavier pages (charts, spreadsheet parser) load on demand.
const Dashboard = lazy(() => import('./pages/Dashboard'));
const ImportPage = lazy(() => import('./pages/Import'));

const NAV = [
  { path: '/', label: 'Dashboard', icon: 'dashboard' },
  { path: '/board', label: 'Board', icon: 'board' },
  { path: '/tasks', label: 'All tasks', icon: 'list' },
  { path: '/team', label: 'Team', icon: 'team' },
  { path: '/import', label: 'Import Excel', icon: 'upload' },
  { path: '/settings', label: 'Settings', icon: 'settings' },
];

export default function App() {
  const [username, setUsername] = useState<string | null>(session.key ? session.username : null);
  const [checking, setChecking] = useState(!!session.key);

  // Validate the stored key once (e.g. the database was reset or the key was rotated elsewhere).
  useEffect(() => {
    if (!session.key) return;
    get<{ username: string }>('/session')
      .then((r) => {
        session.rename(r.username);
        setUsername(r.username);
      })
      .catch((e) => {
        if (e instanceof ApiError && e.status === 401) {
          session.clear();
          setUsername(null);
        }
      })
      .finally(() => setChecking(false));
  }, []);

  const signOut = useCallback(() => {
    session.clear();
    setUsername(null);
  }, []);

  if (checking && !username)
    return (
      <div className="flex h-full items-center justify-center text-ink-3">
        <Spinner />
      </div>
    );

  return (
    <>
      {username ? (
        <StoreProvider username={username} onSignOut={signOut} onRename={setUsername}>
          <TaskModalProvider>
            <Shell />
          </TaskModalProvider>
        </StoreProvider>
      ) : (
        <Welcome onSignedIn={setUsername} />
      )}
      <Toasts />
    </>
  );
}

function Shell() {
  const { path } = useLocation();
  const { username, live, online } = useStore();
  const { newTask } = useTaskModal();
  const [theme, setTheme] = useTheme();
  const isBoard = path === '/board';

  useEffect(() => {
    const label = NAV.find((n) => n.path === path)?.label;
    document.title = label ? `${label} · TaskFlow` : 'TaskFlow';
  }, [path]);

  // Keyboard shortcut: "n" creates a task.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === 'n' && !e.metaKey && !e.ctrlKey && !e.altKey && !/INPUT|TEXTAREA|SELECT/.test(t.tagName) && !t.isContentEditable && !document.querySelector('[role=dialog]')) {
        e.preventDefault();
        newTask();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [newTask]);

  const page = (() => {
    switch (path) {
      case '/':
        return <Dashboard />;
      case '/board':
        return <Board />;
      case '/tasks':
        return <TaskList />;
      case '/team':
        return <Team />;
      case '/import':
        return <ImportPage />;
      case '/settings':
        return <Settings />;
      default:
        return (
          <div className="py-20 text-center">
            <p className="font-medium">Page not found</p>
            <button className="btn-outline mt-3" onClick={() => navigate('/')}>
              Go to dashboard
            </button>
          </div>
        );
    }
  })();

  const dark = theme === 'dark' || (theme === 'system' && document.documentElement.classList.contains('dark'));

  return (
    <div className="flex h-full">
      {/* Sidebar (desktop) */}
      <aside className="hidden w-56 shrink-0 flex-col border-r border-line bg-surface md:flex">
        <div className="flex items-center gap-2 px-4 py-4">
          <img src="/favicon.svg" alt="" className="size-7" />
          <span className="font-semibold tracking-tight">TaskFlow</span>
        </div>
        <nav className="flex-1 space-y-0.5 px-2" aria-label="Main">
          {NAV.map((n) => (
            <NavLink key={n.path} {...n} active={path === n.path} />
          ))}
        </nav>
        <div className="border-t border-line p-3">
          <button className="btn-primary mb-3 w-full" onClick={() => newTask()} title="Shortcut: N">
            <Icon name="plus" /> New task
          </button>
          <div className="flex items-center gap-2">
            <Avatar name={username} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{username}</div>
              <div className="flex items-center gap-1 text-[11px] text-ink-3" title={live ? 'Receiving live updates' : 'Reconnecting… changes still sync periodically'}>
                <span className={`size-1.5 rounded-full ${live ? 'bg-st-completed' : 'bg-st-in_progress'}`} />
                {live ? `Live · ${online.length} online` : 'Reconnecting…'}
              </div>
            </div>
            <button className="btn-ghost p-1.5" onClick={() => setTheme(dark ? 'light' : 'dark')} aria-label="Toggle dark mode">
              <Icon name={dark ? 'sun' : 'moon'} />
            </button>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar (mobile) */}
        <header className="flex items-center gap-2 border-b border-line bg-surface px-4 py-2.5 md:hidden">
          <img src="/favicon.svg" alt="" className="size-6" />
          <span className="font-semibold">TaskFlow</span>
          <span className={`ml-1 size-1.5 rounded-full ${live ? 'bg-st-completed' : 'bg-st-in_progress'}`} title={live ? 'Live' : 'Reconnecting'} />
          <button className="btn-ghost ml-auto p-1.5" onClick={() => setTheme(dark ? 'light' : 'dark')} aria-label="Toggle dark mode">
            <Icon name={dark ? 'sun' : 'moon'} />
          </button>
          <button onClick={() => navigate('/settings')} aria-label="Settings">
            <Avatar name={username} />
          </button>
        </header>

        <main className={`min-h-0 flex-1 px-4 pt-4 pb-24 md:px-8 md:pt-6 md:pb-8 ${isBoard ? 'flex flex-col overflow-hidden' : 'overflow-y-auto'}`}>
          <Suspense
            fallback={
              <div className="flex justify-center py-20 text-ink-3">
                <Spinner />
              </div>
            }
          >
            {page}
          </Suspense>
        </main>

        {/* Bottom nav (mobile) */}
        <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden" aria-label="Main">
          {NAV.filter((n) => n.path !== '/settings').map((n) => (
            <button key={n.path} onClick={() => navigate(n.path)} className={`flex flex-col items-center gap-0.5 py-2 text-[10px] ${path === n.path ? 'text-accent' : 'text-ink-3'}`} aria-current={path === n.path ? 'page' : undefined}>
              <Icon name={n.icon} className="size-5" />
              {n.label.replace(' Excel', '')}
            </button>
          ))}
        </nav>
        <button className="btn-primary fixed right-4 bottom-20 z-40 size-12 rounded-full p-0 shadow-lg md:hidden" onClick={() => newTask()} aria-label="New task">
          <Icon name="plus" className="size-6" />
        </button>
      </div>
    </div>
  );
}

function NavLink({ path, label, icon, active }: { path: string; label: string; icon: string; active: boolean }) {
  return (
    <a
      href={path}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        navigate(path);
      }}
      aria-current={active ? 'page' : undefined}
      className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors ${active ? 'bg-accent/10 font-medium text-accent' : 'text-ink-2 hover:bg-black/4 hover:text-ink dark:hover:bg-white/5'}`}
    >
      <Icon name={icon} />
      {label}
    </a>
  );
}
