import { all, batch, first, run, select } from "./db";
import { allCloudflare, auditSeo, checkHttp, checkLink, checkSsl, crawlLinks, hostOf, runCustomCheck } from "./checks";
import { auditSecurity } from "./security";
import { alertsPaused, deliverAlert, getSettings, randomId, type Settings } from "./alerts";
import { addSample } from "./latency";
import { confirmFromVantages, majorityUp, vantageLine, type VantageResult } from "./vantage";
import type { CustomCheck, Env, Incident, Site } from "./types";

const SLOW_MS = 4000;
const HTTP_BATCH = 12;
const HTTP_CONCURRENCY = 6;
const SSL_BATCH = 3;
const SEO_BATCH = 1;
const LINK_BATCH = 8;

type SettingsLookup = (userId: string) => Promise<Settings | null>;

/**
 * The per-site header that a site's own WAF rule can be told to let through.
 * Every check for that site carries it, so a site behind a bot wall is read
 * instead of guessed at.
 */
export function bypassHeaders(site: Pick<Site, "bypass_name" | "bypass_value">): Record<string, string> | null {
  const name = (site.bypass_name ?? "").trim();
  const value = (site.bypass_value ?? "").trim();
  if (!name || !value) return null;
  return { [name]: value };
}

export async function runScheduler(env: Env): Promise<void> {
  const now = Date.now();
  const cache = new Map<string, Settings | null>();
  const settingsFor: SettingsLookup = async (userId) => {
    if (!cache.has(userId)) cache.set(userId, await getSettings(env, userId));
    return cache.get(userId) ?? null;
  };

  await mark(env, "cron_last_at", String(now));
  const stages: [string, () => Promise<void>][] = [
    ["http", () => httpPass(env, now, settingsFor)],
    ["ssl", () => sslPass(env, now, settingsFor)],
    ["seo", () => seoPass(env, now, settingsFor)],
    ["links", () => linkPass(env, now, settingsFor)],
    ["custom", () => customPass(env, now, settingsFor)],
    ["security", () => securityPass(env, now, settingsFor)],
    ["backfill", () => backfillRollups(env)],
    ["backfill_hist", () => backfillHistograms(env)],
    ["prune", () => prune(env, now)],
  ];
  for (const [name, stage] of stages) {
    try {
      await stage();
      await mark(env, `cron_stage_${name}`, String(Date.now()));
    } catch (error) {
      await mark(env, `cron_error_${name}`, (error instanceof Error ? error.message : String(error)).slice(0, 300));
    }
  }
}

/* ------------------------------- uptime ------------------------------- */

async function httpPass(env: Env, now: number, settingsFor: SettingsLookup) {
  const due = await all<Site>(
    env,
    "SELECT * FROM sites WHERE enabled = 1 AND next_http_at <= ? ORDER BY next_http_at LIMIT ?",
    [now, HTTP_BATCH],
  );
  // Checks run side by side, so one slow host does not hold up the other eleven.
  await mapLimit(due, HTTP_CONCURRENCY, (site) => httpOne(env, site, settingsFor));
}

