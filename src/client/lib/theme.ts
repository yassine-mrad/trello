import { useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark' | 'system';
const mq = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();
let current: Theme = (localStorage.getItem('tf.theme') as Theme) || 'system';

function apply() {
  const dark = current === 'dark' || (current === 'system' && mq.matches);
  document.documentElement.classList.toggle('dark', dark);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#161618' : '#f7f7f8');
}
mq.addEventListener('change', apply);
apply();

export function setTheme(t: Theme) {
  current = t;
  localStorage.setItem('tf.theme', t);
  apply();
  listeners.forEach((l) => l());
}

export const isDark = () => document.documentElement.classList.contains('dark');

export function useTheme() {
  const theme = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
  return [theme, setTheme] as const;
}
