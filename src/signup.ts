import { first, run } from "./db";
import type { Env } from "./types";

export const FREE_SITE_LIMIT = 3;
export const UPGRADE_URL = "https://instagram.com/ostrevon";

/** Fixed-window counter. Returns true when the caller is still inside the allowance. */
export async function rateLimit(
  env: Env,
  key: string,
  limit: number,
  windowMs: number,
): Promise<boolean> {
  const now = Date.now();
  const row = await first<{ window_start: number; count: number }>(
    env,
    "SELECT window_start, count FROM rate_limits WHERE key = ?",
    [key],
  );
  if (!row || now - row.window_start > windowMs) {
    await run(
      env,
      "INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1) ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = 1",
      [key, now],
    );
    return true;
  }
  if (row.count >= limit) return false;
  await run(env, "UPDATE rate_limits SET count = count + 1 WHERE key = ?", [key]);
  return true;
}

export async function metaValue(env: Env, key: string): Promise<string | null> {
  const row = await first<{ value: string }>(env, "SELECT value FROM meta WHERE key = ?", [key]);
  return row?.value ?? null;
}

export async function setMeta(env: Env, key: string, value: string): Promise<void> {
  await run(
    env,
    "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    [key, value],
  );
}

export async function verifyTurnstile(
  env: Env,
  token: string | undefined,
  ip: string | null,
): Promise<boolean> {
  const secret = await metaValue(env, "turnstile_secret");
  if (!secret) return true; // not configured: rely on the rate limits
  // A missing token is allowed: the widget can be blocked by adblockers, and the
  // per-IP and per-email limits plus the email code are the real gate. A token
  // that is present must verify.
  if (!token) return true;
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip) body.set("remoteip", ip);
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body,
    });
    const data = (await response.json()) as { success?: boolean };
    return data.success === true;
  } catch {
    return false;
  }
}

export async function hashCode(code: string, userId: string): Promise<string> {
  const data = new TextEncoder().encode(`${code}:${userId}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function newCode(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  const value = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
  return String(value % 1_000_000).padStart(6, "0");
}

type SendResult = { ok: boolean; error: string | null };

export async function sendEmail(
  env: Env,
  to: string,
  subject: string,
  html: string,
  text: string,
): Promise<SendResult> {
  let key = await metaValue(env, "resend_admin_key");
  if (!key) key = await metaValue(env, "resend_key");
  if (!key) return { ok: false, error: "email is not configured" };
  const from = (await metaValue(env, "mail_from")) ?? "raqib <codes@mail.saiff.cyou>";
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject, html, text }),
      signal: AbortSignal.timeout(15000),
    });
    if (response.ok) {
      await response.body?.cancel();
      return { ok: true, error: null };
    }
    const detail = (await response.json().catch(() => null)) as { message?: string } | null;
    return { ok: false, error: detail?.message ?? `resend ${response.status}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function sendCode(
  env: Env,
  to: string,
  code: string,
  kind: "signup" | "reset" = "signup",
): Promise<SendResult> {
  const reset = kind === "reset";
  const subject = reset ? `raqib password code: ${code}` : `raqib code: ${code}`;
  const lead = reset ? "Your password reset code" : "Your confirmation code";
  const tail = reset
    ? "It expires in 15 minutes. If you did not ask to reset your password, ignore this email and your password stays as it is."
    : "It expires in 15 minutes. If you did not sign up, ignore this email.";
  const text = `${lead} is ${code}. ${tail}`;
  const html = `
  <div style="background:#0b0b0b;padding:32px;font-family:Inter,Helvetica,Arial,sans-serif;color:#f2f2f2">
    <div style="max-width:440px;margin:0 auto;background:#151515;border-radius:22px;padding:28px;border:1px solid rgba(255,255,255,0.08)">
      <p style="margin:0 0 18px;font-size:13px;letter-spacing:0.18em;text-transform:uppercase;color:#8b8b8b">raqib</p>
      <p style="margin:0 0 10px;font-size:16px">${lead}</p>
      <p style="margin:0 0 20px;font-size:34px;font-weight:700;letter-spacing:0.22em;color:#c9f16c">${code}</p>
      <p style="margin:0;font-size:13px;color:#8b8b8b">${tail}</p>
    </div>
  </div>`;
  return sendEmail(env, to, subject, html, text);
}

export function clientIp(request: Request): string | null {
  return (
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    null
  );
}