async function httpOne(env: Env, site: Site, settingsFor: SettingsLookup): Promise<void> {
  const extra = bypassHeaders(site);
  const previous = await first<{ detail: string | null; ts: number; ok: number; latency_ms: number | null }>(
    env,
    "SELECT detail, ts, ok, latency_ms FROM checks WHERE site_id = ? AND kind = 'http' ORDER BY ts DESC LIMIT 1",
    [site.id],
  );
  let result = await checkHttp(site.url, extra);
  if (!result.ok) {
    // One failed sample is not a site being down: a dropped connection, a slow
    // origin and a proxy hiccup all look the same as an outage. Ask once more,
    // and let the second answer be the one that counts.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const retry = await checkHttp(site.url, extra);
    if (retry.ok) result = retry;
  }

  // Still down: ask three places that are not this one. A monitor with a single
  // vantage point cannot tell "down" from "down from here", and that difference
  // is the whole value of the alert.
  let vantage: VantageResult | null = null;
  const localFailure = result.error;
  if (!result.ok) {
    vantage = await confirmFromVantages(site.url);
    if (majorityUp(vantage) === true && vantage) {
      const answered = vantage.nodes.filter((node) => node.ok);
      const times = answered.filter((node) => node.ms !== null).map((node) => node.ms as number).sort((a, b) => a - b);
      const remoteMedian = times.length ? times[Math.floor(times.length / 2)] : null;
      // The site answered somewhere, so the status code that counts is the one
      // a real visitor got, not the one this network was refused.
      const remoteStatus = answered.find((node) => node.status !== null)?.status ?? result.status;
      result = {
        ...result,
        ok: true,
        status: remoteStatus,
        error: null,
        latency: remoteMedian ?? previous?.latency_ms ?? result.latency,
      };
    }
  }

  const ts = Date.now();
  const slow = result.ok && result.latency > SLOW_MS;
  // Slow is a trend, not a sample: one 4-second answer from a cold cache is
  // not worth a message. Two in a row is.
  const slowBefore = !!previous && (previous.latency_ms ?? 0) > SLOW_MS;
  const slowConfirmed = slow && (!previous || slowBefore);
  const status = !result.ok ? "down" : slow ? "slow" : "up";
  const statusChanged = site.status !== status;
  const next = ts + Math.max(1, site.interval_minutes) * 60_000;
  const hour = Math.floor(ts / 3_600_000);
  const day = Math.floor(ts / 86_400_000);
  const vantageLineText = vantageLine(vantage);
  // When the site answered somewhere else, the local failure is still worth
  // recording: "down from here, up from three other places" is the useful fact.
  const localError =
    result.ok && vantageLineText && vantage && vantage.down > 0
      ? `${localFailure ?? "no answer from this network"} — ${vantageLineText}`
      : result.error;
  const detail = JSON.stringify({
    ttfb: result.ttfb,
    total: result.total,
    bytes: result.bytes,
    truncated: result.truncated,
    type: result.contentType,
    final: result.finalUrl,
    chain: result.chain.slice(0, 6),
    dns: result.dns,
    fingerprint: result.fingerprint,
    wall: result.wall,
    bypass: extra ? Object.keys(extra)[0] ?? null : null,
    vantage: vantage
      ? {
          up: vantage.up,
          down: vantage.down,
          answered: vantage.answered,
          link: vantage.link,
          nodes: vantage.nodes.slice(0, 4),
        }
      : null,
  });

  // The hourly and daily rollups keep a latency histogram next to the sum, so
  // the chart can show p95 instead of an average that hides the slow tail.
  const [hourRow, dayRow] = await select<[{ hist: string | null }[], { hist: string | null }[]]>(env, [
    { sql: "SELECT hist FROM rollup_hourly WHERE site_id = ? AND hour = ?", params: [site.id, hour] },
    { sql: "SELECT hist FROM rollup_daily WHERE site_id = ? AND day = ?", params: [site.id, day] },
  ]);
  const hourHist = addSample(hourRow?.[0]?.hist ?? null, result.latency);
  const dayHist = addSample(dayRow?.[0]?.hist ?? null, result.latency);

  await batch(env, [
    {
      sql: "INSERT INTO checks (site_id, kind, ts, ok, status_code, latency_ms, detail) VALUES (?, 'http', ?, ?, ?, ?, ?)",
      params: [site.id, ts, result.ok ? 1 : 0, result.status, result.latency, detail],
    },
    {
      sql: "UPDATE sites SET last_http_at = ?, last_status_code = ?, last_latency_ms = ?, last_error = ?, status = ?, status_since = ?, next_http_at = ? WHERE id = ?",
      params: [
        ts,
        result.status,
        result.latency,
        localError,
        status,
        statusChanged ? ts : site.status_since ?? ts,
        next,
        site.id,
      ],
    },
    {
      sql: `INSERT INTO rollup_hourly (site_id, hour, total, ok, sum_latency, max_latency, hist) VALUES (?, ?, 1, ?, ?, ?, ?)
            ON CONFLICT(site_id, hour) DO UPDATE SET total = total + 1, ok = ok + excluded.ok,
              sum_latency = sum_latency + excluded.sum_latency, max_latency = MAX(max_latency, excluded.max_latency),
              hist = excluded.hist`,
      params: [site.id, hour, result.ok ? 1 : 0, result.latency, result.latency, hourHist],
    },
    {
      sql: `INSERT INTO rollup_daily (site_id, day, total, ok, sum_latency, max_latency, hist) VALUES (?, ?, 1, ?, ?, ?, ?)
            ON CONFLICT(site_id, day) DO UPDATE SET total = total + 1, ok = ok + excluded.ok,
              sum_latency = sum_latency + excluded.sum_latency, max_latency = MAX(max_latency, excluded.max_latency),
              hist = excluded.hist`,
      params: [site.id, day, result.ok ? 1 : 0, result.latency, result.latency, dayHist],
    },
  ]);

  const settings = await settingsFor(site.user_id);
  const pause = await alertsPaused(env, site.user_id, site.id, ts);

  // What moved since the last check, said in full rather than "something changed".
  try {
    // A change only counts when there is a recent, comparable baseline behind
    // it. Comparing against a check from hours ago, or against an error page,
    // reports the site as it already was - which is how a change log turns into
    // noise and stops being read.
    const freshBaseline = !!previous && ts - previous.ts <= Math.max(3 * (site.interval_minutes || 5) * 60_000, 20 * 60_000);
    const comparable = !!previous && previous.ok === 1 && result.ok && !result.wall;
    const diffs = freshBaseline && comparable ? diffAgainst(previous?.detail ?? null, result) : [];
    if (diffs.length) {
      await batch(
        env,
        diffs.map((change) => ({
          sql: "INSERT INTO changes (site_id, kind, field, ts, old_value, new_value) VALUES (?, ?, ?, ?, ?, ?)",
          params: [site.id, change.kind, change.field, ts, change.from, change.to],
        })),
      );
      // A field that already changed in the last six hours does not get a second
      // message: a site whose headers flap between checks would otherwise page
      // him every few minutes. The log still records both, so nothing is hidden.
      const recently = await all<{ field: string }>(
        env,
        "SELECT DISTINCT field FROM changes WHERE site_id = ? AND ts > ? AND ts < ?",
        [site.id, ts - 6 * 3_600_000, ts],
      );
      const cooled = new Set(recently.map((row) => row.field));
      const worthTelling = diffs.filter(
        (change) => (change.kind !== "content" || change.alert === true) && !cooled.has(change.field),
      );
      if (worthTelling.length && !pause.paused) {
        const lines = worthTelling
          .slice(0, 5)
          .map((change) => `${escapeHtml(change.label)}: ${escapeHtml(change.from ?? "nothing")} → ${escapeHtml(change.to ?? "nothing")}`)
          .join("\n");
        await deliverAlert(env, settings, {
          siteId: site.id,
          incidentId: null,
          title: `${site.name} changed`,
          text: `🔵 <b>${escapeHtml(site.name)}</b> changed\n${lines}`,
          siteUrl: site.url,
        });
      }
    }
  } catch (error) {
    // A diff must never break a check, but it must not fail silently either.
    await mark(env, "change_error", (error instanceof Error ? error.stack ?? error.message : String(error)).slice(0, 400));
  }

  if (!result.ok) {
    const existing = await first<Incident>(
      env,
      "SELECT * FROM incidents WHERE site_id = ? AND kind = 'down' AND resolved_at IS NULL",
      [site.id],
    );
    if (!existing && !pause.paused) {
      const id = randomId("inc_");
      const summary = result.error ?? `HTTP ${result.status}`;
      await run(
        env,
        "INSERT INTO incidents (id, site_id, kind, severity, summary, started_at, meta) VALUES (?, ?, 'down', 'critical', ?, ?, ?)",
        [id, site.id, summary, Date.now(), JSON.stringify({ status: result.status, vantage })],
      );
      await deliverAlert(env, settings, {
        siteId: site.id,
        incidentId: id,
        title: `${site.name} is down`,
        text: `🔴 <b>${escapeHtml(site.name)}</b> is down\n${site.url}\n${escapeHtml(summary)}${
          vantageLineText ? `\n${escapeHtml(vantageLineText)}` : ""
        } · ${timeLabel(Date.now())}`,
        siteUrl: site.url,
      });
    }
  } else {
    const open = await first<Incident>(
      env,
      "SELECT * FROM incidents WHERE site_id = ? AND kind = 'down' AND resolved_at IS NULL",
      [site.id],
    );
    if (open) {
      await run(env, "UPDATE incidents SET resolved_at = ? WHERE id = ?", [Date.now(), open.id]);
      if (!settings || settings.notify_resolved) {
        await deliverAlert(env, settings, {
          siteId: site.id,
          incidentId: open.id,
          title: `${site.name} is back up`,
          text: `🟢 <b>${escapeHtml(site.name)}</b> is back up after ${durationLabel(Date.now() - open.started_at)}`,
          siteUrl: site.url,
        });
      }
    }
  }

  if (slowConfirmed) {
    const open = await first<Incident>(
      env,
      "SELECT * FROM incidents WHERE site_id = ? AND kind = 'slow' AND resolved_at IS NULL",
      [site.id],
    );
    if (!open && !pause.paused) {
      const id = randomId("inc_");
      await run(
        env,
        "INSERT INTO incidents (id, site_id, kind, severity, summary, started_at, meta) VALUES (?, ?, 'slow', 'warning', ?, ?, ?)",
        [
          id,
          site.id,
          `Responding in ${result.latency} ms`,
          Date.now(),
          JSON.stringify({ latency: result.latency }),
        ],
      );
      await deliverAlert(env, settings, {
        siteId: site.id,
        incidentId: id,
        title: `${site.name} is slow`,
        text: `🟠 <b>${escapeHtml(site.name)}</b> is slow\n${site.url}\n${result.latency} ms (threshold ${SLOW_MS} ms)`,
        siteUrl: site.url,
      });
    }
  } else if (result.ok) {
    const open = await first<Incident>(
      env,
      "SELECT * FROM incidents WHERE site_id = ? AND kind = 'slow' AND resolved_at IS NULL",
      [site.id],
    );
    if (open) {
      await run(env, "UPDATE incidents SET resolved_at = ? WHERE id = ?", [Date.now(), open.id]);
    }
  }
}

