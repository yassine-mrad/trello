import { useEffect, useState } from 'react';
import { DONE_STATUS, type TeamMember } from '../../shared/domain';
import { get } from '../lib/api';
import { useStore } from '../lib/store';
import { navigate } from '../lib/router';
import { timeAgo } from '../lib/format';
import { Avatar, EmptyState, PageHeader, Spinner } from '../components/ui';

export default function Team() {
  const { revision, tasks, online, username } = useStore();
  const [members, setMembers] = useState<TeamMember[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    get<{ members: TeamMember[] }>('/team')
      .then((r) => setMembers(r.members))
      .catch((e) => setError(e.message));
  }, [revision, tasks.length]);

  const isOnline = (n: string) => online.some((o) => o.toLowerCase() === n.toLowerCase());
  const unassigned = tasks.filter((t) => !t.assignee && t.status !== DONE_STATUS).length;

  return (
    <div>
      <PageHeader
        title="Team"
        subtitle={`${members?.filter((m) => m.registered).length ?? 0} people signed in to TaskFlow · ${online.length} online now`}
      />
      {error && <p className="mb-4 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
      {!members ? (
        <div className="flex justify-center py-16 text-ink-3">
          <Spinner />
        </div>
      ) : members.length === 0 ? (
        <div className="card">
          <EmptyState icon="team" title="No team members yet" />
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {members.map((m) => {
            const pct = m.assigned ? Math.round((m.done / m.assigned) * 100) : 0;
            return (
              <button key={m.name} className="card p-4 text-left transition hover:border-accent/50" onClick={() => navigate(`/tasks?assignee=${encodeURIComponent(m.name)}`)}>
                <div className="flex items-center gap-3">
                  <span className="relative">
                    <Avatar name={m.name} size="lg" />
                    {isOnline(m.name) && <span className="absolute right-0 bottom-0 size-3 rounded-full border-2 border-surface bg-st-completed" title="Online" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">
                      {m.name} {m.name === username && <span className="text-xs text-ink-3">(you)</span>}
                    </div>
                    <div className="text-xs text-ink-3">
                      {isOnline(m.name) ? 'Online now' : m.registered ? (m.lastSeenAt ? `Active ${timeAgo(m.lastSeenAt)}` : 'Member') : 'Named on tasks (not signed in yet)'}
                    </div>
                  </div>
                </div>
                <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
                  <Stat label="Open" value={m.open} />
                  <Stat label="Done" value={m.done} />
                  <Stat label="Overdue" value={m.overdue} tone={m.overdue ? 'text-danger' : ''} />
                </dl>
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-black/5 dark:bg-white/10" role="img" aria-label={`${pct}% of assigned tasks done`}>
                  <div className="h-full rounded-full bg-st-completed" style={{ width: `${pct}%` }} />
                </div>
                <div className="mt-1 text-right text-[11px] text-ink-3">{m.assigned ? `${pct}% of ${m.assigned} done` : 'No tasks assigned'}</div>
              </button>
            );
          })}
          {unassigned > 0 && (
            <button className="card border-dashed p-4 text-left hover:border-accent/50" onClick={() => navigate('/tasks?assignee=__none__')}>
              <div className="font-medium">Unassigned</div>
              <div className="mt-1 text-sm text-ink-2">{unassigned} open tasks have no assignee yet.</div>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, tone = '' }: { label: string; value: number; tone?: string }) {
  return (
    <div className="rounded-lg bg-canvas py-2">
      <dd className={`text-lg font-semibold tabular-nums ${tone}`}>{value}</dd>
      <dt className="text-[11px] text-ink-3">{label}</dt>
    </div>
  );
}
