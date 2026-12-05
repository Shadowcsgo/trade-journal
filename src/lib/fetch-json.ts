/**
 * GET/POST JSON with a short back-off on rate limits (429) and brief outages (503): free public APIs throttle
 * bursts, and one retry usually gets through. Honors Retry-After when the server sends it (capped at 5 s).
 */
export async function fetchJson(
  url: string,
  init?: RequestInit,
  retries = 2,
): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, init);
    if (res.ok) return res.json();
    if ((res.status === 429 || res.status === 503) && attempt < retries) {
      const after = Number(res.headers.get("retry-after"));
      const wait =
        Number.isFinite(after) && after > 0
          ? Math.min(5000, after * 1000)
          : 1000 * 2.5 ** attempt;
      await new Promise((r) => setTimeout(r, wait));
      continue;
    }
    const u = new URL(url);
    throw new Error(
      `${u.host}${u.pathname} → HTTP ${res.status}${res.status === 429 ? " (rate limited, try again in a moment)" : ""}`,
    );
  }
}

const shared = new Map<string, { at: number; p: Promise<unknown> }>();

/**
 * GET JSON once for everyone: callers asking for the same URL within `ttlMs` share one request
 * (several cards on a page read the same wallet; separate calls would trip rate limits). Failures aren't kept.
 */
export function fetchJsonShared(url: string, ttlMs = 15_000): Promise<unknown> {
  const hit = shared.get(url);
  if (hit && Date.now() - hit.at < ttlMs) return hit.p;
  const p = fetchJson(url, undefined, 3);
  shared.set(url, { at: Date.now(), p });
  p.catch(() => shared.get(url)?.p === p && shared.delete(url));
  return p;
}