/* --------------------------------- SSL -------------------------------- */

async function sslPass(env: Env, now: number, settingsFor: SettingsLookup) {
  const due = await all<Site>(
    env,
    "SELECT * FROM sites WHERE enabled = 1 AND next_ssl_at <= ? ORDER BY next_ssl_at LIMIT ?",
    [now, SSL_BATCH],
  );

  await mapLimit(due, 2, async (site) => {
    const host = hostOf(site.url);
    const result = await checkSsl(host);
    const next = Date.now() + 12 * 3_600_000;
    await run(env, "UPDATE sites SET next_ssl_at = ? WHERE id = ?", [next, site.id]);

    if (!result.ok || result.notAfter === null) {
      await run(
        env,
        "INSERT INTO ssl_certs (site_id, not_after, issuer, checked_at, ok, note) VALUES (?, NULL, NULL, ?, 0, ?) ON CONFLICT(site_id) DO UPDATE SET checked_at = excluded.checked_at, ok = 0, note = excluded.note",
        [site.id, Date.now(), result.note ?? "unavailable"],
      );
      return;
    }

    await run(
      env,
      "INSERT INTO ssl_certs (site_id, not_after, issuer, checked_at, ok, note) VALUES (?, ?, ?, ?, 1, NULL) ON CONFLICT(site_id) DO UPDATE SET not_after = excluded.not_after, issuer = excluded.issuer, checked_at = excluded.checked_at, ok = 1, note = NULL",
      [site.id, result.notAfter, result.issuer, Date.now()],
    );
    await run(
      env,
      "INSERT INTO checks (site_id, kind, ts, ok, status_code, latency_ms, detail) VALUES (?, 'ssl', ?, 1, NULL, NULL, ?)",
      [site.id, Date.now(), JSON.stringify({ notAfter: result.notAfter, issuer: result.issuer })],
    );

    const daysLeft = Math.floor((result.notAfter - Date.now()) / 86_400_000);
    const settings = await settingsFor(site.user_id);
    const open = await first<Incident>(
      env,
      "SELECT * FROM incidents WHERE site_id = ? AND kind = 'ssl' AND resolved_at IS NULL",
      [site.id],
    );

    if (daysLeft <= site.ssl_warn_days) {
      if (!open) {
        const id = randomId("inc_");
        await run(
          env,
          "INSERT INTO incidents (id, site_id, kind, severity, summary, started_at, meta) VALUES (?, ?, 'ssl', 'warning', ?, ?, ?)",
          [
            id,
            site.id,
            daysLeft <= 0 ? "Certificate expired" : `Certificate expires in ${daysLeft} days`,
            Date.now(),
            JSON.stringify({ notAfter: result.notAfter }),
          ],
        );
        await deliverAlert(env, settings, {
          siteId: site.id,
          incidentId: id,
          title: `${site.name} certificate ${daysLeft <= 0 ? "expired" : "expiring"}`,
          text:
            daysLeft <= 0
              ? `🟣 <b>${escapeHtml(site.name)}</b> certificate has expired`
              : `🟣 <b>${escapeHtml(site.name)}</b> certificate expires in ${daysLeft} days\n${host}`,
          siteUrl: site.url,
        });
      }
    } else if (open) {
      await run(env, "UPDATE incidents SET resolved_at = ? WHERE id = ?", [Date.now(), open.id]);
    }
  });
}

