import { useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { DONE_STATUS, PRIORITIES, PRIORITY_LABELS, STATUSES, STATUS_LABELS, type Stats, todayISO } from '../../shared/domain';
import { get } from '../lib/api';
import { useStore } from '../lib/store';
import { navigate } from '../lib/router';
import { fmtDay } from '../lib/format';
import { EmptyState, Icon, PageHeader, Spinner, StatusDot } from '../components/ui';

const UNASSIGNED = '__unassigned__';
const statusColor = (s: string) => `var(--color-st-${s})`;
/** Ordinal single-hue ramp for priority (low -> critical), light and dark steps. */
const PRIORITY_RAMP = { light: ['#84b9f3', '#338ced', '#1b64be', '#0e3d7e'], dark: ['#1757ac', '#257de0', '#6aabf1', '#b6d5f8'] };

function useDark() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  useEffect(() => {
    const o = new MutationObserver(() => setDark(document.documentElement.classList.contains('dark')));
    o.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => o.disconnect();
  }, []);
  return dark;
}

function shift(day: string, n: number) {
  const d = new Date(day + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return todayISO(d);
}

const RANGES = { '7': 'Last 7 days', '30': 'Last 30 days', '90': 'Last 90 days', all: 'All time', custom: 'Custom range' } as const;

export default function Dashboard() {
  const { revision, tasks } = useStore();
  const dark = useDark();
  const [range, setRange] = useState<keyof typeof RANGES>('all');
  const [from, setFrom] = useState(shift(todayISO(), -29));
  const [to, setTo] = useState(todayISO());
  const [assignee, setAssignee] = useState('');
  const [category, setCategory] = useState('');
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);

  const params = useMemo(() => {
    const p = new URLSearchParams({ today: todayISO() });
    if (range === 'custom') {
      if (from) p.set('from', from);
      if (to) p.set('to', to);
    } else if (range !== 'all') {
      p.set('from', shift(todayISO(), -(Number(range) - 1)));
      p.set('to', todayISO());
    }
    if (assignee) p.set('assignee', assignee);
    if (category) p.set('category', category);
    return p.toString();
  }, [range, from, to, assignee, category]);

  useEffect(() => {
    let cancelled = false;
    get<Stats>(`/stats?${params}`)
      .then((s) => !cancelled && (setStats(s), setError(null)))
      .catch((e) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [params, revision, tasks.length]);

  const tick = dark ? '#9c9c9c' : '#666666';
  const grid = dark ? '#2c2c30' : '#ececef';
  const tooltip = {
    contentStyle: { background: dark ? '#26262a' : '#fff', border: `1px solid ${grid}`, borderRadius: 8, fontSize: 12, color: dark ? '#efefef' : '#191919' },
    labelStyle: { fontWeight: 600, marginBottom: 2 },
    cursor: { fill: dark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)' },
  };

  const s = stats;
  const done = s?.byStatus[DONE_STATUS] ?? 0;
  const pct = s && s.total ? Math.round((done / s.total) * 100) : 0;
  const statusData = s ? STATUSES.map((k) => ({ key: k, name: STATUS_LABELS[k], value: s.byStatus[k] })).filter((d) => d.value > 0) : [];
  const ramp = dark ? PRIORITY_RAMP.dark : PRIORITY_RAMP.light;
  const prioData = s ? PRIORITIES.map((p, i) => ({ name: PRIORITY_LABELS[p], value: s.byPriority[p], fill: ramp[i] })) : [];
  const assigneeData = s?.byAssignee.slice(0, 12).map((a) => ({ name: a.name, Open: a.open, Completed: a.done, Overdue: a.overdue })) ?? [];
  const trendData = s?.trend.map((d) => ({ ...d, label: fmtDay(d.date) })) ?? [];

  const tiles: { label: string; value: number; status?: string; onClick?(): void; tone?: string }[] = s
    ? [
        { label: 'Total tasks', value: s.total, onClick: () => navigate('/tasks') },
        ...STATUSES.map((k) => ({ label: STATUS_LABELS[k], value: s.byStatus[k], status: k, onClick: () => navigate(`/tasks?status=${k}`) })),
        { label: 'Overdue', value: s.overdue, tone: s.overdue ? 'text-danger' : '', onClick: () => navigate('/tasks?due=overdue') },
      ]
    : [];

  return (
    <div>
      <PageHeader title="Dashboard" subtitle="Live statistics from the shared task database" />

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <select className="input w-auto py-1.5" value={range} onChange={(e) => setRange(e.target.value as keyof typeof RANGES)} aria-label="Date range (task creation date)">
          {Object.entries(RANGES).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        {range === 'custom' && (
          <>
            <input type="date" className="input w-auto py-1.5" value={from} max={to} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
            <span className="text-ink-3">→</span>
            <input type="date" className="input w-auto py-1.5" value={to} min={from} onChange={(e) => setTo(e.target.value)} aria-label="To" />
          </>
        )}
        <select className="input w-auto max-w-48 py-1.5" value={assignee} onChange={(e) => setAssignee(e.target.value)} aria-label="Assignee">
          <option value="">All assignees</option>
          <option value={UNASSIGNED}>Unassigned</option>
          {s?.assignees.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
        <select className="input w-auto max-w-56 py-1.5" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Module">
          <option value="">All modules</option>
          {s?.categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        {range !== 'all' && <span className="text-xs text-ink-3">Range applies to task creation date</span>}
      </div>

      {error && <p className="mb-4 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
      {!s ? (
        <div className="flex justify-center py-20 text-ink-3">
          <Spinner />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-9">
            {tiles.map((t) => (
              <button key={t.label} onClick={t.onClick} className="card p-3 text-left transition hover:border-accent/50">
                <div className="flex items-center gap-1.5 text-xs text-ink-2">
                  {t.status && <StatusDot status={t.status as never} />}
                  {t.label === 'Overdue' && <Icon name="alert" className="size-3.5 text-danger" />}
                  {t.label}
                </div>
                <div className={`mt-1 text-2xl font-semibold tabular-nums ${t.tone ?? ''}`}>{t.value}</div>
              </button>
            ))}
          </div>

          {s.total === 0 ? (
            <div className="card mt-4">
              <EmptyState icon="dashboard" title="No tasks in this selection">
                Create tasks or import a spreadsheet — the charts fill in automatically.
              </EmptyState>
            </div>
          ) : (
            <div className="mt-4 grid gap-4 lg:grid-cols-3">
              <Panel title="Completion" subtitle={`${done} of ${s.total} tasks completed`}>
                <div className="flex h-full flex-col justify-center gap-4 py-2">
                  <div className="text-5xl font-semibold tabular-nums">
                    {pct}
                    <span className="text-2xl text-ink-2">%</span>
                  </div>
                  <div className="flex h-3 w-full gap-[2px] overflow-hidden rounded-full" role="img" aria-label={`Status breakdown: ${statusData.map((d) => `${d.name} ${d.value}`).join(', ')}`}>
                    {statusData.map((d) => (
                      <div key={d.key} title={`${d.name}: ${d.value}`} style={{ flexGrow: d.value, background: statusColor(d.key) }} />
                    ))}
                  </div>
                  <ul className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                    {STATUSES.map((k) => (
                      <li key={k} className="flex items-center gap-1.5 text-ink-2">
                        <StatusDot status={k} /> {STATUS_LABELS[k]} <span className="ml-auto font-medium text-ink tabular-nums">{s.byStatus[k]}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </Panel>

              <Panel title="Tasks by status">
                <div className="relative h-56">
                  <ResponsiveContainer>
                    <PieChart>
                      <Pie data={statusData} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="92%" paddingAngle={statusData.length > 1 ? 2 : 0} stroke={dark ? '#1f1f22' : '#fff'} strokeWidth={2} isAnimationActive={false}>
                        {statusData.map((d) => (
                          <Cell key={d.key} fill={statusColor(d.key)} />
                        ))}
                      </Pie>
                      <Tooltip {...tooltip} formatter={(v, n) => [`${v} (${Math.round((Number(v) / s.total) * 100)}%)`, n]} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-2xl font-semibold tabular-nums">{s.total}</span>
                    <span className="text-xs text-ink-3">tasks</span>
                  </div>
                </div>
              </Panel>

              <Panel title="Tasks by priority">
                <div className="h-56">
                  <ResponsiveContainer>
                    <BarChart data={prioData} margin={{ top: 16, right: 8, left: -20, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke={grid} />
                      <XAxis dataKey="name" tick={{ fill: tick, fontSize: 12 }} axisLine={false} tickLine={false} />
                      <YAxis allowDecimals={false} tick={{ fill: tick, fontSize: 11 }} axisLine={false} tickLine={false} />
                      <Tooltip {...tooltip} formatter={(v) => [v, 'Tasks']} />
                      <Bar dataKey="value" radius={[4, 4, 0, 0]} maxBarSize={44} isAnimationActive={false} label={{ position: 'top', fill: tick, fontSize: 11 }}>
                        {prioData.map((d) => (
                          <Cell key={d.name} fill={d.fill} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Panel>

              <Panel title="Tasks by assignee" subtitle={s.byAssignee.length > 12 ? `Top 12 of ${s.byAssignee.length}` : undefined} className="lg:col-span-2">
                <div style={{ height: Math.max(180, assigneeData.length * 34 + 50) }}>
                  <ResponsiveContainer>
                    <BarChart data={assigneeData} layout="vertical" margin={{ top: 0, right: 16, left: 0, bottom: 0 }} barCategoryGap={8}>
                      <CartesianGrid horizontal={false} stroke={grid} />
                      <XAxis type="number" allowDecimals={false} tick={{ fill: tick, fontSize: 11 }} axisLine={false} tickLine={false} />
                      <YAxis type="category" dataKey="name" width={130} tick={{ fill: tick, fontSize: 12 }} axisLine={false} tickLine={false} />
                      <Tooltip {...tooltip} />
                      <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: tick }} />
                      <Bar dataKey="Open" stackId="a" fill="var(--color-st-new)" stroke={dark ? '#1f1f22' : '#fff'} strokeWidth={1} isAnimationActive={false} />
                      <Bar dataKey="Completed" stackId="a" fill="var(--color-st-completed)" stroke={dark ? '#1f1f22' : '#fff'} strokeWidth={1} radius={[0, 4, 4, 0]} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Panel>

              <Panel title="Workload" subtitle="Open and overdue per person">
                <ul className="scroll-thin max-h-72 divide-y divide-line overflow-y-auto text-sm">
                  {s.byAssignee.map((a) => (
                    <li key={a.name} className="flex items-center gap-2 py-2">
                      <span className="min-w-0 flex-1 truncate">{a.name}</span>
                      <span className="text-xs text-ink-3 tabular-nums">{a.open} open</span>
                      {a.overdue > 0 && <span className="chip bg-danger/12 text-danger">{a.overdue} overdue</span>}
                    </li>
                  ))}
                </ul>
              </Panel>

              <Panel title="Created vs. completed" subtitle={`Per day, ${fmtDay(s.trend[0]?.date ?? null)} – ${fmtDay(s.trend.at(-1)?.date ?? null)}`} className="lg:col-span-3">
                <div className="h-64">
                  <ResponsiveContainer>
                    <LineChart data={trendData} margin={{ top: 8, right: 16, left: -20, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke={grid} />
                      <XAxis dataKey="label" tick={{ fill: tick, fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={24} />
                      <YAxis allowDecimals={false} tick={{ fill: tick, fontSize: 11 }} axisLine={false} tickLine={false} />
                      <Tooltip {...tooltip} cursor={{ stroke: tick, strokeDasharray: '3 3' }} />
                      <Legend iconType="plainline" wrapperStyle={{ fontSize: 12, color: tick }} />
                      <Line type="monotone" dataKey="created" name="Created" stroke="var(--color-st-new)" strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
                      <Line type="monotone" dataKey="completed" name="Completed" stroke="var(--color-st-completed)" strokeWidth={2} strokeDasharray="5 3" dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </Panel>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Panel({ title, subtitle, children, className = '' }: { title: string; subtitle?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`card flex flex-col p-4 ${className}`}>
      <header className="mb-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        {subtitle && <p className="text-xs text-ink-3">{subtitle}</p>}
      </header>
      <div className="min-h-0 flex-1">{children}</div>
    </section>
  );
}
