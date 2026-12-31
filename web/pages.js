import {
  avatar,
  bars,
  clockTime,
  dayLabel,
  dotGrid,
  duration,
  esc,
  hostOf,
  ms,
  pct,
  sparkline,
  statusPill,
  timeAgo,
  timeline,
  kindColor,
  lineChart,
  uptimeStrip,
} from "./ui.js";

const dotsMenu = `<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>`;

function cardHead(title, extra = "") {
  return `<div class="card-head"><span class="card-title">${esc(title)}</span>${extra || dotsMenu}</div>`;
}

export function overviewPage(data) {
  const { stats, dots, bars: barItems, timeline: incidents, sites, alerts, series30 = [] } = data;
  const uptimeValue = stats.uptime30 === null ? "—" : pct(stats.uptime30);
  const upShare = stats.sites ? Math.round((stats.up / stats.sites) * 100) : 0;
  const issueShare = stats.sites ? Math.round(((stats.slow + stats.down) / stats.sites) * 100) : 0;

  return `
  <div class="page-head">
    <h1>Raqib</h1>
    <div class="head-controls">
      <span class="chip">Last 30 days</span>
      <span class="chip">Sites: ${stats.sites}</span>
      <button class="round-btn" id="refresh-btn" title="Refresh">
        <svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 0 1 13.7-5.7L20 8.5V4m0 0h-4.5M20 12a8 8 0 0 1-13.7 5.7L4 15.5V20m0 0h4.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>
      </button>
    </div>
  </div>

  <div class="grid">
    <section class="card card-uptime">
      ${cardHead("Uptime", `<span class="ghost-btn">${stats.checks30 ?? 0} checks / 30d</span>`)}
      <div class="metrics">
        <div class="metric">
          <span class="metric-value">${uptimeValue}</span>
          <span class="metric-label"><i class="tri tri-up"></i>30 days, all sites</span>
        </div>
        <div class="metric">
          <span class="metric-value accent-orange">${stats.p95 === null || stats.p95 === undefined ? "—" : ms(stats.p95)}</span>
          <span class="metric-label"><i class="tri tri-down"></i>p95 24h · avg ${stats.latency === null || stats.latency === undefined ? "—" : ms(stats.latency)}</span>
        </div>
      </div>
      ${lineChart(series30, { height: 200 })}
    </section>

    <section class="card card-status">
      ${cardHead("Status")}
      <div class="metrics">
        <div class="metric">
          <span class="metric-value">${upShare}%</span>
          <span class="metric-label"><i class="tri tri-up"></i>Sites up</span>
        </div>
        <div class="metric">
          <span class="metric-value accent-orange">${issueShare}%</span>
          <span class="metric-label"><i class="tri tri-down"></i>Need attention</span>
        </div>
      </div>
      ${dotGrid(dots)}
    </section>

    <section class="card card-timeline">
      ${cardHead("Incidents timeline")}
      ${
        incidents.length
          ? timeline(incidents)
          : `<div class="timeline-empty"><span>No incidents in the last 7 days</span></div>`
      }
    </section>

    <section class="card card-response">
      ${cardHead("Response time")}
      ${bars(barItems)}
      <div class="legend">
        <span><i style="background:var(--lime)"></i>Fast</span>
        <span><i style="background:var(--orange)"></i>Slow</span>
        <span><i style="background:var(--purple)"></i>Down</span>
        <span class="legend-total">Checks: ${stats.checks}</span>
      </div>
    </section>

    <section class="card card-sites">
      ${cardHead("Sites", `<button class="ghost-btn" id="add-site-btn">+ Add site</button>`)}
      <div class="site-list">
        ${
          sites.length
            ? sites
                .map(
                  (site) => `
          <a class="site-row" href="/sites/${esc(site.id)}">
            ${avatar(site.name)}
            <span class="site-main">
              <strong>${esc(site.name)}</strong>
              <span>${esc(hostOf(site.url))}</span>
            </span>
            ${site.enabled ? statusPill(site.status) : `<span class="pill pill-paused"><i></i>Paused</span>`}
            <span class="site-meta">${ms(site.latency)}</span>
            <span class="site-meta muted">p95 ${site.p95 === null || site.p95 === undefined ? "—" : ms(site.p95)}</span>
            <span class="site-meta">${site.uptime30 === null ? "—" : pct(site.uptime30)}<span class="muted"> 30d</span></span>
            <span class="site-meta">${site.ssl_days === null ? "SSL —" : `SSL ${site.ssl_days}d`}</span>
            <span class="site-meta muted">${timeAgo(site.last_http_at)}</span>
          </a>`,
                )
                .join("")
            : `<div class="empty">No sites yet. Add the first one.</div>`
        }
      </div>
    </section>

    <section class="card card-alerts">
      ${cardHead("Latest alerts", `<a class="ghost-btn" href="/alerts">All alerts</a>`)}
      <div class="alert-list">
        ${
          alerts.length
            ? alerts
                .map(
                  (alert) => `
          <div class="alert-row">
            <span class="alert-dot ${alert.ok ? "ok" : "fail"}"></span>
            <span class="alert-text">${esc(alert.title)}</span>
            <span class="alert-time">${timeAgo(alert.ts)}</span>
          </div>`,
                )
                .join("")
            : `<div class="empty">No alerts yet. You will hear from raqib here and on Telegram.</div>`
        }
      </div>
    </section>
  </div>`;
}

