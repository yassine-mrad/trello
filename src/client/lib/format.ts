import { todayISO } from '../../shared/domain';

const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const dateFmtYear = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const dateTimeFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Formats a YYYY-MM-DD date. */
export function fmtDay(d: string | null) {
  if (!d) return '';
  const date = new Date(d + 'T00:00:00');
  return (date.getFullYear() === new Date().getFullYear() ? dateFmt : dateFmtYear).format(date);
}

export const fmtDateTime = (iso: string) => dateTimeFmt.format(new Date(iso));

export function timeAgo(iso: string) {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} d ago`;
  return fmtDateTime(iso);
}

export function dueInfo(due: string | null, done: boolean) {
  if (!due) return null;
  const today = todayISO();
  const days = Math.round((new Date(due + 'T00:00:00').getTime() - new Date(today + 'T00:00:00').getTime()) / 86400000);
  if (done) return { label: fmtDay(due), tone: 'muted' as const };
  if (days < 0) return { label: `${fmtDay(due)} · ${-days}d overdue`, tone: 'overdue' as const };
  if (days === 0) return { label: 'Due today', tone: 'soon' as const };
  if (days === 1) return { label: 'Due tomorrow', tone: 'soon' as const };
  return { label: fmtDay(due), tone: days <= 3 ? ('soon' as const) : ('muted' as const) };
}

export function initials(name: string) {
  const parts = name.replace(/[._-]+/g, ' ').trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?';
}

/** Stable color for a person's avatar (decorative; the name is always shown alongside or in a tooltip). */
const AVATAR = ['#257de0', '#e0602a', '#00977a', '#b07c00', '#d94f8a', '#1d8a30', '#6a4ce2', '#d23c3d'];
export function avatarColor(name: string) {
  let h = 0;
  for (const c of name.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR[h % AVATAR.length];
}
