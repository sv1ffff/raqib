import { first, run } from "./db";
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

/** Writes the alert to the feed and pushes it to Telegram when configured. */
export async function deliverAlert(
  env: Env,
  settings: Settings | null,
  alert: { siteId: string | null; incidentId: string | null; title: string; text: string },
): Promise<void> {
  const id = randomId("alr_");
  const now = Date.now();
  let channel = "app";
  let ok = 1;
  let error: string | null = null;

  if (settings?.telegram_enabled && settings.telegram_token && settings.telegram_chat_id) {
    channel = "telegram";
    const result = await sendTelegram(settings.telegram_token, settings.telegram_chat_id, alert.text);
    ok = result.ok ? 1 : 0;
    error = result.error;
  }

  await run(
    env,
    "INSERT INTO alerts (id, site_id, incident_id, channel, ts, ok, title, text, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [id, alert.siteId, alert.incidentId, channel, now, ok, alert.title, alert.text, error],
  );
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
