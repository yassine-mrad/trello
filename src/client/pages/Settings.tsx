import { useState, type FormEvent } from 'react';
import { usernameError } from '../../shared/domain';
import { ApiError, patch, post, session } from '../lib/api';
import { useStore } from '../lib/store';
import { useTheme, type Theme } from '../lib/theme';
import { ConfirmDialog, Icon, PageHeader } from '../components/ui';
import { toast } from '../components/Toasts';

export default function Settings() {
  const { username, setUsername, signOut } = useStore();
  const [theme, setTheme] = useTheme();
  const [name, setName] = useState(username);
  const [nameError, setNameError] = useState<string | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [key, setKey] = useState(session.key ?? '');
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [confirmOut, setConfirmOut] = useState(false);
  const [admin, setAdmin] = useState({ username: '', adminKey: '' });

  async function rename(e: FormEvent) {
    e.preventDefault();
    setNameError(null);
    const invalid = usernameError(name);
    if (invalid) return setNameError(invalid);
    const parsed = { data: name.trim() };
    try {
      const r = await patch<{ username: string }>('/session', { username: parsed.data });
      session.rename(r.username);
      setUsername(r.username);
      toast.success(`You are now “${r.username}”. Your tasks were updated.`);
    } catch (err) {
      setNameError((err as Error).message);
    }
  }

  async function rotate() {
    try {
      const r = await post<{ username: string; key: string }>('/session/rotate');
      session.save(r.username, r.key);
      setKey(r.key);
      setShowKey(true);
      toast.success('New key created. Other devices are signed out.');
    } catch (err) {
      toast.error((err as Error).message);
    }
    setConfirmRotate(false);
  }

  async function release(e: FormEvent) {
    e.preventDefault();
    try {
      await post('/admin/release-user', admin);
      toast.success(`“${admin.username}” can be claimed again.`);
      setAdmin({ username: '', adminKey: '' });
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed');
    }
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(key);
      toast.success('Key copied');
    } catch {
      setShowKey(true);
    }
  };

  return (
    <div className="max-w-2xl space-y-4">
      <PageHeader title="Settings" />

      <section className="card p-5">
        <h2 className="font-semibold">Your name</h2>
        <p className="mt-0.5 text-sm text-ink-2">Shown on tasks you create, update or are assigned to. Renaming updates existing tasks too.</p>
        <form onSubmit={rename} className="mt-3 flex gap-2">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} aria-label="Username" />
          <button className="btn-primary shrink-0" disabled={name.trim() === username}>
            Rename
          </button>
        </form>
        {nameError && <p className="mt-2 text-sm text-st-blocked">{nameError}</p>}
      </section>

      <section className="card p-5">
        <h2 className="font-semibold">Personal key</h2>
        <p className="mt-0.5 text-sm text-ink-2">
          Your name is reserved for you with this key. To use TaskFlow as <b>{username}</b> on another device or browser, enter this key when signing in. Keep it private.
        </p>
        <div className="mt-3 flex gap-2">
          <input className="input font-mono text-xs" readOnly value={showKey ? key : '•'.repeat(32)} aria-label="Personal key" onFocus={(e) => showKey && e.target.select()} />
          <button className="btn-outline shrink-0" onClick={() => setShowKey((s) => !s)}>
            {showKey ? 'Hide' : 'Show'}
          </button>
          <button className="btn-outline shrink-0" onClick={copy} aria-label="Copy key">
            <Icon name="copy" />
          </button>
        </div>
        <button className="btn-ghost mt-2 px-0 text-xs" onClick={() => setConfirmRotate(true)}>
          Generate a new key…
        </button>
      </section>

      <section className="card p-5">
        <h2 className="font-semibold">Appearance</h2>
        <div className="mt-3 inline-flex rounded-lg border border-line p-0.5">
          {(['light', 'dark', 'system'] as Theme[]).map((t) => (
            <button key={t} onClick={() => setTheme(t)} className={`rounded-md px-3 py-1.5 text-sm capitalize ${theme === t ? 'bg-accent text-white' : 'text-ink-2 hover:text-ink'}`} aria-pressed={theme === t}>
              {t}
            </button>
          ))}
        </div>
      </section>

      <section className="card p-5">
        <h2 className="font-semibold">Sign out of this device</h2>
        <p className="mt-0.5 text-sm text-ink-2">Copy your personal key first if you want to come back as {username}.</p>
        <button className="btn-outline mt-3" onClick={() => setConfirmOut(true)}>
          Sign out
        </button>
      </section>

      <section className="card p-5">
        <h2 className="font-semibold">About access &amp; security</h2>
        <p className="mt-1 text-sm text-ink-2">
          TaskFlow uses a username plus a personal key stored in your browser. This prevents casual impersonation inside a trusted team, but it is <b>not</b> secure
          authentication: anyone with the URL can create a new name and see and edit all tasks. Don’t store confidential information here, and keep the URL internal.
        </p>
      </section>

      <details className="card p-5">
        <summary className="cursor-pointer font-semibold">Administration</summary>
        <p className="mt-2 text-sm text-ink-2">If someone lost their personal key, an admin can release their name so they can claim it again. Requires the server’s ADMIN_KEY.</p>
        <form onSubmit={release} className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <input className="input" placeholder="Username to release" value={admin.username} onChange={(e) => setAdmin((a) => ({ ...a, username: e.target.value }))} required />
          <input className="input" type="password" placeholder="Admin key" autoComplete="off" value={admin.adminKey} onChange={(e) => setAdmin((a) => ({ ...a, adminKey: e.target.value }))} required />
          <button className="btn-outline">Release name</button>
        </form>
      </details>

      <ConfirmDialog
        open={confirmRotate}
        title="Generate a new personal key?"
        message="Your current key stops working immediately; other devices signed in as you will be signed out."
        confirmLabel="Generate new key"
        onConfirm={rotate}
        onCancel={() => setConfirmRotate(false)}
      />
      <ConfirmDialog
        open={confirmOut}
        title="Sign out?"
        message={<>Without your personal key you won’t be able to sign back in as “{username}” on this device.</>}
        confirmLabel="Sign out"
        onConfirm={signOut}
        onCancel={() => setConfirmOut(false)}
      />
    </div>
  );
}
