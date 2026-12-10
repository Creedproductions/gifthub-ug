import type { Env } from "../env";

const COOKIE = "ghu_admin";
const SESSION_MS = 12 * 60 * 60 * 1000;
const encoder = new TextEncoder();
const hex = (bytes: Uint8Array) => Array.from(bytes).map((x) => x.toString(16).padStart(2, "0")).join("");

async function digest(value: string) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}
function equal(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a[i] ^ b[i];
  return result === 0;
}
async function sign(env: Env, payload: string) {
  if (!env.ADMIN_SESSION_SECRET) return "";
  const key = await crypto.subtle.importKey("raw", encoder.encode(env.ADMIN_SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(payload))));
}

export const adminConfigured = (env: Env) => Boolean(env.ADMIN_PASSWORD && env.ADMIN_SESSION_SECRET && env.ADMIN_SESSION_SECRET.length >= 16);

export async function validAdminPassword(env: Env, password: string) {
  if (!adminConfigured(env) || !password) return false;
  return equal(await digest(password), await digest(env.ADMIN_PASSWORD!));
}

export async function adminClientKey(env: Env, request: Request) {
  const ip = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  return hex(await digest(`${env.ADMIN_SESSION_SECRET || "ghu"}:${ip}`));
}

const secure = (request: Request) => (new URL(request.url).protocol === "https:" ? "; Secure" : "");

export async function createAdminCookie(env: Env, request: Request) {
  const payload = String(Date.now() + SESSION_MS);
  return `${COOKIE}=${payload}.${await sign(env, payload)}; Path=/; HttpOnly${secure(request)}; SameSite=Strict; Max-Age=${SESSION_MS / 1000}`;
}
export const clearAdminCookie = (request: Request) => `${COOKIE}=; Path=/; HttpOnly${secure(request)}; SameSite=Strict; Max-Age=0`;

export async function isAdminRequest(env: Env, request: Request) {
  if (!adminConfigured(env)) return false;
  const raw = request.headers.get("cookie")?.split(";").map((x) => x.trim()).find((x) => x.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  if (!raw) return false;
  const [payload, sig] = raw.split(".");
  if (!payload || !sig || !/^\d+$/.test(payload) || Number(payload) < Date.now()) return false;
  return equal(encoder.encode(sig), encoder.encode(await sign(env, payload)));
}

const WINDOW_MS = 15 * 60 * 1000, BLOCK_MS = 30 * 60 * 1000, MAX_FAILURES = 5;

export async function loginBlocked(env: Env, key: string) {
  const row = await env.DB.prepare("SELECT blocked_until FROM admin_login_attempts WHERE key = ?").bind(key).first<{ blocked_until: number }>();
  return Boolean(row && row.blocked_until > Date.now());
}
export async function recordLoginFailure(env: Env, key: string) {
  const nowMs = Date.now();
  const row = await env.DB.prepare("SELECT failures, window_started_at FROM admin_login_attempts WHERE key = ?").bind(key).first<{ failures: number; window_started_at: number }>();
  const active = row && nowMs - row.window_started_at < WINDOW_MS;
  const failures = (active ? row!.failures : 0) + 1;
  const windowStartedAt = active ? row!.window_started_at : nowMs;
  const blockedUntil = failures >= MAX_FAILURES ? nowMs + BLOCK_MS : 0;
  await env.DB.prepare(
    `INSERT INTO admin_login_attempts (key, failures, window_started_at, blocked_until, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET failures = excluded.failures, window_started_at = excluded.window_started_at, blocked_until = excluded.blocked_until, updated_at = excluded.updated_at`,
  ).bind(key, failures, windowStartedAt, blockedUntil, nowMs).run();
  return blockedUntil > 0;
}
export const clearLoginFailures = (env: Env, key: string) => env.DB.prepare("DELETE FROM admin_login_attempts WHERE key = ?").bind(key).run();
