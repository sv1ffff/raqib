import { first } from "./db";
import type { Env } from "./types";

/**
 * A badge is the most quotable thing this product says about a site, so it is
 * the one that must never flatter. It reads the stored status, and it refuses
 * to say "up" when the last check is older than a few intervals: a monitor that
 * stopped watching is not the same as a site that is fine.
 */
const STALE_FLOOR_MS = 15 * 60_000;

type SiteRow = {
  id: string;
  name: string;
  status: string;
  interval_minutes: number;
  last_http_at: number | null;
  enabled: number;
};

const COLOR = {
  up: "#2fbf6b",
  slow: "#e8912f",
  down: "#e0473c",
  unknown: "#6b6b73",
} as const;

const LABEL = { up: "up", slow: "slow", down: "down", unknown: "unknown" } as const;

const INK = "#08110b";
const SHELL = "#121319";
const TEXT = "#f4f3ef";

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Rough Verdana 11px advance, enough to size the boxes without a font engine. */
const textWidth = (value: string) => Math.round(value.length * 6.4) + 14;

export function renderBadge(state: keyof typeof LABEL, uptime: number | null): string {
  const left = "raqib";
  const right = uptime === null || state === "unknown" ? LABEL[state] : `${LABEL[state]} ${uptime.toFixed(1)}%`;
  const leftW = textWidth(left) + 8;
  const rightW = textWidth(right);
  const width = leftW + rightW;
  const height = 20;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" role="img" aria-label="raqib: ${escapeXml(right)}">
<title>raqib: ${escapeXml(right)}</title>
<rect width="${width}" height="${height}" rx="3" fill="${SHELL}"/>
<rect x="${leftW}" width="${rightW}" height="${height}" rx="3" fill="${COLOR[state]}"/>
<circle cx="9" cy="10" r="3" fill="${COLOR[state]}"/>
<text x="17" y="14" font-family="Verdana,DejaVu Sans,Geneva,sans-serif" font-size="11" fill="${TEXT}">${left}</text>
<text x="${leftW + rightW / 2}" y="14" text-anchor="middle" font-family="Verdana,DejaVu Sans,Geneva,sans-serif" font-size="11" fill="${state === "unknown" ? TEXT : INK}">${escapeXml(right)}</text>
</svg>`;
}

export async function badgeFor(env: Env, token: string): Promise<{ svg: string; status: number } | null> {
  if (!/^[a-z0-9]{6,32}$/i.test(token)) return null;
  const site = await first<SiteRow>(
    env,
    "SELECT id, name, status, interval_minutes, last_http_at, enabled FROM sites WHERE badge_token = ?",
    [token],
  );
  if (!site) return null;

  const now = Date.now();
  const freshWindow = Math.max(STALE_FLOOR_MS, (site.interval_minutes || 5) * 60_000 * 3);
  const fresh = site.enabled === 1 && site.last_http_at !== null && now - site.last_http_at <= freshWindow;

  const uptime = await first<{ total: number; ok: number }>(
    env,
    "SELECT SUM(total) AS total, SUM(ok) AS ok FROM rollup_daily WHERE site_id = ? AND day >= ?",
    [site.id, Math.floor((now - 30 * 86_400_000) / 86_400_000)],
  );
  const percent = uptime?.total ? ((uptime.ok ?? 0) / uptime.total) * 100 : null;

  let state: keyof typeof LABEL = "unknown";
  if (fresh) {
    state = site.status === "down" ? "down" : site.status === "slow" ? "slow" : site.status === "up" ? "up" : "unknown";
  }
  return { svg: renderBadge(state, state === "unknown" ? null : percent), status: 200 };
}