/* --------------------------------- SEO -------------------------------- */

async function seoPass(env: Env, now: number, settingsFor: SettingsLookup) {
  const due = await all<Site>(
    env,
    "SELECT * FROM sites WHERE enabled = 1 AND next_seo_at <= ? ORDER BY next_seo_at LIMIT ?",
    [now, SEO_BATCH],
  );

  for (const site of due) {
    const report = await auditSeo(site.url, bypassHeaders(site));
    const next = Date.now() + 6 * 3_600_000;
    await run(env, "UPDATE sites SET next_seo_at = ? WHERE id = ?", [next, site.id]);
    if (!report.ok) continue;

    const previous = await first<{ score: number; data: string }>(
      env,
      "SELECT score, data FROM seo_snapshots WHERE site_id = ? ORDER BY ts DESC LIMIT 1",
      [site.id],
    );

    await run(
      env,
      "INSERT INTO seo_snapshots (site_id, ts, score, issues, data) VALUES (?, ?, ?, ?, ?)",
      [site.id, Date.now(), report.score, JSON.stringify(report.issues), JSON.stringify(report)],
    );
    await run(
      env,
      "INSERT INTO checks (site_id, kind, ts, ok, status_code, latency_ms, detail) VALUES (?, 'seo', ?, 1, NULL, NULL, ?)",
      [site.id, Date.now(), JSON.stringify({ score: report.score })],
    );

    const settings = await settingsFor(site.user_id);
    const open = await first<Incident>(
      env,
      "SELECT * FROM incidents WHERE site_id = ? AND kind = 'seo' AND resolved_at IS NULL",
      [site.id],
    );
    const previousScore = previous?.score ?? null;
    const dropped = previousScore !== null && report.score < previousScore - 10;
    const hasHigh = report.issues.some((issue) => issue.severity === "high");

    if ((dropped || (hasHigh && previousScore !== null)) && !open) {
      const id = randomId("inc_");
      const summary = dropped
        ? `SEO score dropped from ${previousScore} to ${report.score}`
        : report.issues.find((issue) => issue.severity === "high")?.message ?? "SEO problem found";
      await run(
        env,
        "INSERT INTO incidents (id, site_id, kind, severity, summary, started_at, meta) VALUES (?, ?, 'seo', 'warning', ?, ?, ?)",
        [id, site.id, summary, Date.now(), JSON.stringify({ score: report.score })],
      );
      await deliverAlert(env, settings, {
        siteId: site.id,
        incidentId: id,
        title: `${site.name} SEO dropped`,
        text: `🟡 <b>${escapeHtml(site.name)}</b> SEO\n${escapeHtml(summary)}`,
        siteUrl: site.url,
      });
    } else if (open && !dropped && !hasHigh) {
      await run(env, "UPDATE incidents SET resolved_at = ? WHERE id = ?", [Date.now(), open.id]);
    }
  }
}

