import { all, first, run } from "./db";
import type { Env } from "./types";

const ITERATIONS = 100000;
const SESSION_DAYS = 30;
const MAX_FAILED = 8;
const LOCK_MINUTES = 15;

const enc = new TextEncoder();

function toHex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomHex(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function pbkdf2(password: string, salt: string, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: enc.encode(salt), iterations, hash: "SHA-256" },
    key,
    256,
  );
  return toHex(bits);
}

export function deriveIdentity(email: string): { name: string; handle: string } {
  const local = email.split("@")[0].split("+")[0];
  const handle = local.replace(/[^a-z0-9._-]/gi, "").toLowerCase() || "member";
  const name =
    local
      .replace(/[._-]+/g, " ")
      .trim()
      .replace(/\b[a-z]/g, (c) => c.toUpperCase()) || "Member";
  return { name, handle };
}

export type User = {
  id: string;
  email: string;
  name: string | null;
  handle: string | null;
  password_hash: string;
  salt: string;
  iterations: number;
  role: string;
  failed_attempts: number;
  locked_until: number | null;
  verified: number;
  plan: string;
  site_limit: number;
  created_at: number;
};

export async function userCount(env: Env): Promise<number> {
  const row = await first<{ n: number }>(env, "SELECT COUNT(*) AS n FROM users");
  return row?.n ?? 0;
}

export async function createUser(
  env: Env,
  email: string,
  password: string,
  options: {
    verified?: boolean;
    siteLimit?: number;
    signupIp?: string | null;
    role?: string;
  } = {},
): Promise<string> {
  const salt = randomHex(16);
  const hash = await pbkdf2(password, salt, ITERATIONS);
  const id = "usr_" + randomHex(8);
  const now = Date.now();
  const identity = deriveIdentity(email);
  await run(
    env,
    "INSERT INTO users (id, email, password_hash, salt, iterations, role, created_at, verified, plan, site_limit, signup_ip, name, handle) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'free', ?, ?, ?, ?)",
    [
      id,
      email.toLowerCase(),
      hash,
      salt,
      ITERATIONS,
      options.role ?? "member",
      now,
      options.verified === false ? 0 : 1,
      options.siteLimit ?? 3,
      options.signupIp ?? null,
      identity.name,
      identity.handle,
    ],
  );
  await run(
    env,
    "INSERT OR IGNORE INTO settings (user_id, telegram_enabled, cooldown_minutes, notify_resolved) VALUES (?, 0, 30, 1)",
    [id],
  );
  return id;
}

export async function resetPassword(env: Env, userId: string, password: string): Promise<void> {
  const salt = randomHex(16);
  const hash = await pbkdf2(password, salt, ITERATIONS);
  await run(
    env,
    "UPDATE users SET password_hash = ?, salt = ?, iterations = ?, failed_attempts = 0, locked_until = NULL WHERE id = ?",
    [hash, salt, ITERATIONS, userId],
  );
  // Every existing session dies with the old password.
  await run(env, "DELETE FROM sessions WHERE user_id = ?", [userId]);
}

export async function verifyLogin(
  env: Env,
  email: string,
  password: string,
): Promise<{ ok: true; userId: string; user: User } | { ok: false; reason: string; userId?: string }> {
  const user = await first<User>(env, "SELECT * FROM users WHERE email = ?", [
    email.toLowerCase(),
  ]);
  if (!user) return { ok: false, reason: "invalid" };
  const now = Date.now();
  if (user.locked_until && user.locked_until > now) {
    return { ok: false, reason: "locked" };
  }
  const hash = await pbkdf2(password, user.salt, user.iterations);
  if (hash !== user.password_hash) {
    const attempts = (user.failed_attempts ?? 0) + 1;
    const lock = attempts >= MAX_FAILED ? now + LOCK_MINUTES * 60_000 : null;
    await run(env, "UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?", [
      attempts,
      lock,
      user.id,
    ]);
    return { ok: false, reason: lock ? "locked" : "invalid" };
  }
  await run(env, "UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = ? WHERE id = ?", [
    now,
    user.id,
  ]);
  return { ok: true, userId: user.id, user };
}

export async function createSession(env: Env, userId: string, ua: string | null): Promise<string> {
  const id = randomHex(32);
  const now = Date.now();
  await run(
    env,
    "INSERT INTO sessions (id, user_id, created_at, expires_at, ua) VALUES (?, ?, ?, ?, ?)",
    [id, userId, now, now + SESSION_DAYS * 86_400_000, ua],
  );
  return id;
}

export async function destroySession(env: Env, sessionId: string): Promise<void> {
  await run(env, "DELETE FROM sessions WHERE id = ?", [sessionId]);
}

export async function sessionUser(
  env: Env,
  sessionId: string | null,
): Promise<{
  id: string;
  email: string;
  verified: number;
  plan: string;
  site_limit: number;
  name: string | null;
  handle: string | null;
} | null> {
  if (!sessionId) return null;
  const row = await first<{
    id: string;
    email: string;
    verified: number;
    plan: string;
    site_limit: number;
    name: string | null;
    handle: string | null;
    expires_at: number;
  }>(
    env,
    "SELECT u.id AS id, u.email AS email, u.verified AS verified, u.plan AS plan, u.site_limit AS site_limit, u.name AS name, u.handle AS handle, s.expires_at AS expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?",
    [sessionId],
  );
  if (!row) return null;
  if (row.expires_at < Date.now()) {
    await destroySession(env, sessionId);
    return null;
  }
  return {
    id: row.id,
    email: row.email,
    verified: row.verified ?? 1,
    plan: row.plan ?? "free",
    site_limit: row.site_limit ?? 3,
    name: row.name ?? null,
    handle: row.handle ?? null,
  };
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeCookieValue(rest.join("="));
  }
  return null;
}

/** A broken escape is worth no session, but it is not worth failing the request over. */
function decodeCookieValue(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function sessionCookie(id: string): string {
  return `raqib_session=${id}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86_400}`;
}

export function clearCookie(): string {
  return "raqib_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0";
}

export async function purgeExpiredSessions(env: Env): Promise<void> {
  await run(env, "DELETE FROM sessions WHERE expires_at < ?", [Date.now()]);
  await all(env, "SELECT 1");
}
