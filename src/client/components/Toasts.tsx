import { useEffect, useState } from 'react';

type Toast = { id: number; kind: 'success' | 'error' | 'info'; text: string };
let next = 1;
const subs = new Set<(t: Toast[]) => void>();
let list: Toast[] = [];
const set = (l: Toast[]) => {
  list = l;
  subs.forEach((s) => s(list));
};
function push(kind: Toast['kind'], text: string) {
  const id = next++;
  set([...list.slice(-3), { id, kind, text }]);
  setTimeout(() => set(list.filter((t) => t.id !== id)), kind === 'error' ? 7000 : 3500);
}

export const toast = {
  success: (t: string) => push('success', t),
  error: (t: string) => push('error', t),
  info: (t: string) => push('info', t),
};

export function Toasts() {
  const [items, setItems] = useState(list);
  useEffect(() => {
    subs.add(setItems);
    return () => void subs.delete(setItems);
  }, []);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6" aria-live="polite">
      {items.map((t) => (
        <div
          key={t.id}
          role={t.kind === 'error' ? 'alert' : 'status'}
          className={`animate-in pointer-events-auto flex max-w-md items-start gap-2 rounded-lg px-4 py-2.5 text-sm shadow-lg ${
            t.kind === 'error' ? 'bg-st-blocked text-white' : 'bg-ink text-canvas'
          }`}
        >
          <span aria-hidden>{t.kind === 'error' ? '⚠' : t.kind === 'success' ? '✓' : 'ℹ'}</span>
          <span>{t.text}</span>
          <button className="ml-2 opacity-70 hover:opacity-100" onClick={() => set(list.filter((x) => x.id !== t.id))} aria-label="Dismiss">
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
