import { cookies } from 'next/headers';

/**
 * Server-side fetch to the backend. Forwards the incoming auth cookies so
 * server components render with the authenticated user's data.
 */
const API_BASE = process.env.API_PROXY_URL ?? 'http://127.0.0.1:4100';

export async function serverGet<T>(path: string): Promise<T | null> {
  const cookieStore = await cookies();
  const cookieHeader = cookieStore
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');

  const res = await fetch(`${API_BASE}/api${path}`, {
    headers: { cookie: cookieHeader },
    cache: 'no-store',
  });

  if (res.status === 401 || res.status === 403) return null;
  if (!res.ok) {
    throw new Error(`API ${path} failed: ${res.status}`);
  }
  return res.json() as Promise<T>;
}

/**
 * Server-side fetch of a public (token-based) endpoint. Sends no cookies, so
 * a signed-in organizer sees exactly what a guest sees. Null on 404.
 */
export async function publicGet<T>(path: string): Promise<T | null> {
  const res = await fetch(`${API_BASE}/api${path}`, { cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`API ${path} failed: ${res.status}`);
  }
  return res.json() as Promise<T>;
}