/* ------------------------------ link crawl ----------------------------- */

async function linkPass(env: Env, now: number, settingsFor: SettingsLookup) {
  const crawlDue = await all<Site>(
    env,
    "SELECT * FROM sites WHERE enabled = 1 AND next_links_at <= ? ORDER BY next_links_at LIMIT 2",
    [now],
  );

  for (const site of crawlDue) {
    const crawl = await crawlLinks(site.url, bypassHeaders(site));
    if (crawl.wall) {
      // The site answers robots with a challenge, so there is nothing honest to
      // crawl. Keep what is already known and try again later rather than
      // reporting a site that has no links.
      await run(env, "UPDATE sites SET next_links_at = ? WHERE id = ?", [Date.now() + 6 * 3_600_000, site.id]);
      continue;
    }
    await run(env, "DELETE FROM links WHERE site_id = ?", [site.id]);
    if (crawl.links.length) {
      // One round trip for the whole crawl instead of one per link.
      await batch(
        env,
        crawl.links.map((url) => ({
          sql: "INSERT OR IGNORE INTO links (site_id, url, status, found_on) VALUES (?, ?, 'pending', ?)",
          params: [site.id, url, site.url],
        })),
      );
    }
    await run(env, "UPDATE sites SET next_links_at = ? WHERE id = ?", [Date.now() + 86_400_000, site.id]);
    await mark(
      env,
      `crawl_${site.id}`,
      JSON.stringify({ pages: crawl.pages, sitemap: crawl.sitemap, links: crawl.links.length, at: Date.now() }),
    );
  }

  const pending = await all<{ id: number; site_id: string; url: string }>(
    env,
    "SELECT id, site_id, url FROM links WHERE status = 'pending' ORDER BY id LIMIT ?",
    [LINK_BATCH],
  );

  const siteCache = new Map<string, Site | null>();
  for (const link of pending) {
    if (!siteCache.has(link.site_id)) {
      siteCache.set(link.site_id, await first<Site>(env, "SELECT * FROM sites WHERE id = ?", [link.site_id]));
    }
    const owner = siteCache.get(link.site_id) ?? null;
    const result = await checkLink(link.url, owner ? bypassHeaders(owner) : null);
    // "blocked" is its own answer: the link was not confirmed broken, it was
    // not confirmed either. It never alerts, and the dashboard says so.
    const status = result.wall ? "blocked" : result.ok ? "ok" : "broken";
    await run(
      env,
      "UPDATE links SET status = ?, http_status = ?, ok = ?, checked_at = ? WHERE id = ?",
      [status, result.status, result.ok ? 1 : 0, Date.now(), link.id],
    );
  }

  if (pending.length > 0) {
    const sites = [...new Set(pending.map((link) => link.site_id))];
    for (const siteId of sites) {
      const site = await first<Site>(env, "SELECT * FROM sites WHERE id = ?", [siteId]);
      if (!site) continue;
      const broken = await all<{ url: string; http_status: number | null }>(
        env,
        "SELECT url, http_status FROM links WHERE site_id = ? AND status = 'broken' LIMIT 20",
        [siteId],
      );
      const open = await first<Incident>(
        env,
        "SELECT * FROM incidents WHERE site_id = ? AND kind = 'links' AND resolved_at IS NULL",
        [siteId],
      );
      if (broken.length > 0 && !open) {
        const id = randomId("inc_");
        await run(
          env,
          "INSERT INTO incidents (id, site_id, kind, severity, summary, started_at, meta) VALUES (?, ?, 'links', 'warning', ?, ?, ?)",
          [
            id,
            siteId,
            `${broken.length} broken link${broken.length === 1 ? "" : "s"}`,
            Date.now(),
            JSON.stringify({ broken: broken.slice(0, 5) }),
          ],
        );
        const settings = await settingsFor(site.user_id);
        await deliverAlert(env, settings, {
          siteId,
          incidentId: id,
          title: `${site.name} has broken links`,
          text: `🟠 <b>${escapeHtml(site.name)}</b> has ${broken.length} broken link${broken.length === 1 ? "" : "s"}\n${escapeHtml(broken[0].url)}`,
          siteUrl: site.url,
        });
      } else if (broken.length === 0 && open) {
        await run(env, "UPDATE incidents SET resolved_at = ? WHERE id = ?", [Date.now(), open.id]);
      }
    }
  }
}

/* ----------------------------- custom checks ---------------------------- */

