import { all, batch, first, run, select } from "./db";
import {
  clearCookie,
  createSession,
  createUser,
  destroySession,
  purgeExpiredSessions,
  readCookie,
  sessionCookie,
  resetPassword,
  sessionUser,
  userCount,
  verifyLogin,
} from "./auth";
import { deliverAlert, getSettings, randomId, sendTelegram } from "./alerts";
import { CURRENT_RELEASE, releaseForMember } from "./releases";
import { auditSeo, checkHttp, hostOf } from "./checks";
import {
  FREE_SITE_LIMIT,
  UPGRADE_URL,
  clientIp,
  hashCode,
  metaValue,
  newCode,
  rateLimit,
  sendCode,
  verifyTurnstile,
} from "./signup";
import { bypassHeaders, runScheduler } from "./scheduler";
import { mergeHistograms, p95, p95Of, medianOf } from "./latency";
import { confirmFromVantages, majorityUp, vantageLine } from "./vantage";
import type { CustomCheck, Env, Maintenance, Site } from "./types";

const DAY = 86_400_000;

function json(data: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...(init.headers ?? {}),
    },
  });
}

function bad(message: string, status = 400): Response {
  return json({ error: message }, { status });
}

type SessionUser = {
  id: string;
  email: string;
  verified: number;
  plan: string;
  site_limit: number;
};

type Ctx = { env: Env; request: Request; url: URL; user: SessionUser | null };

