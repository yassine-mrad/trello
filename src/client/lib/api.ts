const KEY = 'tf.key';
const USER = 'tf.user';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const session = {
  get key() {
    return localStorage.getItem(KEY);
  },
  get username() {
    return localStorage.getItem(USER);
  },
  save(username: string, key: string) {
    localStorage.setItem(USER, username);
    localStorage.setItem(KEY, key);
  },
  rename(username: string) {
    localStorage.setItem(USER, username);
  },
  clear() {
    localStorage.removeItem(KEY);
    localStorage.removeItem(USER);
  },
};

let onUnauthorized: (() => void) | null = null;
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch('/api' + path, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(session.key ? { authorization: `Bearer ${session.key}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check your connection — the server may also be waking up (up to a minute on free hosting).');
  }
  const text = await res.text();
  let data: { error?: string; code?: string; details?: unknown } | null = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON (e.g. proxy error page) */
  }
  if (!res.ok) {
    if (res.status === 401 && path !== '/session') onUnauthorized?.();
    throw new ApiError(res.status, data?.error ?? `Request failed (${res.status})`, data?.code, data?.details);
  }
  return data as T;
}

export const get = <T>(p: string) => api<T>('GET', p);
export const post = <T>(p: string, b: unknown = {}) => api<T>('POST', p, b);
export const patch = <T>(p: string, b: unknown) => api<T>('PATCH', p, b);
export const del = (p: string) => api<void>('DELETE', p);