async function customPass(env: Env, now: number, settingsFor: SettingsLookup) {
  const due = await all<CustomCheck>(
    env,
    "SELECT * FROM custom_checks WHERE enabled = 1 AND next_at <= ? ORDER BY next_at LIMIT 12",
    [now],
  );
  await mapLimit(due, 4, (check) => customOne(env, check, settingsFor));
}

async function customOne(env: Env, check: CustomCheck, settingsFor: SettingsLookup): Promise<void> {
  const site = await first<Site>(env, "SELECT * FROM sites WHERE id = ?", [check.site_id]);
  const result = await runCustomCheck(check.kind, check.url, check.expect, site ? bypassHeaders(site) : null);
  const ts = Date.now();
  const next = ts + Math.max(1, check.interval_minutes) * 60_000;

  await batch(env, [
    {
      sql: "INSERT INTO checks (site_id, kind, ts, ok, status_code, latency_ms, detail) VALUES (?, 'custom', ?, ?, ?, ?, ?)",
      params: [
        check.site_id,
        ts,
        result.ok ? 1 : 0,
        result.status,
        result.ms,
        JSON.stringify({ check: check.id, name: check.name, kind: check.kind, note: result.note, final: result.finalUrl }),
      ],
    },
    {
      sql: "UPDATE custom_checks SET next_at = ?, last_ok = ?, last_note = ?, last_at = ?, last_ms = ? WHERE id = ?",
      params: [next, result.ok ? 1 : 0, result.note, ts, result.ms, check.id],
    },
  ]);

  if (!site) return;
  const open = await first<Incident>(
    env,
    "SELECT * FROM incidents WHERE site_id = ? AND kind = 'custom' AND ref = ? AND resolved_at IS NULL",
    [check.site_id, check.id],
  );

  if (!result.ok && !open) {
    const pause = await alertsPaused(env, check.user_id, check.site_id, ts);
    if (pause.paused) return;
    const settings = await settingsFor(check.user_id);
    const id = randomId("inc_");
    await run(
      env,
      "INSERT INTO incidents (id, site_id, kind, severity, summary, started_at, meta, ref) VALUES (?, ?, 'custom', 'warning', ?, ?, ?, ?)",
      [
        id,
        check.site_id,
        `${check.name}: ${result.note}`,
        ts,
        JSON.stringify({ check: check.id, note: result.note }),
        check.id,
      ],
    );
    await deliverAlert(env, settings, {
      siteId: check.site_id,
      incidentId: id,
      title: `${site.name} ${check.name} failed`,
      text: `🟠 <b>${escapeHtml(site.name)}</b> · ${escapeHtml(check.name)}\n${escapeHtml(result.note)}\n${check.url}`,
      siteUrl: site.url,
    });
  } else if (result.ok && open) {
    await run(env, "UPDATE incidents SET resolved_at = ? WHERE id = ?", [ts, open.id]);
  }
}

type Diff = { kind: string; field: string; label: string; from: string | null; to: string | null; alert?: boolean };

type StoredDetail = {
  fingerprint?: {
    title?: string | null;
    description?: string | null;
    h1?: number;
    words?: number;
    hash?: string;
    samples?: string[];
    proxied?: boolean;
    headers?: Record<string, string | null>;
  };
  dns?: { v4?: string[]; v6?: string[] };
  server?: string | null;
};

