export const STATUSES = ['todo', 'in_progress', 'in_review', 'done', 'blocked'] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_LABELS: Record<Status, string> = {
  todo: 'To Do',
  in_progress: 'In Progress',
  in_review: 'In Review',
  done: 'Done',
  blocked: 'Blocked',
};

export const PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_LABELS: Record<Priority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  critical: 'Critical',
};
export const PRIORITY_RANK: Record<Priority, number> = { low: 0, medium: 1, high: 2, critical: 3 };

export const USERNAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} ._'-]{0,38}[\p{L}\p{N}.]$|^[\p{L}\p{N}]$/u;

export interface TaskInput {
  title: string;
  description?: string | null;
  status?: Status;
  priority?: Priority;
  assignee?: string | null;
  category?: string | null;
  link?: string | null;
  startDate?: string | null;
  dueDate?: string | null;
}

/** Lightweight client-side username check (the server validates with the same rule). */
export function usernameError(name: string): string | null {
  const n = name.trim();
  if (!n) return 'Username is required';
  if (n.length > 40) return 'Username is too long (max 40)';
  if (!USERNAME_RE.test(n)) return 'Use letters, numbers, spaces, dots, dashes or underscores';
  return null;
}

export interface Task {
  id: number;
  title: string;
  description: string | null;
  status: Status;
  priority: Priority;
  assignee: string | null;
  category: string | null;
  link: string | null;
  startDate: string | null;
  dueDate: string | null;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  version: number;
}

export interface Activity {
  id: number;
  taskId: number;
  actor: string;
  kind: 'created' | 'updated' | 'comment' | 'imported';
  message: string;
  createdAt: string;
}

export interface TeamMember {
  name: string;
  registered: boolean;
  lastSeenAt: string | null;
  assigned: number;
  open: number;
  done: number;
  overdue: number;
}

export interface Stats {
  total: number;
  byStatus: Record<Status, number>;
  byPriority: Record<Priority, number>;
  overdue: number;
  byAssignee: { name: string; total: number; done: number; open: number; overdue: number }[];
  trend: { date: string; created: number; completed: number }[];
  categories: string[];
  assignees: string[];
}

export interface ImportResult {
  created: number;
  skipped: { index: number; title: string; reason: string }[];
  failed: { index: number; title: string; error: string }[];
}

/** Today's date as YYYY-MM-DD in local time. */
export function todayISO(d = new Date()): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export function isOverdue(t: Pick<Task, 'dueDate' | 'status'>, today = todayISO()): boolean {
  return !!t.dueDate && t.status !== 'done' && t.dueDate < today;
}

export function normalizeTitle(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