export function sitesPage(sites) {
  return `
  <div class="page-head">
    <h1>Sites</h1>
    <div class="head-controls">
      <button class="chip chip-action" id="add-site-btn">+ Add site</button>
    </div>
  </div>
  <div class="grid">
    <section class="card card-full">
      ${cardHead("All sites")}
      <div class="site-list">
        ${
          sites.length
            ? sites
                .map(
                  (site) => `
          <a class="site-row" href="/sites/${esc(site.id)}">
            ${avatar(site.name)}
            <span class="site-main">
              <strong>${esc(site.name)}</strong>
              <span>${esc(site.url)}</span>
            </span>
            ${site.enabled ? statusPill(site.status) : `<span class="pill pill-paused"><i></i>Paused</span>`}
            <span class="site-meta">${ms(site.last_latency_ms)}</span>
            <span class="site-meta muted">every ${site.interval_minutes}m</span>
            <span class="site-meta muted">${timeAgo(site.last_http_at)}</span>
          </a>`,
                )
                .join("")
            : `<div class="empty">No sites yet.</div>`
        }
      </div>
    </section>
  </div>`;
}

export function sitePage(data) {
  const { site, ssl, seo, incidents, checks, uptime, links, series30 = [], days = [], latest, customChecks = [], maintenance = [], badge, security, changes = [] } = data;
  const sec = security?.report;
  const secHeaders = sec?.headers ?? [];
  const secLeaks = (sec?.leaks ?? []).filter((leak) => leak.serious);
  const uptimeOf = (window) => (window && window.uptime !== null && window.uptime !== undefined ? pct(window.uptime) : "—");
  // Show the widest window that actually has checks in it, and say which one it is.
  const best = uptime.d30 ?? uptime.d7 ?? uptime.d1 ?? null;
  const bestLabel = uptime.d30 ? "Last 30 days" : uptime.d7 ? "Last 7 days" : uptime.d1 ? "Last 24 hours" : "No checks yet";
  const activeWindow = (maintenance ?? []).find((row) => row.ends_at > Date.now());
  const badgeUrl = `${location.origin}${badge?.path ?? ""}`;
  const sslDays = ssl?.not_after ? Math.floor((ssl.not_after - Date.now()) / 86_400_000) : null;
  const seoCurrent = seo?.current;
  const seoDelta = seoCurrent && seo.previous ? seoCurrent.score - seo.previous.score : null;
  const broken = links.broken ?? [];
  // Where else the last check was confirmed, when this network did not see the site.
  const vantage = latest?.vantage ?? null;
  const vantageNote = vantage && vantage.answered
    ? `<p class="vantage-line">Last check confirmed from <b>${vantage.up} of ${vantage.answered}</b> other locations${
        vantage.link ? ` · <a href="${esc(vantage.link)}" target="_blank" rel="noreferrer">see the report</a>` : ""
      }</p>`
    : "";
  const checksRows = checks
    .slice(0, 24)
    .map(
      (check) => `
    <div class="check-row">
      <span class="check-dot ${check.ok ? "ok" : "fail"}"></span>
      <span class="check-time">${clockTime(check.ts)}</span>
      <span class="check-code">${check.status_code ?? "—"}</span>
      <span class="check-latency">${ms(check.latency_ms)}</span>
      <span class="check-note muted">${esc(check.detail ?? "")}</span>
    </div>`,
    )
    .join("");

  return `
  <div class="page-head">
    <div class="head-title">
      <a class="back" href="/">←</a>
      <h1>${esc(site.name)}</h1>
    </div>
    <div class="head-controls">
      <a class="chip" href="${esc(site.url)}" target="_blank" rel="noreferrer">${esc(hostOf(site.url))}</a>
      <button class="chip chip-action" id="check-now">Check now</button>
      <button class="chip chip-action" id="pause-alerts">${activeWindow ? "Alerts paused" : "Pause alerts"}</button>
      <button class="round-btn" id="site-menu" title="Site settings">${dotsMenu}</button>
    </div>
  </div>

  <div class="grid">
    <section class="card card-uptime">
      ${cardHead("Uptime", activeWindow ? `<span class="ghost-btn">paused until ${clockTime(activeWindow.ends_at)}</span>` : "")}
      <div class="metrics">
        <div class="metric">
          <span class="metric-value">${uptimeOf(best)}</span>
          <span class="metric-label"><i class="tri tri-up"></i>${bestLabel}</span>
        </div>
        <div class="metric">
          <span class="metric-value accent-orange">${site.last_latency_ms === null ? "—" : ms(site.last_latency_ms)}</span>
          <span class="metric-label"><i class="tri tri-down"></i>Response (TTFB)</span>
        </div>
      </div>
      <div class="stat-strip">
        <span><b>24h</b> ${uptimeOf(uptime.d1)}</span>
        <span><b>7d</b> ${uptimeOf(uptime.d7)}</span>
        <span><b>p95 24h</b> ${uptime.d1?.p95 === null || uptime.d1?.p95 === undefined ? "—" : ms(uptime.d1.p95)}</span>
        <span><b>p95 7d</b> ${uptime.d7?.p95 === null || uptime.d7?.p95 === undefined ? "—" : ms(uptime.d7.p95)}</span>
        <span><b>checks 30d</b> ${uptime.d30?.checks ?? 0}</span>
        <span><b>HTTP</b> ${site.last_status_code ?? "—"}</span>
      </div>
      ${vantageNote}
      ${lineChart(series30, { height: 180 })}
      ${uptimeStrip(days)}
    </section>

    <section class="card card-status">
      ${cardHead("Certificate")}
      <div class="metrics">
        <div class="metric">
          ${
            sslDays === null
              ? `<span class="metric-value metric-quiet">checking</span>`
              : `<span class="metric-value ${sslDays < 14 ? "accent-orange" : ""}">${sslDays}d</span>`
          }
          <span class="metric-label"><i class="tri tri-up"></i>Until expiry</span>
        </div>
      </div>
      <div class="kv">
        <span>Issuer</span><b>${esc(ssl?.issuer || "not reported")}</b>
        <span>Checked</span><b>${timeAgo(ssl?.checked_at)}</b>
        <span>Warning</span><b>${site.ssl_warn_days} days before</b>
        <span>TLS version</span><b class="muted">not observable from here</b>
      </div>
    </section>

    <section class="card card-timeline">
      ${cardHead("Incidents")}
      ${
        incidents.length
          ? `<div class="incident-list">${incidents
              .slice(0, 8)
              .map(
                (incident) => `
          <div class="incident-row">
            <span class="incident-bar" style="background:${kindColor[incident.kind] ?? "var(--lime)"}"></span>
            <span class="incident-main">
              <strong>${esc(incident.summary)}</strong>
              <span>${esc(incident.kind)} · ${dayLabel(incident.started_at)} ${clockTime(incident.started_at)}</span>
            </span>
            <span class="incident-state ${incident.resolved_at ? "resolved" : "open"}">${
              incident.resolved_at ? duration(incident.resolved_at - incident.started_at) : "open"
            }</span>
          </div>`,
              )
              .join("")}</div>`
          : `<div class="empty">No incidents. Clean record.</div>`
      }
    </section>

    <section class="card card-response">
      ${cardHead("SEO health")}
      ${
        seoCurrent
          ? `<div class="metrics">
              <div class="metric">
                <span class="metric-value">${seoCurrent.score}<small>/100</small></span>
                <span class="metric-label"><i class="tri ${seoDelta !== null && seoDelta < 0 ? "tri-down" : "tri-up"}"></i>${
                  seoDelta === null ? "Score" : (seoDelta > 0 ? "+" : "") + seoDelta + " since last"
                }</span>
              </div>
              <div class="metric">
                <span class="metric-value accent-orange">${seoCurrent.issues.length}</span>
                <span class="metric-label"><i class="tri tri-down"></i>Issues</span>
              </div>
            </div>
            <div class="issue-list">
              ${
                seoCurrent.issues.length
                  ? seoCurrent.issues
                      .map(
                        (issue) =>
                          `<span class="issue issue-${issue.severity}">${esc(issue.message)}</span>`,
                      )
                      .join("")
                  : `<span class="issue issue-ok">No SEO issues found</span>`
              }
            </div>
            <div class="kv">
              <span>Title</span><b>${esc(seoCurrent.data.title ?? "—")}</b>
              <span>Sitemap</span><b>${seoCurrent.data.sitemapUrls ?? 0} urls</b>
              <span>robots.txt</span><b>${seoCurrent.data.robotsTxt ? "found" : "missing"}</b>
            </div>`
          : `<div class="empty">SEO audit runs within the next hour.</div>`
      }
    </section>

    <section class="card card-sites">
      ${cardHead("Broken links", `<span class="ghost-btn">${broken.length} broken</span>`)}
      ${
        broken.length
          ? `<div class="link-list">${broken
              .slice(0, 10)
              .map(
                (link) =>
                  `<div class="link-row"><span class="check-code">${link.http_status ?? "—"}</span><span class="link-url">${esc(link.url)}</span></div>`,
              )
              .join("")}</div>`
          : `<div class="empty">${
              links.counts?.blocked
                ? `${links.counts.blocked} link${links.counts.blocked === 1 ? "" : "s"} sit behind bot protection, so they could not be checked.`
                : "No broken links found in the last crawl."
            }</div>`
      }
    </section>

    <section class="card card-sites">
      ${cardHead("Delivery", `<span class="ghost-btn">last check</span>`)}
      ${
        latest
          ? `<div class="kv">
        <span>TTFB</span><b>${latest.ttfb === null || latest.ttfb === undefined ? "—" : ms(latest.ttfb)}</b>
        <span>Total</span><b>${latest.total === undefined ? "—" : ms(latest.total)}</b>
        <span>Page weight</span><b>${latest.bytes ? `${Math.round(Number(latest.bytes) / 1024)} KB${latest.truncated ? "+" : ""}` : "—"}</b>
        <span>DNS</span><b>${latest.dns?.ms === null || latest.dns?.ms === undefined ? "—" : ms(latest.dns.ms)}</b>
        <span>IPv6</span><b>${latest.dns ? (latest.dns.v6 && latest.dns.v6.length ? latest.dns.v6[0] : "no AAAA record") : "—"}</b>
        <span>IPv4</span><b>${latest.dns?.v4?.length ? latest.dns.v4.slice(0, 2).join(", ") : "—"}</b>
        <span>Redirects</span><b>${latest.chain && latest.chain.length > 1 ? `${latest.chain.length - 1} hop${latest.chain.length > 2 ? "s" : ""}` : "none"}</b>
        <span>Content</span><b>${esc(String(latest.type ?? "—").split(";")[0])}</b>
      </div>
      ${
        latest.chain && latest.chain.length > 1
          ? `<div class="link-list">${latest.chain
              .map(
                (hop) =>
                  `<div class="link-row"><span class="check-code">${hop.status}</span><span class="link-url">${esc(hop.url)}</span><span class="muted">${hop.ms} ms</span></div>`,
              )
              .join("")}</div>`
          : ""
      }`
          : `<div class="empty">The next check fills this in.</div>`
      }
    </section>

    <section class="card card-sites">
      ${cardHead("Custom checks", `<button class="ghost-btn" id="add-custom-check">+ Add check</button>`)}
      <div class="custom-list">
        ${
          customChecks.length
            ? customChecks
                .map(
                  (check) => `
          <div class="custom-row">
            <span class="check-dot ${check.last_ok === null ? "idle" : check.last_ok ? "ok" : "fail"}"></span>
            <span class="custom-main">
              <strong>${esc(check.name)}</strong>
              <span>${esc(check.kind)} · ${esc(check.expect || check.url)}</span>
            </span>
            <span class="custom-note muted">${esc(check.last_note || "not run yet")}</span>
            <button class="icon-btn" data-run-check="${esc(check.id)}" title="Run now">↻</button>
            <button class="icon-btn" data-delete-check="${esc(check.id)}" title="Delete">×</button>
          </div>`,
                )
                .join("")
            : `<div class="empty">No custom checks yet. A phrase that must appear, a JSON endpoint, or a redirect that must land somewhere.</div>`
        }
      </div>
      <form class="check-form" id="custom-check-form" hidden>
        <input name="name" placeholder="Name (e.g. pricing page shows €)" maxlength="60" />
        <select name="kind">
          <option value="contains">Page contains</option>
          <option value="json">JSON endpoint</option>
          <option value="redirect">Redirect lands on</option>
        </select>
        <input name="url" placeholder="https://example.com/path" required />
        <input name="expect" placeholder="text, JSON fragment, or final URL" />
        <input name="interval_minutes" type="number" min="1" max="1440" value="5" />
        <button class="chip chip-action" type="submit">Add</button>
      </form>
    </section>

    <section class="card card-sites">
      ${cardHead("Security", `<span class="ghost-btn">${security ? `${security.score}/100` : "first scan queued"}</span>`)}
      ${
        sec
          ? `<div class="stat-strip">
        <span><b>headers</b> ${secHeaders.filter((h) => h.ok).length}/${secHeaders.length}</span>
        <span><b>mixed content</b> ${sec.mixed?.count ?? 0}</span>
        <span><b>exposed files</b> ${secLeaks.length}</span>
        <span><b>mail</b> ${sec.email?.mailDomain ? (sec.email?.spf ? "SPF ok" : "no SPF") : "not a mail domain"}</span>
        <span><b>DMARC</b> ${sec.email?.mailDomain ? (sec.email?.dmarc ? "yes" : "no") : "—"}</span>
        <span><b>domain</b> ${sec.domain?.days === null || sec.domain?.days === undefined ? "—" : `${sec.domain.days}d`}</span>
      </div>
      <div class="issue-list">
        ${
          secHeaders
            .filter((h) => !h.ok)
            .map((h) => `<span class="issue issue-medium">missing ${esc(h.name)}</span>`)
            .join("") || `<span class="issue issue-ok">All five headers present</span>`
        }
        ${secLeaks.map((leak) => `<span class="issue issue-high">exposed ${esc(leak.path)}</span>`).join("")}
        ${sec.mixed?.count ? `<span class="issue issue-medium">${sec.mixed.count} http asset${sec.mixed.count === 1 ? "" : "s"} on an https page</span>` : ""}
      </div>
      <div class="kv">
        <span>Registrar</span><b>${esc(sec.domain?.registrar || "not reported")}</b>
        <span>Expires</span><b>${sec.domain?.expiresAt ? new Date(sec.domain.expiresAt).toISOString().slice(0, 10) : "not reported"}</b>
        <span>MX</span><b>${sec.email?.mx?.length ? esc(sec.email.mx.slice(0, 2).join(", ").slice(0, 46)) : "none — this domain does not handle mail"}</b>
        <span>SPF</span><b>${esc((sec.email?.spf || (sec.email?.mailDomain ? "none" : "not applicable")).slice(0, 46))}</b>
        <span>DMARC</span><b>${esc((sec.email?.dmarc || (sec.email?.mailDomain ? "none" : "not applicable")).slice(0, 46))}</b>
        <span>Scanned</span><b>${timeAgo(security.ts)}</b>
      </div>`
          : `<div class="empty">The first security scan runs within the day.</div>`
      }
    </section>

    <section class="card card-sites">
      ${cardHead("Changes", `<span class="ghost-btn">${changes.length} recorded</span>`)}
      ${
        changes.length
          ? `<div class="change-list">${changes
              .slice(0, 12)
              .map(
                (change) => `
          <div class="change-row">
            <span class="change-kind">${esc(change.kind)}</span>
            <span class="change-field">${esc(change.field)}</span>
            <span class="change-diff"><s>${esc((change.old_value ?? "nothing").slice(0, 80))}</s> → <b>${esc((change.new_value ?? "nothing").slice(0, 80))}</b></span>
            <span class="change-time muted">${timeAgo(change.ts)}</span>
          </div>`,
              )
              .join("")}</div>`
          : `<div class="empty">Nothing has changed since monitoring started. The first difference will be recorded here with both values.</div>`
      }
    </section>

    <section class="card card-sites">
      ${cardHead("Bot wall bypass", `<span class="ghost-btn">${site.bypass_name ? "on" : "not set"}</span>`)}
      <p class="hint">
        Some sites answer robots with a challenge page, so the SEO audit and the link crawl cannot read them.
        Set a header here, then add one rule on the site's own WAF to skip the challenge when that header is present.
        Every check raqib makes for this site carries it.
      </p>
      ${
        site.bypass_name && site.bypass_value
          ? `<div class="badge-box">
        <code class="bypass-code">${esc(site.bypass_name)}: ${esc(site.bypass_value)}</code>
        <button class="chip chip-action" id="copy-bypass">Copy</button>
      </div>
      <p class="muted badge-note">Cloudflare: Security → WAF → Custom rules → new rule, <code>http.request.headers["${esc(site.bypass_name)}"] eq "${esc(site.bypass_value)}"</code>, action <b>Skip</b>, skip <b>Managed Challenge</b> and <b>Browser Integrity Check</b>.</p>`
          : `<div class="empty">No bypass header yet. Generate one and the site stops being half blind.</div>`
      }
      <div class="row-actions">
        <button class="chip chip-action" id="generate-bypass">${site.bypass_name ? "Rotate header" : "Generate header"}</button>
        <button class="chip" id="test-bypass" ${site.bypass_name ? "" : "disabled"}>Test bypass</button>
        <span class="status-line" id="bypass-status"></span>
      </div>
    </section>

    <section class="card card-sites">
      ${cardHead("Badge", `<span class="ghost-btn">embed anywhere</span>`)}
      <div class="badge-box">
        <img src="${esc(badge?.path ?? "")}" alt="raqib badge for ${esc(site.name)}" height="20" />
        <input class="badge-input" readonly value="${esc(badgeUrl)}" />
        <button class="chip chip-action" id="copy-badge">Copy</button>
      </div>
      <p class="muted badge-note">Markdown: <code>![raqib](${esc(badgeUrl)})</code></p>
    </section>

    <section class="card card-alerts">
      ${cardHead("Recent checks")}
      <div class="check-list">${checksRows || `<div class="empty">No checks yet.</div>`}</div>
    </section>
  </div>`;
}