function diffAgainst(rawPrevious: string | null, result: { fingerprint: { title: string | null; description: string | null; h1: number; words: number; hash: string; samples: string[]; proxied: boolean; headers: Record<string, string | null> } | null; dns: { v4: string[]; v6: string[] } | null }): Diff[] {
  if (!rawPrevious || !result.fingerprint) return [];
  let previous: StoredDetail;
  try {
    previous = JSON.parse(rawPrevious) as StoredDetail;
  } catch {
    return [];
  }
  const before = previous.fingerprint;
  if (!before) return [];
  const now = result.fingerprint;
  const diffs: Diff[] = [];

  const add = (kind: string, field: string, label: string, from: unknown, to: unknown, alert = false) => {
    const a = from === undefined || from === null ? null : String(from);
    const b = to === undefined || to === null ? null : String(to);
    if (a === b) return;
    diffs.push({ kind, field, label, from: a, to: b, alert });
  };

  // A new title or meta description is a deliberate, meaningful edit, so it
  // rings. Body text stays quiet unless the page was mostly replaced.
  add("content", "title", "Title", before.title ?? null, now.title ?? null, true);
  add("content", "description", "Description", before.description ?? null, now.description ?? null, true);
  if (before.hash && before.hash !== now.hash && (before.title ?? null) === (now.title ?? null)) {
    // How much of the page is new? Small edits stay in the log; a page whose
    // text was mostly replaced is how defacement looks, so that one alerts.
    const beforeSamples = before.samples ?? [];
    const nowSamples = now.samples ?? [];
    const shared = nowSamples.filter((phrase) => beforeSamples.includes(phrase)).length;
    const overlap = beforeSamples.length && nowSamples.length ? shared / Math.min(beforeSamples.length, nowSamples.length) : 1;
    const replaced = Math.round((1 - overlap) * 100);
    const diff: Diff = {
      kind: "content",
      field: "body",
      label: replaced >= 50 ? "Page text replaced" : "Page text",
      from: `${before.words ?? 0} words`,
      to: `${now.words ?? 0} words${replaced > 0 ? ` (${replaced}% of the page replaced)` : ""}`,
      alert: replaced >= 50,
    };
    diffs.push(diff);
  }

  for (const [name, value] of Object.entries(now.headers ?? {})) {
    const beforeValue = before.headers?.[name] ?? null;
    if (["cache-control", "cf-cache-status"].includes(name)) continue;
    add(name === "server" ? "server" : "headers", name, name, beforeValue, value ?? null);
  }

  // A proxied site answers with a different anycast address on almost every
  // query. That is the proxy working, not the site changing, so addresses are
  // only compared when the site is not behind one - and when the proxy state
  // itself moves, that is the change worth reporting.
  const proxiedKnown = typeof before.proxied === "boolean";
  const proxiedBefore = before.proxied === true;
  const proxiedNow = now.proxied === true;
  if (proxiedKnown && proxiedBefore !== proxiedNow) {
    add("dns", "proxy", "Proxy", proxiedBefore ? "behind Cloudflare" : "direct to origin", proxiedNow ? "behind Cloudflare" : "direct to origin");
  } else if (proxiedKnown && !proxiedNow) {
    const beforeV4 = (previous.dns?.v4 ?? []).slice().sort();
    const nowV4 = (result.dns?.v4 ?? []).slice().sort();
    const beforeV6 = (previous.dns?.v6 ?? []).slice().sort();
    const nowV6 = (result.dns?.v6 ?? []).slice().sort();
    const rotating =
      (allCloudflare(beforeV4) && allCloudflare(nowV4)) || (allCloudflare(beforeV6) && allCloudflare(nowV6));
    if (!rotating) {
      add("dns", "a", "A record", beforeV4.join(", ") || null, nowV4.join(", ") || null);
      add("dns", "aaaa", "AAAA record", beforeV6.join(", ") || null, nowV6.join(", ") || null);
    }
  }

  return diffs;
}

/** Runs a list of async jobs with a fixed number in flight. */
async function mapLimit<T>(items: T[], limit: number, job: (item: T) => Promise<void>): Promise<void> {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      try {
        await job(items[index]);
      } catch {
        /* one failing site must not stop the rest of the pass */
      }
    }
  });
  await Promise.all(workers);
}

/* ------------------------------- security ------------------------------- */

async function securityPass(env: Env, now: number, settingsFor: SettingsLookup) {
  const due = await all<Site>(
    env,
    "SELECT * FROM sites WHERE enabled = 1 AND (next_security_at IS NULL OR next_security_at <= ?) ORDER BY COALESCE(next_security_at, 0) LIMIT 2",
    [now],
  );
  await mapLimit(due, 1, async (site) => {
    const report = await auditSecurity(site.url, bypassHeaders(site));
    await run(env, "UPDATE sites SET next_security_at = ? WHERE id = ?", [Date.now() + 86_400_000, site.id]);
    if (!report.ok) return;

    await run(
      env,
      "INSERT INTO security_snapshots (site_id, ts, score, data) VALUES (?, ?, ?, ?)",
      [site.id, Date.now(), report.score, JSON.stringify(report)],
    );

    const serious = report.leaks.filter((leak) => leak.serious);
    const open = await first<Incident>(
      env,
      "SELECT * FROM incidents WHERE site_id = ? AND kind = 'security' AND resolved_at IS NULL",
      [site.id],
    );

    if (serious.length && !open) {
      const pause = await alertsPaused(env, site.user_id, site.id, Date.now());
      if (pause.paused) return;
      const settings = await settingsFor(site.user_id);
      const id = randomId("inc_");
      const summary = `${serious.length} file${serious.length === 1 ? "" : "s"} exposed: ${serious
        .map((leak) => leak.path)
        .slice(0, 3)
        .join(", ")}`;
      await run(
        env,
        "INSERT INTO incidents (id, site_id, kind, severity, summary, started_at, meta) VALUES (?, ?, 'security', 'critical', ?, ?, ?)",
        [id, site.id, summary, Date.now(), JSON.stringify({ leaks: serious })],
      );
      await deliverAlert(env, settings, {
        siteId: site.id,
        incidentId: id,
        title: `${site.name} is exposing files`,
        text: `🔴 <b>${escapeHtml(site.name)}</b> is serving files it should not\n${escapeHtml(summary)}`,
        siteUrl: site.url,
      });
    } else if (!serious.length && open) {
      await run(env, "UPDATE incidents SET resolved_at = ? WHERE id = ?", [Date.now(), open.id]);
    }
  });
}

/* ------------------------------- backfill ------------------------------- */

/**
 * The raw checks already in the database predate the rollups. Fold them in once
 * so the thirty day view opens with real history instead of an empty chart.
 */