export async function handleApi(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const method = request.method;
  const sessionId = readCookie(request, "raqib_session");
  const user = await sessionUser(env, sessionId);
  const context: Ctx = { env, request, url, user };

  try {
    if (path === "/api/health") return json({ ok: true, service: "raqib", ts: Date.now() });

    if (path === "/api/setup/status" && method === "GET") {
      const count = await userCount(env);
      return json({ needsSetup: count === 0, ownerEmail: env.OWNER_EMAIL ?? "santadisx@gmail.com" });
    }

    if (path === "/api/setup" && method === "POST") {
      const body = (await request.json()) as { email?: string; password?: string; token?: string };
      const count = await userCount(env);
      if (count > 0) return bad("already set up", 409);
      const email = (body.email ?? "").trim().toLowerCase();
      const ownerEmail = (env.OWNER_EMAIL ?? "santadisx@gmail.com").toLowerCase();
      if (email !== ownerEmail) return bad("this instance belongs to another owner", 403);
      if (env.SETUP_TOKEN && body.token !== env.SETUP_TOKEN) return bad("invalid setup token", 403);
      if (!body.password || body.password.length < 8) return bad("password must be at least 8 characters");
      const userId = await createUser(env, email, body.password, { verified: true, siteLimit: 100, role: "owner" });
      // first owner adopts anything already monitored (a reset keeps the sites)
      await batch(env, [
        { sql: "UPDATE sites SET user_id = ?", params: [userId] },
        { sql: "DELETE FROM settings WHERE user_id <> ?", params: [userId] },
      ]);
      const sid = await createSession(env, userId, request.headers.get("user-agent"));
      return json({ ok: true }, { headers: { "set-cookie": sessionCookie(sid) } });
    }

    if (path === "/api/login" && method === "POST") {
      const body = (await request.json()) as { email?: string; password?: string };
      if (!body.email || !body.password) return bad("email and password required");
      const ip = clientIp(request);
      if (ip && !(await rateLimit(env, `login:ip:${ip}`, 30, 900_000))) {
        return bad("too many sign-in attempts, wait a few minutes", 429);
      }
      const result = await verifyLogin(env, body.email, body.password);
      if (!result.ok) {
        return bad(result.reason === "locked" ? "too many attempts, try again in 15 minutes" : "wrong email or password", 401);
      }
      if (!result.user.verified) {
        if (await rateLimit(env, `code:email:${result.user.email}`, 3, 15 * 60_000)) {
          const code = newCode();
          await run(
            env,
            "INSERT INTO email_codes (id, user_id, email, code_hash, purpose, expires_at, created_at) VALUES (?, ?, ?, ?, 'signup', ?, ?)",
            [randomId("cod_"), result.user.id, result.user.email, await hashCode(code, result.user.id), Date.now() + 15 * 60_000, Date.now()],
          );
          await sendCode(env, result.user.email, code);
        }
        return json({ needsVerification: true, email: result.user.email }, { status: 202 });
      }
      const sid = await createSession(env, result.userId, request.headers.get("user-agent"));
      ctx.waitUntil(purgeExpiredSessions(env));
      return json({ ok: true }, { headers: { "set-cookie": sessionCookie(sid) } });
    }

    if (path === "/api/logout" && method === "POST") {
      if (sessionId) await destroySession(env, sessionId);
      return json({ ok: true }, { headers: { "set-cookie": clearCookie() } });
    }

    if (path === "/api/admin/exec" && method === "POST") {
      const presentedExec = request.headers.get("x-setup-token") ?? url.searchParams.get("t");
      if (!env.SETUP_TOKEN || presentedExec !== env.SETUP_TOKEN) return bad("forbidden", 403);
      const payload = (await request.json()) as { statements?: { sql: string; params?: unknown[] }[] };
      if (!Array.isArray(payload.statements)) return bad("statements required");
      await batch(env, payload.statements);
      return json({ ok: true, count: payload.statements.length });
    }

    if (path === "/api/admin/state" && method === "GET") {
      if (!env.SETUP_TOKEN || request.headers.get("x-setup-token") !== env.SETUP_TOKEN) {
        return bad("forbidden", 403);
      }
      const users = await all<{ id: string; email: string; created_at: number }>(
        env,
        "SELECT id, email, created_at FROM users",
      );
      const sites = await all<{ name: string; user_id: string; status: string; last_http_at: number | null }>(
        env,
        "SELECT name, user_id, status, last_http_at FROM sites ORDER BY sort_order",
      );
      const settings = await all<{ user_id: string; telegram_enabled: number; telegram_chat_id: string | null }>(
        env,
        "SELECT user_id, telegram_enabled, telegram_chat_id FROM settings",
      );
      return json({ users, sites, settings });
    }

    if (path === "/api/admin/run" && method === "POST") {
      if (!env.SETUP_TOKEN || request.headers.get("x-setup-token") !== env.SETUP_TOKEN) {
        return bad("forbidden", 403);
      }
      try {
        await runScheduler(env);
        const meta = await all<{ key: string; value: string }>(env, "SELECT key, value FROM meta ORDER BY key");
        return json({ ok: true, meta });
      } catch (error) {
        return json({ ok: false, error: error instanceof Error ? error.stack ?? error.message : String(error) }, { status: 500 });
      }
    }

    if (path === "/api/config" && method === "GET") {
      return json({
        turnstileSiteKey: (await metaValue(env, "turnstile_site_key")) ?? null,
        upgradeUrl: UPGRADE_URL,
        freeSiteLimit: FREE_SITE_LIMIT,
      });
    }

    if (path === "/api/signup" && method === "POST") {
      const ip = clientIp(request);
      const body = (await request.json().catch(() => ({}))) as {
        email?: string;
        password?: string;
        turnstile?: string;
      };
      const email = (body.email ?? "").trim().toLowerCase();
      const password = body.password ?? "";
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email)) return bad("enter a valid email address");
      if (password.length < 8) return bad("password must be at least 8 characters");

      const allowedIp = ip ? await rateLimit(env, `signup:ip:${ip}`, 5, 3_600_000) : true;
      if (!allowedIp) return bad("too many signups from this network, try again later", 429);
      const allowedEmail = await rateLimit(env, `signup:email:${email}`, 4, 3_600_000);
      if (!allowedEmail) return bad("too many attempts for this email, try again later", 429);
      if (!(await verifyTurnstile(env, body.turnstile, ip))) return bad("verification failed, try again", 400);

      const existing = await first<{ id: string; verified: number }>(
        env,
        "SELECT id, verified FROM users WHERE email = ?",
        [email],
      );
      if (existing && existing.verified) return bad("an account with this email already exists, sign in", 409);

      let userId = existing?.id ?? null;
      if (!userId) {
        userId = await createUser(env, email, password, { verified: false, signupIp: ip });
      }
      const code = newCode();
      await run(
        env,
        "INSERT INTO email_codes (id, user_id, email, code_hash, purpose, expires_at, created_at) VALUES (?, ?, ?, ?, 'signup', ?, ?)",
        [randomId("cod_"), userId, email, await hashCode(code, userId), Date.now() + 15 * 60_000, Date.now()],
      );
      const sent = await sendCode(env, email, code);
      if (!sent.ok) return bad(`could not send the code: ${sent.error}`, 502);
      return json({ ok: true, needsCode: true, email });
    }

    if (path === "/api/verify" && method === "POST") {
      const body = (await request.json().catch(() => ({}))) as { email?: string; code?: string };
      const email = (body.email ?? "").trim().toLowerCase();
      const code = (body.code ?? "").trim();
      if (!email || !/^\d{6}$/.test(code)) return bad("enter the 6 digit code");
      const ip = clientIp(request);
      if (ip && !(await rateLimit(env, `verify:ip:${ip}`, 20, 3_600_000))) {
        return bad("too many attempts, try again later", 429);
      }
      const user = await first<{ id: string; verified: number }>(
        env,
        "SELECT id, verified FROM users WHERE email = ?",
        [email],
      );
      if (!user) return bad("wrong code", 400);
      const record = await first<{ id: string; code_hash: string; attempts: number; expires_at: number }>(
        env,
        "SELECT id, code_hash, attempts, expires_at FROM email_codes WHERE user_id = ? ORDER BY created_at DESC LIMIT 1",
        [user.id],
      );
      if (!record) return bad("request a new code", 400);
      if (record.expires_at < Date.now()) return bad("that code has expired, request a new one", 400);
      if (record.attempts >= 5) return bad("too many tries on this code, request a new one", 429);
      const expected = await hashCode(code, user.id);
      if (expected !== record.code_hash) {
        await run(env, "UPDATE email_codes SET attempts = attempts + 1 WHERE id = ?", [record.id]);
        return bad("wrong code", 400);
      }
      await batch(env, [
        { sql: "UPDATE users SET verified = 1 WHERE id = ?", params: [user.id] },
        { sql: "DELETE FROM email_codes WHERE user_id = ?", params: [user.id] },
      ]);
      const sid = await createSession(env, user.id, request.headers.get("user-agent"));
      return json({ ok: true }, { headers: { "set-cookie": sessionCookie(sid) } });
    }

    if (path === "/api/resend-code" && method === "POST") {
      const body = (await request.json().catch(() => ({}))) as { email?: string };
      const email = (body.email ?? "").trim().toLowerCase();
      if (!email) return bad("email required");
      if (!(await rateLimit(env, `code:email:${email}`, 3, 15 * 60_000))) {
        return bad("a code was just sent, wait a few minutes", 429);
      }
      const user = await first<{ id: string; verified: number }>(
        env,
        "SELECT id, verified FROM users WHERE email = ?",
        [email],
      );
      if (!user || user.verified) return json({ ok: true });
      const code = newCode();
      await run(
        env,
        "INSERT INTO email_codes (id, user_id, email, code_hash, purpose, expires_at, created_at) VALUES (?, ?, ?, ?, 'signup', ?, ?)",
        [randomId("cod_"), user.id, email, await hashCode(code, user.id), Date.now() + 15 * 60_000, Date.now()],
      );
      await sendCode(env, email, code);
      return json({ ok: true });
    }

    if (path === "/api/forgot" && method === "POST") {
      const ip = clientIp(request);
      const body = (await request.json().catch(() => ({}))) as { email?: string; turnstile?: string };
      const email = (body.email ?? "").trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email)) return bad("enter a valid email address");
      if (ip && !(await rateLimit(env, `forgot:ip:${ip}`, 6, 3_600_000))) {
        return bad("too many reset requests from this network, try again later", 429);
      }
      if (!(await rateLimit(env, `forgot:email:${email}`, 3, 15 * 60_000))) {
        return bad("a code was just sent, wait a few minutes", 429);
      }
      if (!(await verifyTurnstile(env, body.turnstile, ip))) return bad("verification failed, try again", 400);
      const user = await first<{ id: string }>(
        env,
        "SELECT id FROM users WHERE email = ? AND verified = 1",
        [email],
      );
      // Same answer either way: nobody learns which addresses have an account.
      if (user) {
        const code = newCode();
        await run(
          env,
          "INSERT INTO email_codes (id, user_id, email, code_hash, purpose, expires_at, created_at) VALUES (?, ?, ?, ?, 'reset', ?, ?)",
          [randomId("cod_"), user.id, email, await hashCode(code, user.id), Date.now() + 15 * 60_000, Date.now()],
        );
        const sent = await sendCode(env, email, code, "reset");
        if (!sent.ok) return bad(`could not send the code: ${sent.error}`, 502);
      }
      return json({ ok: true, needsCode: true, email });
    }

    if (path === "/api/reset" && method === "POST") {
      const ip = clientIp(request);
      const body = (await request.json().catch(() => ({}))) as {
        email?: string;
        code?: string;
        password?: string;
      };
      const email = (body.email ?? "").trim().toLowerCase();
      const code = (body.code ?? "").trim();
      const password = body.password ?? "";
      if (!email || !/^\d{6}$/.test(code)) return bad("enter the 6 digit code");
      if (password.length < 8) return bad("password must be at least 8 characters");
      if (ip && !(await rateLimit(env, `reset:ip:${ip}`, 20, 3_600_000))) {
        return bad("too many attempts, try again later", 429);
      }
      const user = await first<{ id: string }>(
        env,
        "SELECT id FROM users WHERE email = ? AND verified = 1",
        [email],
      );
      if (!user) return bad("wrong code", 400);
      const record = await first<{ id: string; code_hash: string; attempts: number; expires_at: number }>(
        env,
        "SELECT id, code_hash, attempts, expires_at FROM email_codes WHERE user_id = ? AND purpose = 'reset' ORDER BY created_at DESC LIMIT 1",
        [user.id],
      );
      if (!record) return bad("request a new code", 400);
      if (record.expires_at < Date.now()) return bad("that code has expired, request a new one", 400);
      if (record.attempts >= 5) return bad("too many tries on this code, request a new one", 429);
      const expected = await hashCode(code, user.id);
      if (expected !== record.code_hash) {
        await run(env, "UPDATE email_codes SET attempts = attempts + 1 WHERE id = ?", [record.id]);
        return bad("wrong code", 400);
      }
      await resetPassword(env, user.id, password);
      await run(env, "DELETE FROM email_codes WHERE user_id = ?", [user.id]);
      const sid = await createSession(env, user.id, request.headers.get("user-agent"));
      return json({ ok: true }, { headers: { "set-cookie": sessionCookie(sid) } });
    }

    if (path === "/api/admin/secret" && method === "POST") {
      const presented = request.headers.get("x-setup-token") ?? url.searchParams.get("t");
      if (!env.SETUP_TOKEN || presented !== env.SETUP_TOKEN) {
        return bad("forbidden", 403);
      }
      const raw = await request.text();
      let body: Record<string, string> = {};
      try {
        body = JSON.parse(raw) as Record<string, string>;
      } catch {
        return bad("body must be json");
      }
      for (const [key, value] of Object.entries(body)) {
        if (typeof value !== "string" || !value) continue;
        await run(env, "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [key, value]);
      }
      return json({ ok: true, keys: Object.keys(body) });
    }

    if (path === "/api/admin/resend" && method === "POST") {
      const presentedResend = request.headers.get("x-setup-token") ?? url.searchParams.get("t");
      if (!env.SETUP_TOKEN || presentedResend !== env.SETUP_TOKEN) {
        return bad("forbidden", 403);
      }
      const key =
        (await first<{ value: string }>(env, "SELECT value FROM meta WHERE key = 'resend_admin_key'")) ??
        (await first<{ value: string }>(env, "SELECT value FROM meta WHERE key = 'resend_key'"));
      if (!key?.value) return bad("no resend key stored", 400);
      const body = (await request.json()) as { path: string; method?: string; body?: unknown };
      const response = await fetch(`https://api.resend.com${body.path}`, {
        method: body.method ?? "GET",
        headers: { authorization: `Bearer ${key.value}`, "content-type": "application/json" },
        body: body.body ? JSON.stringify(body.body) : undefined,
      });
      const text = await response.text();
      return new Response(text, { status: response.status, headers: { "content-type": "application/json" } });
    }

    if (path === "/api/admin/reset" && method === "POST") {
      if (!env.SETUP_TOKEN || request.headers.get("x-setup-token") !== env.SETUP_TOKEN) {
        return bad("forbidden", 403);
      }
      await batch(env, [{ sql: "DELETE FROM sessions" }, { sql: "DELETE FROM users" }]);
      return json({ ok: true });
    }

    if (path === "/api/me" && method === "GET") {
      return json({
        user: user
          ? {
              id: user.id,
              email: user.email,
              name: user.name ?? null,
              handle: user.handle ?? null,
              plan: user.plan,
              siteLimit: user.site_limit,
            }
          : null,
      });
    }

    if (!user) return bad("unauthorized", 401);

    /* ----------------------------- what is new ---------------------------- */
    if (path === "/api/whats-new" && method === "GET") {
      // Read the flag from the row: the session user object is a narrow projection.
      const row = await first<{ created_at: number; seen_version: string | null }>(
        env,
        "SELECT created_at, seen_version FROM users WHERE id = ?",
        [user.id],
      );
      const seen = row?.seen_version ?? null;
      const release = releaseForMember(seen, row?.created_at ?? 0);
      // A member who joined after the release is recorded as having seen it, so
      // it can never surface later and cannot misfire twice.
      if (!release && seen !== CURRENT_RELEASE.version) {
        await run(env, "UPDATE users SET seen_version = ? WHERE id = ?", [CURRENT_RELEASE.version, user.id]);
      }
      return json({ release, version: CURRENT_RELEASE.version });
    }

    if (path === "/api/whats-new/dismiss" && method === "POST") {
      const body = (await request.json().catch(() => ({}))) as { version?: string };
      const version = String(body.version ?? CURRENT_RELEASE.version);
      await run(env, "UPDATE users SET seen_version = ? WHERE id = ?", [version, user.id]);
      return json({ ok: true, version });
    }

    /* ------------------------------ overview ------------------------------ */
    if (path === "/api/overview" && method === "GET") {
      return json(await overview(env, user.id));
    }

    /* -------------------------------- sites ------------------------------- */
    if (path === "/api/sites" && method === "GET") {
      const sites = await all<Site>(env, "SELECT * FROM sites WHERE user_id = ? ORDER BY sort_order, created_at", [user.id]);
      return json({ sites });
    }

    if (path === "/api/sites" && method === "POST") {
      const body = (await request.json()) as { url?: string; name?: string };
      const normalized = normalizeUrl(body.url ?? "");
      if (!normalized) return bad("enter a valid address");
      const count = await first<{ n: number }>(env, "SELECT COUNT(*) AS n FROM sites WHERE user_id = ?", [user.id]);
      const limit = user.site_limit ?? FREE_SITE_LIMIT;
      if ((count?.n ?? 0) >= limit) {
        return json(
          {
            error: "limit",
            limitReached: true,
            limit,
            upgradeUrl: UPGRADE_URL,
            message: `The free plan watches ${limit} sites.`,
          },
          { status: 402 },
        );
      }
      const existing = await first<{ id: string }>(env, "SELECT id FROM sites WHERE user_id = ? AND url = ?", [
        user.id,
        normalized,
      ]);
      if (existing) return bad("this site is already in the list", 409);
      const id = randomId("sit_");
      const now = Date.now();
      const name = (body.name ?? "").trim() || hostOf(normalized);
      const maxOrder = await first<{ m: number }>(env, "SELECT COALESCE(MAX(sort_order), 0) AS m FROM sites WHERE user_id = ?", [user.id]);
      await run(
        env,
        "INSERT INTO sites (id, user_id, name, url, enabled, interval_minutes, ssl_warn_days, next_http_at, next_ssl_at, next_seo_at, next_links_at, status, sort_order, created_at, badge_token) VALUES (?, ?, ?, ?, 1, 5, 14, ?, ?, ?, ?, 'unknown', ?, ?, ?)",
        [id, user.id, name, normalized, now, now + 30_000, now + 60_000, now + 90_000, (maxOrder?.m ?? 0) + 1, now, randomId("").slice(0, 12)],
      );
      const result = await checkHttp(normalized);
      await batch(env, [
        {
          sql: "INSERT INTO checks (site_id, kind, ts, ok, status_code, latency_ms, detail) VALUES (?, 'http', ?, ?, ?, ?, ?)",
          params: [id, Date.now(), result.ok ? 1 : 0, result.status, result.latency, result.error],
        },
        {
          sql: "UPDATE sites SET status = ?, status_since = ?, last_http_at = ?, last_status_code = ?, last_latency_ms = ?, last_error = ? WHERE id = ?",
          params: [result.ok ? "up" : "down", Date.now(), Date.now(), result.status, result.latency, result.error, id],
        },
      ]);
      const site = await first<Site>(env, "SELECT * FROM sites WHERE id = ?", [id]);
      return json({ site, firstCheck: result }, { status: 201 });
    }

    const bypassMatch = /^\/api\/sites\/([^/]+)\/bypass$/.exec(path);
    if (bypassMatch && method === "POST") {
      const site = await first<Site>(env, "SELECT * FROM sites WHERE id = ? AND user_id = ?", [bypassMatch[1], user.id]);
      if (!site) return bad("site not found", 404);
      const body = (await request.json().catch(() => ({}))) as { action?: string };
      const action = body.action ?? "generate";

      if (action === "clear") {
        await run(env, "UPDATE sites SET bypass_name = NULL, bypass_value = NULL WHERE id = ?", [site.id]);
        return json({ ok: true, bypass: null });
      }

      if (action === "test") {
        const header = bypassHeaders(site);
        if (!header) return bad("no bypass header is set for this site");
        // Ask twice: once with the header and once without. The only honest
        // answer to "does the bypass work" is the difference between them.
        const [withHeader, withoutHeader, seo] = await Promise.all([
          checkHttp(site.url, header),
          checkHttp(site.url, null),
          auditSeo(site.url, header),
        ]);
        const readable = !withHeader.wall && seo.ok;
        const message = withHeader.wall
          ? "the site still answers with a challenge even with the header — the WAF rule is not matching it yet"
          : !withoutHeader.wall && readable
            ? "the site does not challenge raqib either way, so there is nothing to bypass here (the header is harmless)"
            : readable
              ? "the header works: without it the site challenges raqib, with it the page was read"
              : `the header got past the challenge, but the SEO audit still could not read the page (${seo.error ?? "unknown"})`;
        return json({
          ok: true,
          header: { name: site.bypass_name, value: site.bypass_value },
          walled: withHeader.wall,
          walledWithout: withoutHeader.wall,
          status: withHeader.status,
          seo: seo.ok ? { score: seo.score, title: seo.title } : { error: seo.error },
          message,
        });
      }

      const name = (site.bypass_name ?? "x-raqib-bypass").trim().toLowerCase().replace(/[^a-z0-9-]/g, "-");
      const value = randomId("").slice(0, 24);
      await run(env, "UPDATE sites SET bypass_name = ?, bypass_value = ? WHERE id = ?", [name, value, site.id]);
      return json({ ok: true, bypass: { name, value } });
    }

    const siteMatch = /^\/api\/sites\/([^/]+)(?:\/(check))?$/.exec(path);
    if (siteMatch) {
      const siteId = siteMatch[1];
      const site = await first<Site>(env, "SELECT * FROM sites WHERE id = ? AND user_id = ?", [siteId, user.id]);
      if (!site) return bad("site not found", 404);

      if (method === "GET" && !siteMatch[2]) {
        return json(await siteDetail(env, site));
      }

      if (method === "PATCH" && !siteMatch[2]) {
        const body = (await request.json()) as Partial<{
          name: string;
          enabled: boolean;
          interval_minutes: number;
          ssl_warn_days: number;
          bypass_name: string | null;
          bypass_value: string | null;
        }>;
        const name = typeof body.name === "string" && body.name.trim() ? body.name.trim() : site.name;
        const enabled = typeof body.enabled === "boolean" ? (body.enabled ? 1 : 0) : site.enabled;
        const interval = clamp(Number(body.interval_minutes ?? site.interval_minutes), 1, 1440);
        const sslWarn = clamp(Number(body.ssl_warn_days ?? site.ssl_warn_days), 1, 90);
        const bypassName =
          typeof body.bypass_name === "string" && body.bypass_name.trim()
            ? body.bypass_name.trim().toLowerCase().replace(/[^a-z0-9-]/g, "-")
            : site.bypass_name ?? null;
        const bypassValue =
          typeof body.bypass_value === "string" && body.bypass_value.trim()
            ? body.bypass_value.trim()
            : site.bypass_value ?? null;
        await run(
          env,
          "UPDATE sites SET name = ?, enabled = ?, interval_minutes = ?, ssl_warn_days = ?, bypass_name = ?, bypass_value = ? WHERE id = ?",
          [name, enabled, interval, sslWarn, bypassName, bypassValue, siteId],
        );
        const updated = await first<Site>(env, "SELECT * FROM sites WHERE id = ?", [siteId]);
        return json({ site: updated });
      }

      if (method === "DELETE" && !siteMatch[2]) {
        await batch(env, [
          { sql: "DELETE FROM checks WHERE site_id = ?", params: [siteId] },
          { sql: "DELETE FROM incidents WHERE site_id = ?", params: [siteId] },
          { sql: "DELETE FROM seo_snapshots WHERE site_id = ?", params: [siteId] },
          { sql: "DELETE FROM links WHERE site_id = ?", params: [siteId] },
          { sql: "DELETE FROM ssl_certs WHERE site_id = ?", params: [siteId] },
          { sql: "DELETE FROM sites WHERE id = ?", params: [siteId] },
        ]);
        return json({ ok: true });
      }

      if (method === "POST" && siteMatch[2] === "check") {
        const kind = url.searchParams.get("kind") ?? "http";
        const now = Date.now();
        if (kind === "http") {
          const result = await checkHttp(site.url);
          await batch(env, [
            {
              sql: "INSERT INTO checks (site_id, kind, ts, ok, status_code, latency_ms, detail) VALUES (?, 'http', ?, ?, ?, ?, ?)",
              params: [siteId, Date.now(), result.ok ? 1 : 0, result.status, result.latency, result.error],
            },
            {
              sql: "UPDATE sites SET status = ?, status_since = ?, last_http_at = ?, last_status_code = ?, last_latency_ms = ?, last_error = ?, next_http_at = ? WHERE id = ?",
              params: [
                result.ok ? "up" : "down",
                site.status === (result.ok ? "up" : "down") ? site.status_since ?? Date.now() : Date.now(),
                Date.now(),
                result.status,
                result.latency,
                result.error,
                Date.now() + site.interval_minutes * 60_000,
                siteId,
              ],
            },
          ]);
          return json({ ran: "http", result });
        }
        const column = kind === "ssl" ? "next_ssl_at" : kind === "seo" ? "next_seo_at" : "next_links_at";
        await run(env, `UPDATE sites SET ${column} = ? WHERE id = ?`, [now, siteId]);
        return json({ queued: kind });
      }
    }

    /* ----------------------------- maintenance ---------------------------- */
    if (path === "/api/maintenance" && method === "GET") {
      const rows = await all<Maintenance>(
        env,
        "SELECT * FROM maintenance WHERE user_id = ? AND ends_at > ? ORDER BY starts_at",
        [user.id, Date.now()],
      );
      return json({ windows: rows });
    }

    if (path === "/api/maintenance" && method === "POST") {
      const body = (await request.json()) as { siteId?: string | null; minutes?: number; note?: string };
      const minutes = clamp(Number(body.minutes ?? 60), 5, 7 * 24 * 60);
      const siteId = body.siteId ? String(body.siteId) : null;
      if (siteId) {
        const owned = await first<{ id: string }>(env, "SELECT id FROM sites WHERE id = ? AND user_id = ?", [siteId, user.id]);
        if (!owned) return bad("site not found", 404);
      }
      const id = randomId("mnt_");
      const now = Date.now();
      await run(
        env,
        "INSERT INTO maintenance (id, user_id, site_id, starts_at, ends_at, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [id, user.id, siteId, now, now + minutes * 60_000, (body.note ?? "").slice(0, 120) || null, now],
      );
      const window = await first<Maintenance>(env, "SELECT * FROM maintenance WHERE id = ?", [id]);
      return json({ window }, { status: 201 });
    }

    const maintenanceMatch = /^\/api\/maintenance\/([^/]+)$/.exec(path);
    if (maintenanceMatch && method === "DELETE") {
      await run(env, "DELETE FROM maintenance WHERE id = ? AND user_id = ?", [maintenanceMatch[1], user.id]);
      return json({ ok: true });
    }

    /* ---------------------------- custom checks --------------------------- */
    const customMatch = /^\/api\/sites\/([^/]+)\/checks(?:\/([^/]+))?(?:\/(run))?$/.exec(path);
    if (customMatch) {
      const siteId = customMatch[1];
      const checkId = customMatch[2];
      const action = customMatch[3];
      const site = await first<Site>(env, "SELECT * FROM sites WHERE id = ? AND user_id = ?", [siteId, user.id]);
      if (!site) return bad("site not found", 404);

      if (method === "GET" && !checkId) {
        const checks = await all<CustomCheck>(
          env,
          "SELECT * FROM custom_checks WHERE site_id = ? ORDER BY created_at",
          [siteId],
        );
        return json({ checks });
      }

      if (method === "POST" && !checkId) {
        const body = (await request.json()) as {
          name?: string;
          kind?: string;
          url?: string;
          expect?: string;
          interval_minutes?: number;
        };
        const kind = ["contains", "json", "redirect"].includes(String(body.kind)) ? String(body.kind) : "contains";
        const target = normalizeUrl(body.url ?? "") ?? (body.url ?? "").trim();
        if (!target) return bad("enter the address to check");
        const count = await first<{ n: number }>(env, "SELECT COUNT(*) AS n FROM custom_checks WHERE site_id = ?", [siteId]);
        if ((count?.n ?? 0) >= 12) return bad("twelve custom checks per site is the limit", 409);
        const id = randomId("chk_");
        const now = Date.now();
        const name = (body.name ?? "").trim().slice(0, 60) || defaultCheckName(kind);
        const expect = (body.expect ?? "").trim().slice(0, 200) || null;
        if (kind !== "json" && !expect) return bad("enter what the check should expect");
        const interval = clamp(Number(body.interval_minutes ?? 5), 1, 1440);
        await run(
          env,
          "INSERT INTO custom_checks (id, site_id, user_id, name, kind, url, expect, enabled, interval_minutes, next_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)",
          [id, siteId, user.id, name, kind, target, expect, interval, now, now],
        );
        const check = await first<CustomCheck>(env, "SELECT * FROM custom_checks WHERE id = ?", [id]);
        return json({ check }, { status: 201 });
      }

      if (checkId && action === "run" && method === "POST") {
        await run(env, "UPDATE custom_checks SET next_at = ? WHERE id = ? AND site_id = ?", [Date.now(), checkId, siteId]);
        return json({ queued: checkId });
      }

      if (checkId && method === "PATCH") {
        const body = (await request.json()) as { enabled?: boolean; name?: string; expect?: string; interval_minutes?: number };
        const existing = await first<CustomCheck>(env, "SELECT * FROM custom_checks WHERE id = ? AND site_id = ?", [checkId, siteId]);
        if (!existing) return bad("check not found", 404);
        await run(
          env,
          "UPDATE custom_checks SET enabled = ?, name = ?, expect = ?, interval_minutes = ? WHERE id = ?",
          [
            typeof body.enabled === "boolean" ? (body.enabled ? 1 : 0) : existing.enabled,
            (body.name ?? existing.name).slice(0, 60),
            body.expect === undefined ? existing.expect : (body.expect ?? "").trim().slice(0, 200) || null,
            clamp(Number(body.interval_minutes ?? existing.interval_minutes), 1, 1440),
            checkId,
          ],
        );
        const check = await first<CustomCheck>(env, "SELECT * FROM custom_checks WHERE id = ?", [checkId]);
        return json({ check });
      }

      if (checkId && method === "DELETE") {
        await batch(env, [
          { sql: "DELETE FROM custom_checks WHERE id = ? AND site_id = ?", params: [checkId, siteId] },
          {
            sql: "UPDATE incidents SET resolved_at = ? WHERE site_id = ? AND kind = 'custom' AND ref = ? AND resolved_at IS NULL",
            params: [Date.now(), siteId, checkId],
          },
        ]);
        return json({ ok: true });
      }
    }

    /* -------------------------------- alerts ------------------------------ */
    if (path === "/api/alerts" && method === "GET") {
      const limit = clamp(Number(url.searchParams.get("limit") ?? 50), 1, 200);
      const alerts = await all(
        env,
        "SELECT a.*, s.name AS site_name FROM alerts a LEFT JOIN sites s ON s.id = a.site_id WHERE a.user_id = ? OR s.user_id = ? ORDER BY a.ts DESC LIMIT ?",
        [user.id, user.id, limit],
      );
      return json({ alerts });
    }

    if (path === "/api/alerts/read" && method === "POST") {
      await run(
        env,
        "UPDATE alerts SET read_at = ? WHERE read_at IS NULL AND site_id IN (SELECT id FROM sites WHERE user_id = ?)",
        [Date.now(), user.id],
      );
      return json({ ok: true });
    }

    /* ------------------------------- settings ----------------------------- */
    if (path === "/api/settings" && method === "GET") {
      const settings = await getSettings(env, user.id);
      return json({
        settings: settings
          ? {
              ...settings,
              telegram_token: settings.telegram_token ? "saved" : null,
            }
          : null,
      });
    }

    if (path === "/api/settings" && method === "PATCH") {
      const body = (await request.json()) as Record<string, unknown>;
      const current = await getSettings(env, user.id);
      const token =
        body.telegram_token === null
          ? null
          : typeof body.telegram_token === "string" && body.telegram_token.trim()
            ? body.telegram_token.trim()
            : current?.telegram_token ?? null;
      const chatId =
        body.telegram_chat_id === null
          ? null
          : typeof body.telegram_chat_id === "string" && body.telegram_chat_id.trim()
            ? body.telegram_chat_id.trim()
            : current?.telegram_chat_id ?? null;
      const enabled =
        typeof body.telegram_enabled === "boolean"
          ? body.telegram_enabled
            ? 1
            : 0
          : current?.telegram_enabled ?? 0;
      const cooldown = clamp(Number(body.cooldown_minutes ?? current?.cooldown_minutes ?? 30), 1, 1440);
      const notifyResolved =
        typeof body.notify_resolved === "boolean"
          ? body.notify_resolved
            ? 1
            : 0
          : current?.notify_resolved ?? 1;
      const emailAlerts =
        typeof body.email_alerts === "boolean"
          ? body.email_alerts
            ? 1
            : 0
          : current?.email_alerts ?? 0;
      const alertEmail =
        body.alert_email === null
          ? null
          : typeof body.alert_email === "string" && body.alert_email.trim()
            ? body.alert_email.trim().toLowerCase()
            : current?.alert_email ?? user.email;
      const webhookEnabled =
        typeof body.webhook_enabled === "boolean"
          ? body.webhook_enabled
            ? 1
            : 0
          : current?.webhook_enabled ?? 0;
      const webhookUrl =
        body.webhook_url === null
          ? null
          : typeof body.webhook_url === "string" && body.webhook_url.trim()
            ? body.webhook_url.trim()
            : current?.webhook_url ?? null;
      if (webhookEnabled && !/^https?:\/\//i.test(webhookUrl ?? "")) {
        return bad("the webhook address has to start with http:// or https://");
      }
      await run(
        env,
        `INSERT INTO settings (user_id, telegram_token, telegram_chat_id, telegram_enabled, cooldown_minutes, notify_resolved, email_alerts, alert_email, webhook_url, webhook_enabled)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET telegram_token = excluded.telegram_token, telegram_chat_id = excluded.telegram_chat_id,
           telegram_enabled = excluded.telegram_enabled, cooldown_minutes = excluded.cooldown_minutes,
           notify_resolved = excluded.notify_resolved, email_alerts = excluded.email_alerts,
           alert_email = excluded.alert_email, webhook_url = excluded.webhook_url, webhook_enabled = excluded.webhook_enabled`,
        [user.id, token, chatId, enabled, cooldown, notifyResolved, emailAlerts, alertEmail, webhookUrl, webhookEnabled],
      );
      return json({ ok: true });
    }

    if (path === "/api/telegram/connect" && method === "POST") {
      const body = (await request.json().catch(() => ({}))) as { token?: string };
      const settings = await getSettings(env, user.id);
      const token = (body.token ?? settings?.telegram_token ?? "").trim();
      if (!token) return bad("add the bot token first");
      const me = await telegramGet(token, "getMe");
      if (!me.ok) return bad(`telegram rejected the token: ${me.error}`, 400);
      const updates = await telegramGet(token, "getUpdates?limit=10&allowed_updates=%5B%22message%22%5D");
      if (!updates.ok) return bad(`could not read updates: ${updates.error}`, 400);
      const list = (updates.data as { result?: { message?: { chat?: { id: number; first_name?: string; username?: string } } }[] }).result ?? [];
      const chat = list
        .map((update) => update.message?.chat)
        .filter((c): c is { id: number; first_name?: string; username?: string } => Boolean(c))
        .pop();
      if (!chat) {
        return json({
          connected: false,
          botUsername: (me.data as { result?: { username?: string } }).result?.username ?? null,
          message: "send /start to the bot, then press connect again",
        });
      }
      await run(env, "UPDATE settings SET telegram_token = ?, telegram_chat_id = ?, telegram_enabled = 1 WHERE user_id = ?", [
        token,
        String(chat.id),
        user.id,
      ]);
      await sendTelegram(token, String(chat.id), "✅ <b>raqib</b> is connected. Alerts for your sites will arrive here.");
      return json({
        connected: true,
        chat: { id: chat.id, name: chat.first_name ?? chat.username ?? "Telegram" },
        botUsername: (me.data as { result?: { username?: string } }).result?.username ?? null,
      });
    }

    if (path === "/api/telegram/test" && method === "POST") {
      const settings = await getSettings(env, user.id);
      if (!settings?.telegram_token || !settings.telegram_chat_id) return bad("telegram is not connected yet");
      const result = await sendTelegram(
        settings.telegram_token,
        settings.telegram_chat_id,
        "🔔 <b>raqib</b> test alert — this is how alerts will look.",
      );
      return json(result);
    }

    if (path === "/api/test-alert" && method === "POST") {
      const settings = await getSettings(env, user.id);
      await deliverAlert(env, settings, {
        siteId: null,
        incidentId: null,
        title: "Test alert",
        text: "🔔 <b>raqib</b> test alert — this is how alerts will look.",
      });
      return json({ ok: true });
    }

    return bad("not found", 404);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

/* ------------------------------- helpers -------------------------------- */

function defaultCheckName(kind: string): string {
  if (kind === "json") return "JSON endpoint";
  if (kind === "redirect") return "Redirect";
  return "Page contains";
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function normalizeUrl(input: string): string | null {
  let raw = input.trim();
  if (!raw) return null;
  if (!/^https?:\/\//i.test(raw)) raw = "https://" + raw;
  try {
    const url = new URL(raw);
    if (!url.hostname.includes(".")) return null;
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

async function telegramGet(
  token: string,
  method: string,
): Promise<{ ok: boolean; data: unknown; error: string | null }> {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      signal: AbortSignal.timeout(10000),
    });
    const data = (await response.json()) as { ok?: boolean; description?: string };
    if (!response.ok || data.ok === false) {
      return { ok: false, data, error: data.description ?? `telegram ${response.status}` };
    }
    return { ok: true, data, error: null };
  } catch (e) {
    return { ok: false, data: null, error: e instanceof Error ? e.message : String(e) };
  }
}

async function overview(env: Env, userId: string) {
  const now = Date.now();
  const since24 = now - DAY;
  const since7 = now - 7 * DAY;
  const since30 = now - 30 * DAY;
  const hourFrom = Math.floor(since30 / 3_600_000);
  const dayFrom = Math.floor(since30 / 86_400_000);
  const mine = "(SELECT id FROM sites WHERE user_id = ?)";

  // One round trip to the database object instead of a dozen.
  const [
    sites,
    uptimeRows,
    hourly,
    recent,
    bars,
    incidents,
    sslRows,
    alerts,
    month,
    series,
    daily,
  ] = await select<
    [
      Site[],
      { total: number; ok: number; latency: number | null }[],
      { bucket: number; avg: number }[],
      { site_id: string; ok: number; latency_ms: number | null }[],
      { site_id: string; avg: number; n: number }[],
      {
        id: string;
        site_id: string;
        kind: string;
        severity: string;
        summary: string;
        started_at: number;
        resolved_at: number | null;
        site_name: string;
      }[],
      { site_id: string; not_after: number | null; ok: number }[],
      { id: string; ts: number; title: string; text: string; ok: number; channel: string; site_id: string }[],
      { site_id: string; total: number; ok: number; sum_latency: number }[],
      { site_id: string; hour: number; total: number; ok: number; hist: string | null }[],
      { site_id: string; day: number; total: number; ok: number; sum_latency: number; hist: string | null }[],
    ]
  >(env, [
    { sql: "SELECT * FROM sites WHERE user_id = ? ORDER BY sort_order, created_at", params: [userId] },
    {
      sql: `SELECT COUNT(*) AS total, SUM(ok) AS ok, AVG(latency_ms) AS latency FROM checks WHERE kind = 'http' AND ts >= ? AND site_id IN ${mine}`,
      params: [since24, userId],
    },
    {
      sql: `SELECT CAST(ts / 3600000 AS INTEGER) AS bucket, AVG(latency_ms) AS avg FROM checks WHERE kind = 'http' AND ts >= ? AND site_id IN ${mine} GROUP BY bucket ORDER BY bucket`,
      params: [since24, userId],
    },
    {
      sql: `SELECT site_id, ok, latency_ms FROM checks WHERE kind = 'http' AND ts >= ? AND site_id IN ${mine} ORDER BY ts DESC LIMIT 500`,
      params: [since24, userId],
    },
    {
      sql: `SELECT site_id, AVG(latency_ms) AS avg, COUNT(*) AS n FROM checks WHERE kind = 'http' AND ts >= ? AND site_id IN ${mine} GROUP BY site_id`,
      params: [since24, userId],
    },
    {
      sql: "SELECT i.*, s.name AS site_name FROM incidents i JOIN sites s ON s.id = i.site_id WHERE i.started_at >= ? AND s.user_id = ? ORDER BY i.started_at DESC LIMIT 40",
      params: [since7, userId],
    },
    {
      sql: "SELECT c.site_id, c.not_after, c.ok FROM ssl_certs c JOIN sites s ON s.id = c.site_id WHERE s.user_id = ?",
      params: [userId],
    },
    {
      sql: "SELECT a.id, a.ts, a.title, a.text, a.ok, a.channel, a.site_id FROM alerts a LEFT JOIN sites s ON s.id = a.site_id WHERE a.user_id = ? OR s.user_id = ? ORDER BY a.ts DESC LIMIT 8",
      params: [userId, userId],
    },
    {
      sql: `SELECT site_id, SUM(total) AS total, SUM(ok) AS ok, SUM(sum_latency) AS sum_latency FROM rollup_hourly WHERE hour >= ? AND site_id IN ${mine} GROUP BY site_id`,
      params: [hourFrom, userId],
    },
    {
      sql: `SELECT site_id, hour, total, ok, hist FROM rollup_hourly WHERE hour >= ? AND site_id IN ${mine} ORDER BY hour`,
      params: [Math.floor(since24 / 3_600_000), userId],
    },
    {
      sql: `SELECT site_id, day, SUM(total) AS total, SUM(ok) AS ok, SUM(sum_latency) AS sum_latency, hist FROM rollup_daily WHERE day >= ? AND site_id IN ${mine} GROUP BY site_id, day ORDER BY day`,
      params: [dayFrom, userId],
    },
  ]);

  const uptimeRow = uptimeRows[0];
  const monthTotals = month.reduce(
    (acc, row) => ({ total: acc.total + (row.total ?? 0), ok: acc.ok + (row.ok ?? 0) }),
    { total: 0, ok: 0 },
  );

  // The tail, per site and for everything: an average says a site is fine while
  // one visitor in twenty waits four seconds.
  const p95For = (siteId: string) =>
    p95Of(mergeHistograms(...series.filter((row) => row.site_id === siteId).map((row) => row.hist)));
  const medianFor = (siteId: string) =>
    medianOf(mergeHistograms(...series.filter((row) => row.site_id === siteId).map((row) => row.hist)));
  const p95All = p95Of(mergeHistograms(...series.map((row) => row.hist)));
  const medianAll = medianOf(mergeHistograms(...series.map((row) => row.hist)));

  const siteList = sites.map((site) => {
    const ssl = sslRows.find((row) => row.site_id === site.id);
    const m = month.find((row) => row.site_id === site.id);
    const days = daily
      .filter((row) => row.site_id === site.id)
      .map((row) => ({ day: row.day, uptime: row.total ? Math.round((row.ok / row.total) * 1000) / 10 : null }));
    return {
      id: site.id,
      name: site.name,
      url: site.url,
      status: site.status,
      status_since: site.status_since,
      latency: site.last_latency_ms,
      status_code: site.last_status_code,
      last_http_at: site.last_http_at,
      last_error: site.last_error,
      enabled: site.enabled,
      interval_minutes: site.interval_minutes,
      ssl_days: ssl?.not_after ? Math.floor((ssl.not_after - now) / DAY) : null,
      uptime30: m?.total ? Math.round(((m.ok ?? 0) / m.total) * 1000) / 10 : null,
      latency30: m?.total ? Math.round((m.sum_latency ?? 0) / m.total) : null,
      p95: p95For(site.id),
      median: medianFor(site.id),
      days,
    };
  });

  const dots = sites.map((site) => ({
    site_id: site.id,
    results: recent
      .filter((row) => row.site_id === site.id)
      .slice(0, 14)
      .map((row) => (row.ok ? 1 : 0))
      .reverse(),
  }));

  const totalChecks = uptimeRow?.total ?? 0;
  const okChecks = uptimeRow?.ok ?? 0;

  return {
    stats: {
      sites: sites.length,
      up: sites.filter((s) => s.status === "up").length,
      slow: sites.filter((s) => s.status === "slow").length,
      down: sites.filter((s) => s.status === "down").length,
      unknown: sites.filter((s) => s.status === "unknown").length,
      uptime: totalChecks ? Math.round((okChecks / totalChecks) * 1000) / 10 : null,
      uptime30: monthTotals.total ? Math.round((monthTotals.ok / monthTotals.total) * 1000) / 10 : null,
      latency: uptimeRow?.latency ? Math.round(uptimeRow.latency) : null,
      p95: p95All,
      median: medianAll,
      openIncidents: incidents.filter((i) => !i.resolved_at).length,
      alerts: alerts.length,
      checks: totalChecks,
      checks30: monthTotals.total,
    },
    sparkline: hourly.map((row) => ({ t: row.bucket * 3_600_000, v: Math.round(row.avg) })),
    series30: [...daily
      .reduce((byDay, row) => {
        const entry = byDay.get(row.day) ?? { total: 0, sum: 0, hist: [] as (string | null)[] };
        entry.total += row.total ?? 0;
        entry.sum += row.sum_latency ?? 0;
        entry.hist.push(row.hist);
        byDay.set(row.day, entry);
        return byDay;
      }, new Map<number, { total: number; sum: number; hist: (string | null)[] }>())
      .entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([day, entry]) => ({
        t: day * 86_400_000,
        v: entry.total ? Math.round(entry.sum / entry.total) : 0,
        p: p95Of(mergeHistograms(...entry.hist)),
      })),
    sites: siteList,
    dots,
    bars: bars
      .map((row) => {
        const site = sites.find((s) => s.id === row.site_id);
        return {
          site_id: row.site_id,
          name: site?.name ?? "",
          latency: Math.round(row.avg),
          checks: row.n,
          status: site?.status ?? "unknown",
        };
      })
      .sort((a, b) => b.latency - a.latency),
    timeline: incidents.map((row) => ({
      id: row.id,
      site_id: row.site_id,
      site_name: row.site_name,
      kind: row.kind,
      severity: row.severity,
      summary: row.summary,
      started_at: row.started_at,
      resolved_at: row.resolved_at,
    })),
    alerts,
    generatedAt: now,
  };
}

async function siteDetail(env: Env, site: Site) {
  const now = Date.now();
  const ssl = await first<{ not_after: number | null; issuer: string | null; checked_at: number; ok: number; note: string | null }>(
    env,
    "SELECT * FROM ssl_certs WHERE site_id = ?",
    [site.id],
  );

  const seoRows = await all<{ ts: number; score: number; issues: string; data: string }>(
    env,
    "SELECT ts, score, issues, data FROM seo_snapshots WHERE site_id = ? ORDER BY ts DESC LIMIT 2",
    [site.id],
  );

  const incidents = await all(
    env,
    "SELECT * FROM incidents WHERE site_id = ? ORDER BY started_at DESC LIMIT 30",
    [site.id],
  );

  const checks = await all<{
    ts: number;
    ok: number;
    status_code: number | null;
    latency_ms: number | null;
    detail: string | null;
  }>(
    env,
    "SELECT ts, ok, status_code, latency_ms, detail FROM checks WHERE site_id = ? AND kind = 'http' ORDER BY ts DESC LIMIT 120",
    [site.id],
  );

  const latency = await all<{ hour: number; total: number; sum_latency: number; hist: string | null }>(
    env,
    "SELECT hour, total, sum_latency, hist FROM rollup_hourly WHERE site_id = ? AND hour >= ? ORDER BY hour",
    [site.id, Math.floor((now - DAY) / 3_600_000)],
  );

  const hourFrom = Math.floor((now - 30 * DAY) / 3_600_000);
  const dayFrom = Math.floor((now - 30 * DAY) / 86_400_000);

  const changeRows = await all<{
    kind: string;
    field: string;
    ts: number;
    old_value: string | null;
    new_value: string | null;
  }>(env, "SELECT kind, field, ts, old_value, new_value FROM changes WHERE site_id = ? ORDER BY ts DESC LIMIT 40", [site.id]);

  const security = await first<{ ts: number; score: number; data: string }>(
    env,
    "SELECT ts, score, data FROM security_snapshots WHERE site_id = ? ORDER BY ts DESC LIMIT 1",
    [site.id],
  );

  const [uptimeRows, daily, customChecks, windows] = await select<
    [
      { window: string; total: number; ok: number; sum_latency: number }[],
      { day: number; total: number; ok: number; sum_latency: number; hist: string | null }[],
      CustomCheck[],
      Maintenance[],
    ]
  >(env, [
    {
      sql: `SELECT CASE WHEN hour >= ? THEN 'd1' WHEN hour >= ? THEN 'd7' ELSE 'd30' END AS window,
                   SUM(total) AS total, SUM(ok) AS ok, SUM(sum_latency) AS sum_latency
            FROM rollup_hourly WHERE site_id = ? AND hour >= ? GROUP BY window`,
      params: [
        Math.floor((now - DAY) / 3_600_000),
        Math.floor((now - 7 * DAY) / 3_600_000),
        site.id,
        hourFrom,
      ],
    },
    {
      sql: "SELECT day, SUM(total) AS total, SUM(ok) AS ok, SUM(sum_latency) AS sum_latency, hist FROM rollup_daily WHERE site_id = ? AND day >= ? GROUP BY day ORDER BY day",
      params: [site.id, dayFrom],
    },
    { sql: "SELECT * FROM custom_checks WHERE site_id = ? ORDER BY created_at", params: [site.id] },
    {
      sql: "SELECT * FROM maintenance WHERE user_id = ? AND (site_id IS NULL OR site_id = ?) AND ends_at > ? ORDER BY starts_at",
      params: [site.user_id, site.id, now],
    },
  ]);

  const weekAgo = Math.floor((now - 7 * DAY) / 86_400_000);
  const histOf = (rows: { hist: string | null }[]) => mergeHistograms(...rows.map((row) => row.hist));
  const tail24 = histOf(latency);
  const tail7 = histOf(daily.filter((row) => row.day >= weekAgo));
  const tail30 = histOf(daily);

  const windowOf = (key: string) => {
    const row = uptimeRows.find((r) => r.window === key);
    if (!row?.total) return null;
    const hist = key === "d1" ? tail24 : key === "d7" ? tail7 : tail30;
    return {
      uptime: Math.round(((row.ok ?? 0) / row.total) * 1000) / 10,
      latency: Math.round((row.sum_latency ?? 0) / row.total),
      p95: p95Of(hist),
      median: medianOf(hist),
      checks: row.total,
    };
  };

  const linkCounts = await all<{ status: string; n: number }>(
    env,
    "SELECT status, COUNT(*) AS n FROM links WHERE site_id = ? GROUP BY status",
    [site.id],
  );
  const brokenLinks = await all<{ url: string; http_status: number | null }>(
    env,
    "SELECT url, http_status FROM links WHERE site_id = ? AND status = 'broken' ORDER BY id LIMIT 50",
    [site.id],
  );

  const latestDetail = (() => {
    const raw = checks.find((row) => row.detail)?.detail;
    if (!raw) return null;
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return null;
    }
  })();

  const token = await ensureBadgeToken(env, site);

  return {
    site: { ...site, badge_token: token },
    badge: { token, path: `/badge/${token}.svg` },
    ssl,
    latest: latestDetail,
    seo: {
      current: seoRows[0] ? { ts: seoRows[0].ts, score: seoRows[0].score, issues: JSON.parse(seoRows[0].issues || "[]"), data: JSON.parse(seoRows[0].data || "{}") } : null,
      previous: seoRows[1] ? { ts: seoRows[1].ts, score: seoRows[1].score } : null,
    },
    incidents,
    checks,
    latency: latency.map((row) => ({
      t: row.hour * 3_600_000,
      v: row.total ? Math.round((row.sum_latency ?? 0) / row.total) : 0,
      p: p95(row.hist),
    })),
    series30: [...daily
      .reduce((byDay, row) => {
        const entry = byDay.get(row.day) ?? { total: 0, sum: 0, hist: [] as (string | null)[] };
        entry.total += row.total ?? 0;
        entry.sum += row.sum_latency ?? 0;
        entry.hist.push(row.hist);
        byDay.set(row.day, entry);
        return byDay;
      }, new Map<number, { total: number; sum: number; hist: (string | null)[] }>())
      .entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([day, entry]) => ({
        t: day * 86_400_000,
        v: entry.total ? Math.round(entry.sum / entry.total) : 0,
        p: p95Of(mergeHistograms(...entry.hist)),
      })),
    days: daily.map((row) => ({ day: row.day, uptime: row.total ? Math.round((row.ok / row.total) * 1000) / 10 : null })),
    uptime: {
      d1: windowOf("d1"),
      d7: windowOf("d7"),
      d30: windowOf("d30"),
    },
    customChecks,
    maintenance: windows,
    changes: changeRows,
    security: security
      ? { ts: security.ts, score: security.score, report: JSON.parse(security.data || "{}") }
      : null,
    links: {
      counts: Object.fromEntries(linkCounts.map((row) => [row.status, row.n])),
      broken: brokenLinks,
    },
  };
}

/** A site without a badge token gets one the first time anybody asks for it. */
async function ensureBadgeToken(env: Env, site: Site): Promise<string> {
  const existing = (site as Site & { badge_token?: string | null }).badge_token;
  if (existing) return existing;
  const token = randomId("").slice(0, 12);
  await run(env, "UPDATE sites SET badge_token = ? WHERE id = ? AND badge_token IS NULL", [token, site.id]);
  return token;
}
