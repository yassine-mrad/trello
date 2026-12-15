import { useState, type FormEvent } from 'react';
import { usernameError } from '../../shared/domain';
import { ApiError, post, session } from '../lib/api';
import { Spinner } from '../components/ui';

export default function Welcome({ onSignedIn }: { onSignedIn(username: string): void }) {
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [needsKey, setNeedsKey] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const invalid = usernameError(name);
    if (invalid) return setError(invalid);
    const parsed = { data: name.trim() };
    setBusy(true);
    try {
      const r = await post<{ username: string; key: string }>('/session', { username: parsed.data, key: key.trim() || undefined });
      session.save(r.username, r.key);
      onSignedIn(r.username);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'USERNAME_TAKEN') setNeedsKey(true);
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-full items-center justify-center p-4">
      <div className="animate-in w-full max-w-sm">
        <div className="mb-6 flex items-center gap-2">
          <img src="/favicon.svg" alt="" className="size-9" />
          <span className="text-xl font-semibold tracking-tight">TaskFlow</span>
        </div>
        <form onSubmit={submit} className="card p-6 shadow-sm">
          <h1 className="text-lg font-semibold">Welcome 👋</h1>
          <p className="mt-1 text-sm text-ink-2">Enter your name to join your team’s board. No account or email needed.</p>
          <label className="mt-5 block">
            <span className="label">Your username</span>
            <input
              autoFocus
              className="input"
              value={name}
              maxLength={40}
              autoComplete="username"
              placeholder="e.g. sara.k"
              onChange={(e) => {
                setName(e.target.value);
                setNeedsKey(false);
                setError(null);
              }}
            />
          </label>
          {needsKey && (
            <label className="mt-3 block">
              <span className="label">Personal key for this name</span>
              <input className="input font-mono text-xs" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Found in Settings on your other device" autoComplete="off" />
            </label>
          )}
          {error && (
            <p role="alert" className="mt-3 text-sm text-st-blocked">
              {error}
            </p>
          )}
          <button className="btn-primary mt-5 w-full" disabled={busy || !name.trim()}>
            {busy && <Spinner />} {needsKey ? 'Sign in with key' : 'Continue'}
          </button>
        </form>
        <p className="mt-4 text-center text-xs text-ink-3">Simple name-based access for internal teams — not secure authentication.</p>
      </div>
    </div>
  );
}
