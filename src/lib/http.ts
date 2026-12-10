export const PRIVATE_HEADERS = {
  "cache-control": "private, no-store, max-age=0",
  pragma: "no-cache",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

export function json(data: unknown, init: ResponseInit = {}) {
  const headers = new Headers(init.headers);
  for (const [k, v] of Object.entries(PRIVATE_HEADERS)) if (!headers.has(k)) headers.set(k, v);
  headers.set("content-type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(data), { ...init, headers });
}

export const fail = (error: string, status = 400, init: ResponseInit = {}) => json({ error }, { ...init, status });

/** Reject cross-site state changes: browsers always send Origin on POST/PATCH/PUT/DELETE. */
export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  return origin === new URL(request.url).origin;
}

export async function readJson<T>(request: Request, maxBytes = 100_000): Promise<T | null> {
  if (Number(request.headers.get("content-length") || 0) > maxBytes) return null;
  try {
    const text = await request.text();
    if (text.length > maxBytes) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export const clean = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);
/** Single-line text: control characters and runs of whitespace collapsed. */
export const line = (value: unknown, max: number) =>
  clean(value, max).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s{2,}/g, " ").trim();
export const phone = (value: unknown) => clean(value, 30).replace(/[^0-9+]/g, "");
export const phoneKey = (value: string) => value.replace(/\D/g, "").slice(-9);
export const amount = (value: unknown, fallback = 0) => {
  const n = Number(value);
  return Math.min(2_000_000_000, Math.max(0, Math.round(Number.isFinite(n) ? n : fallback)));
};
export const now = () => new Date().toISOString();