export function alertsPage(alerts) {
  return `
  <div class="page-head">
    <h1>Alerts</h1>
    <div class="head-controls"><span class="chip">${alerts.length} total</span></div>
  </div>
  <div class="grid">
    <section class="card card-full">
      ${cardHead("Alert history")}
      <div class="alert-feed">
        ${
          alerts.length
            ? alerts
                .map(
                  (alert) => `
          <div class="feed-row">
            <span class="alert-dot ${alert.ok ? "ok" : "fail"}"></span>
            <span class="feed-main">
              <strong>${esc(alert.title)}</strong>
              <span>${esc(alert.text.replace(/<[^>]+>/g, ""))}</span>
            </span>
            <span class="feed-meta">${esc(alert.channel)}</span>
            <span class="feed-meta muted">${timeAgo(alert.ts)}</span>
          </div>`,
                )
                .join("")
            : `<div class="empty">No alerts yet.</div>`
        }
      </div>
    </section>
  </div>`;
}

export function settingsPage(settings, user) {
  const connected = Boolean(settings?.telegram_token && settings?.telegram_chat_id && settings?.telegram_enabled);
  return `
  <div class="page-head">
    <h1>Settings</h1>
    <div class="head-controls"><span class="chip">${esc(user?.email ?? "")}</span></div>
  </div>
  <div class="grid">
    <section class="card card-half">
      ${cardHead("Telegram alerts")}
      <p class="hint">
        Create a bot with <a href="https://t.me/BotFather" target="_blank" rel="noreferrer">@BotFather</a> (send
        <code>/newbot</code>), paste the token here, send <code>/start</code> to your bot, then press connect.
      </p>
      <label class="field">
        <span>Bot token</span>
        <input id="tg-token" type="password" placeholder="${settings?.telegram_token ? "saved — paste a new one to replace" : "123456:ABC-DEF..."}" autocomplete="off" />
      </label>
      <div class="row-actions">
        <button class="chip chip-action" id="tg-connect">${connected ? "Reconnect" : "Connect"}</button>
        <button class="chip" id="tg-test" ${connected ? "" : "disabled"}>Send test</button>
        <span class="status-line" id="tg-status">${connected ? "Connected" : "Not connected"}</span>
      </div>
    </section>

    <section class="card card-half">
      ${cardHead("Alert rules")}
      <label class="field">
        <span>Repeat suppression</span>
        <input id="cooldown" type="number" min="1" max="1440" value="${settings?.cooldown_minutes ?? 30}" />
      </label>
      <label class="toggle">
        <input id="notify-resolved" type="checkbox" ${settings?.notify_resolved ? "checked" : ""} />
        <span>Tell me when a site recovers</span>
      </label>
      <div class="row-actions">
        <button class="chip chip-action" id="save-rules">Save</button>
        <span class="status-line" id="rules-status"></span>
      </div>
    </section>

    <section class="card card-half">
      ${cardHead("Email alerts")}
      <p class="hint">A second channel, so a Telegram outage is not a silent monitor. Sent from the same address the sign-in codes come from.</p>
      <label class="toggle">
        <input id="email-alerts" type="checkbox" ${settings?.email_alerts ? "checked" : ""} />
        <span>Send alerts by email</span>
      </label>
      <label class="field">
        <span>Send to</span>
        <input id="alert-email" type="email" value="${esc(settings?.alert_email ?? user?.email ?? "")}" placeholder="you@example.com" />
      </label>
      <div class="row-actions">
        <button class="chip chip-action" id="save-email">Save</button>
        <span class="status-line" id="email-status"></span>
      </div>
    </section>

    <section class="card card-half">
      ${cardHead("Webhook")}
      <p class="hint">Every alert is also a JSON POST to an address you choose, so it can land in Slack, Discord, a script, or anything that takes a request.</p>
      <label class="toggle">
        <input id="webhook-enabled" type="checkbox" ${settings?.webhook_enabled ? "checked" : ""} />
        <span>Post alerts to a webhook</span>
      </label>
      <label class="field">
        <span>Webhook address</span>
        <input id="webhook-url" value="${esc(settings?.webhook_url ?? "")}" placeholder="https://hooks.example.com/raqib" />
      </label>
      <div class="row-actions">
        <button class="chip chip-action" id="save-webhook">Save</button>
        <span class="status-line" id="webhook-status"></span>
      </div>
    </section>

    <section class="card card-half">
      ${cardHead("Account")}
      <div class="kv">
        <span>Email</span><b>${esc(user?.email ?? "")}</b>
        <span>Plan</span><b>Cloudflare free tier</b>
      </div>
      <div class="row-actions">
        <button class="chip" id="logout">Sign out</button>
      </div>
    </section>
  </div>`;
}

