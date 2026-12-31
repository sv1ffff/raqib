import { first, run } from "./db";
import { sendEmail } from "./signup";
import type { Env } from "./types";

export type Settings = {
  user_id: string;
  telegram_token: string | null;
  telegram_chat_id: string | null;
  telegram_enabled: number;
  cooldown_minutes: number;
  notify_resolved: number;
  quiet_from: number | null;
  quiet_to: number | null;
  email_alerts: number;
  alert_email: string | null;
  webhook_url: string | null;
  webhook_enabled: number;
};

export async function getSettings(env: Env, userId: string): Promise<Settings | null> {
  return first<Settings>(env, "SELECT * FROM settings WHERE user_id = ?", [userId]);
}

export function randomId(prefix: string): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return prefix + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sendTelegram(
  token: string,
  chatId: string,
  text: string,
): Promise<{ ok: boolean; error: string | null }> {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (response.ok) {
      await response.body?.cancel();
      return { ok: true, error: null };
    }
    const body = (await response.json().catch(() => null)) as
      | { description?: string }
      | null;
    return { ok: false, error: body?.description ?? `telegram ${response.status}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** The same message without the markup, for a channel that has no bold. */
export function plainText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();
}

function emailHtml(title: string, text: string, siteUrl: string | null): string {
  const lines = plainText(text)
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => `<p style="margin:0 0 8px;font-size:14px;color:#d8d8d8">${line.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c] as string)}</p>`)
    .join("");
  return `
  <div style="background:#0b0b0b;padding:32px;font-family:Inter,Helvetica,Arial,sans-serif">
    <div style="max-width:480px;margin:0 auto;background:#151515;border-radius:22px;padding:28px;border:1px solid rgba(255,255,255,0.08)">
      <p style="margin:0 0 18px;font-size:13px;letter-spacing:0.18em;text-transform:uppercase;color:#8b8b8b">raqib</p>
      <p style="margin:0 0 16px;font-size:19px;font-weight:700;color:#f2f2f2">${title}</p>
      ${lines}
      ${siteUrl ? `<p style="margin:18px 0 0"><a href="${siteUrl}" style="color:#c9f16c;font-size:14px">${siteUrl}</a></p>` : ""}
      <p style="margin:22px 0 0;font-size:12px;color:#6f6f6f">You are getting this because email alerts are on for your raqib account.</p>
    </div>
  </div>`;
}

export async function sendWebhook(
  url: string,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; error: string | null }> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "raqib/1.2 (+https://raqib.saiff.cyou)" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000),
    });
    if (response.ok) {
      await response.body?.cancel();
      return { ok: true, error: null };
    }
    await response.body?.cancel();
    return { ok: false, error: `webhook ${response.status}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Writes the alert to the feed and pushes it to every channel the account has
 * turned on. Telegram failing used to mean silence; an email or a webhook now
 * carries the same message, so one channel being down is not an outage of the
 * monitor itself.
 */
export async function deliverAlert(
  env: Env,
  settings: Settings | null,
  alert: {
    siteId: string | null;
    incidentId: string | null;
    title: string;
    text: string;
    siteUrl?: string | null;
  },
): Promise<{ channels: string[]; ok: boolean }> {
  const id = randomId("alr_");
  const now = Date.now();
  const channels: string[] = [];
  const errors: string[] = [];

  if (settings?.telegram_enabled && settings.telegram_token && settings.telegram_chat_id) {
    channels.push("telegram");
    const result = await sendTelegram(settings.telegram_token, settings.telegram_chat_id, alert.text);
    if (!result.ok) errors.push(`telegram: ${result.error ?? "failed"}`);
  }

  if (settings?.email_alerts) {
    let to = (settings.alert_email ?? "").trim();
    if (!to && settings.user_id) {
      const row = await first<{ email: string }>(env, "SELECT email FROM users WHERE id = ?", [settings.user_id]);
      to = row?.email ?? "";
    }
    if (to) {
      channels.push("email");
      const subject = `raqib · ${alert.title}`;
      const result = await sendEmail(
        env,
        to,
        subject,
        emailHtml(alert.title, alert.text, alert.siteUrl ?? null),
        plainText(alert.text),
      );
      if (!result.ok) errors.push(`email: ${result.error ?? "failed"}`);
    }
  }

  if (settings?.webhook_enabled && settings.webhook_url) {
    channels.push("webhook");
    const result = await sendWebhook(settings.webhook_url, {
      event: "alert",
      title: alert.title,
      text: plainText(alert.text),
      site_id: alert.siteId,
      site_url: alert.siteUrl ?? null,
      incident_id: alert.incidentId,
      ts: now,
    });
    if (!result.ok) errors.push(`webhook: ${result.error ?? "failed"}`);
  }

  const channel = channels.length ? channels.join(",") : "app";
  await run(
    env,
    "INSERT INTO alerts (id, user_id, site_id, incident_id, channel, ts, ok, title, text, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [
      id,
      settings?.user_id ?? null,
      alert.siteId,
      alert.incidentId,
      channel,
      now,
      errors.length ? 0 : 1,
      alert.title,
      alert.text,
      errors.length ? errors.join("; ") : null,
    ],
  );
  return { channels, ok: errors.length === 0 };
}

/**
 * A maintenance window silences alerts for one site or for everything, until it
 * ends. Nothing is deleted: checks keep running and keep being recorded, so the
 * history after the window is honest about what happened during it.
 */
export async function alertsPaused(
  env: Env,
  userId: string,
  siteId: string,
  now: number,
): Promise<{ paused: boolean; until: number | null }> {
  const row = await first<{ ends_at: number }>(
    env,
    "SELECT ends_at FROM maintenance WHERE user_id = ? AND (site_id IS NULL OR site_id = ?) AND starts_at <= ? AND ends_at > ? ORDER BY ends_at DESC LIMIT 1",
    [userId, siteId, now, now],
  );
  return row ? { paused: true, until: row.ends_at } : { paused: false, until: null };
}