async function backfillRollups(env: Env): Promise<void> {
  const done = await first<{ value: string }>(env, "SELECT value FROM meta WHERE key = 'rollup_backfill_at'");
  if (done) return;
  await run(
    env,
    `INSERT INTO rollup_hourly (site_id, hour, total, ok, sum_latency, max_latency)
     SELECT site_id, CAST(ts / 3600000 AS INTEGER), COUNT(*), SUM(ok), SUM(COALESCE(latency_ms, 0)), MAX(COALESCE(latency_ms, 0))
     FROM checks WHERE kind = 'http'
     GROUP BY site_id, CAST(ts / 3600000 AS INTEGER)
     ON CONFLICT(site_id, hour) DO UPDATE SET total = excluded.total, ok = excluded.ok,
       sum_latency = excluded.sum_latency, max_latency = excluded.max_latency`,
  );
  await run(
    env,
    `INSERT INTO rollup_daily (site_id, day, total, ok, sum_latency, max_latency)
     SELECT site_id, CAST(ts / 86400000 AS INTEGER), COUNT(*), SUM(ok), SUM(COALESCE(latency_ms, 0)), MAX(COALESCE(latency_ms, 0))
     FROM checks WHERE kind = 'http'
     GROUP BY site_id, CAST(ts / 86400000 AS INTEGER)
     ON CONFLICT(site_id, day) DO UPDATE SET total = excluded.total, ok = excluded.ok,
       sum_latency = excluded.sum_latency, max_latency = excluded.max_latency`,
  );
  await mark(env, "rollup_backfill_at", String(Date.now()));
}

/**
 * The raw checks that are still on disk predate the histograms, so the tail of
 * the chart would open empty. Fold the last three days of samples into the
 * hourly and daily rollups once, then stop.
 */
async function backfillHistograms(env: Env): Promise<void> {
  const done = await first<{ value: string }>(env, "SELECT value FROM meta WHERE key = 'rollup_hist_backfill_at'");
  if (done) return;
  const since = Date.now() - 3 * 86_400_000;
  const rows = await all<{ site_id: string; ts: number; latency_ms: number | null }>(
    env,
    "SELECT site_id, ts, latency_ms FROM checks WHERE kind = 'http' AND ts >= ? AND latency_ms IS NOT NULL",
    [since],
  );
  const hours = new Map<string, string>();
  const days = new Map<string, string>();
  for (const row of rows) {
    const hourKey = `${row.site_id}:${Math.floor(row.ts / 3_600_000)}`;
    const dayKey = `${row.site_id}:${Math.floor(row.ts / 86_400_000)}`;
    hours.set(hourKey, addSample(hours.get(hourKey) ?? null, row.latency_ms));
    days.set(dayKey, addSample(days.get(dayKey) ?? null, row.latency_ms));
  }
  const statements: { sql: string; params: unknown[] }[] = [];
  for (const [key, hist] of hours) {
    const [siteId, hour] = key.split(":");
    statements.push({
      sql: "UPDATE rollup_hourly SET hist = ? WHERE site_id = ? AND hour = ?",
      params: [hist, siteId, Number(hour)],
    });
  }
  for (const [key, hist] of days) {
    const [siteId, day] = key.split(":");
    statements.push({
      sql: "UPDATE rollup_daily SET hist = ? WHERE site_id = ? AND day = ?",
      params: [hist, siteId, Number(day)],
    });
  }
  for (let i = 0; i < statements.length; i += 200) {
    await batch(env, statements.slice(i, i + 200));
  }
  await mark(env, "rollup_hist_backfill_at", String(Date.now()));
}

/* -------------------------------- pruning ------------------------------ */

async function prune(env: Env, now: number) {
  if (now % 3_600_000 > 120_000) return; // once an hour, in the first couple of minutes
  await run(env, "DELETE FROM checks WHERE kind = 'http' AND ts < ?", [now - 7 * 86_400_000]);
  await run(env, "DELETE FROM checks WHERE kind != 'http' AND ts < ?", [now - 30 * 86_400_000]);
  await run(env, "DELETE FROM rollup_hourly WHERE hour < ?", [Math.floor((now - 400 * 86_400_000) / 3_600_000)]);
  await run(env, "DELETE FROM maintenance WHERE ends_at < ?", [now - 7 * 86_400_000]);
  await run(env, "DELETE FROM changes WHERE ts < ?", [now - 90 * 86_400_000]);
  await run(env, "DELETE FROM security_snapshots WHERE ts < ?", [now - 60 * 86_400_000]);
  await run(env, "DELETE FROM alerts WHERE ts < ?", [now - 90 * 86_400_000]);
  await run(env, "DELETE FROM sessions WHERE expires_at < ?", [now]);
}

async function mark(env: Env, key: string, value: string): Promise<void> {
  try {
    await run(
      env,
      "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      [key, value],
    );
  } catch {
    /* never let bookkeeping break a run */
  }
}

/* -------------------------------- helpers ------------------------------ */

export function escapeHtml(input: string): string {
  return input.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function timeLabel(ts: number): string {
  return new Date(ts).toLocaleTimeString("en-GB", {
    timeZone: "Africa/Cairo",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function durationLabel(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours < 24) return rest ? `${hours}h ${rest}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}