export function authPage(mode, options = {}) {
  const isSetup = mode === "setup";
  const isSignup = mode === "signup";
  const isVerify = mode === "verify";
  const isForgot = mode === "forgot";
  const isReset = mode === "reset";
  const email = options.email ?? "";
  const title = isSetup
    ? "Set up raqib"
    : isSignup
      ? "Create your account"
      : isVerify
        ? "Check your email"
        : isForgot
          ? "Forgot your password"
          : isReset
            ? "Set a new password"
            : "Welcome back";
  const sub = isSetup
    ? "This instance is yours. Choose the password you will sign in with."
    : isSignup
      ? "Watch up to three sites free. We will email you a code to confirm it is you."
      : isVerify
        ? `We sent a six digit code to ${esc(email)}. It expires in fifteen minutes.`
        : isForgot
          ? "Type the address you signed up with and we will email you a six digit code."
          : isReset
            ? `We sent a six digit code to ${esc(email)}. Enter it with your new password.`
            : "Sign in to see how your sites are doing.";

  const codeForm = (label, submit, extra) => `<form id="auth-form">
        <label class="field"><span>Six digit code</span><input id="auth-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required autofocus /></label>
        ${extra}
        <button class="chip chip-action wide" type="submit">${submit}</button>
        <p class="auth-error" id="auth-error"></p>
        <button class="link-btn" type="button" id="resend">Send a new code</button>
      </form>`;

  const body = isVerify
    ? codeForm("Six digit code", "Confirm", "")
    : isForgot
      ? `<form id="auth-form">
        <label class="field"><span>Email</span><input id="auth-email" type="email" autocomplete="username" required /></label>
        <button class="chip chip-action wide" type="submit">Send code</button>
        <p class="auth-error" id="auth-error"></p>
        <p class="auth-alt">Remembered it? <a href="/login">Sign in</a></p>
      </form>`
      : isReset
        ? codeForm(
            "Six digit code",
            "Set new password",
            `<label class="field"><span>New password</span><input id="auth-password" type="password" autocomplete="new-password" required minlength="8" /></label>`,
          )
        : `<form id="auth-form">
        <label class="field"><span>Email</span><input id="auth-email" type="email" autocomplete="username" required value="${esc(isSetup ? "santadisx@gmail.com" : email)}" /></label>
        <label class="field"><span>Password</span><input id="auth-password" type="password" autocomplete="${isSignup || isSetup ? "new-password" : "current-password"}" required minlength="8" /></label>
        ${isSignup ? `<div id="turnstile" class="turnstile"></div>` : ""}
        <button class="chip chip-action wide" type="submit">${isSetup ? "Create account" : isSignup ? "Create account" : "Sign in"}</button>
        <p class="auth-error" id="auth-error"></p>
        ${isSignup || isSetup ? "" : `<p class="auth-alt">No account yet? <a href="/signup">Create one</a> &middot; <a href="/forgot">Forgot your password?</a></p>`}
      </form>`;

  return `
  <div class="auth-wrap">
    <div class="auth-card">
      <div class="auth-logo">r</div>
      <h2>${title}</h2>
      <p class="hint">${sub}</p>
      ${body}
      ${isSignup ? `<p class="auth-alt">Already watching? <a href="/login">Sign in</a></p>` : ""}
    </div>
  </div>`;
}
