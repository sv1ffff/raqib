export function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function initials(name) {
  const clean = String(name ?? "").replace(/^https?:\/\//, "").replace(/^www\./, "");
  const parts = clean.split(/[.\s-_]+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function ms(value) {
  if (value === null || value === undefined) return "—";
  if (value >= 1000) return (value / 1000).toFixed(value >= 10000 ? 0 : 1) + "s";
  return Math.round(value) + "ms";
}

export function pct(value) {
  if (value === null || value === undefined) return "—";
  return (Math.round(value * 10) / 10).toFixed(1) + "%";
}

export function timeAgo(ts) {
  if (!ts) return "—";
  const diff = Date.now() - ts;
  if (diff < 60_000) return "just now";
  const minutes = Math.round(diff / 60_000);
  if (minutes < 60) return minutes + "m ago";
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours + "h ago";
  const days = Math.round(hours / 24);
  return days + "d ago";
}

export function clockTime(ts) {
  if (!ts) return "—";
  return new Date(ts).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

export function dayLabel(ts) {
  const date = new Date(ts);
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${day}.${month}`;
}

export function duration(msValue) {
  const minutes = Math.max(1, Math.round(msValue / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

export const statusColor = {
  up: "var(--lime)",
  slow: "var(--orange)",
  down: "var(--purple)",
  unknown: "var(--dim)",
};

export const kindColor = {
  down: "var(--orange)",
  slow: "var(--lime)",
  ssl: "var(--purple)",
  seo: "var(--white)",
  links: "var(--lime-soft)",
};

export function avatar(name, cls = "") {
  return `<span class="avatar ${cls}">${esc(initials(name))}</span>`;
}

/* --------------------------------- charts -------------------------------- */

export function sparkline(points, { width = 420, height = 92 } = {}) {
  let values = points.map((p) => p.v).filter((v) => Number.isFinite(v));
  let series = points;
  if (!values.length) return `<div class="chart-empty">waiting for the first checks</div>`;
  const single = values.length === 1;
  if (single) {
    series = [{ t: points[0].t - 3_600_000, v: points[0].v }, points[0]];
    values = series.map((p) => p.v);
  }
  const max = Math.max(...values, 1);
  const min = Math.min(...values);
  const span = single ? Math.max(max, 1) : Math.max(1, max - min);
  const stepX = width / (series.length - 1);
  const toY = (v) => (single ? height * 0.55 : height - 10 - ((v - min) / span) * (height - 26));
  const path = series
    .map((p, i) => `${i === 0 ? "M" : "L"}${(i * stepX).toFixed(1)},${toY(p.v).toFixed(1)}`)
    .join(" ");
  const area = `${path} L${width},${height} L0,${height} Z`;
  return `
  <svg class="spark" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="sparkFill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="rgba(201,241,108,0.30)" />
        <stop offset="100%" stop-color="rgba(201,241,108,0)" />
      </linearGradient>
    </defs>
    <path d="${area}" fill="url(#sparkFill)" />
    <path d="${path}" fill="none" stroke="var(--lime)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
    ${single ? `<circle cx="${width - 3}" cy="${toY(values[0]).toFixed(1)}" r="4" fill="var(--lime)" />` : ""}
  </svg>`;
}

export function dotGrid(rows, { maxDots = 14 } = {}) {
  if (!rows.length) return `<div class="chart-empty">no checks yet</div>`;
  const cells = rows
    .map((row) => {
      const dots = row.results.slice(-maxDots);
      const pad = new Array(Math.max(0, maxDots - dots.length)).fill(null);
      return `<div class="dot-row">${pad
        .map(() => `<i class="dot dot-empty"></i>`)
        .join("")}${dots
        .map((value) => {
          const color = value === 1 ? "var(--lime)" : "var(--orange)";
          return `<i class="dot" style="background:${color}"></i>`;
        })
        .join("")}</div>`;
    })
    .join("");
  return `<div class="dot-grid">${cells}</div>`;
}

export function bars(items) {
  if (!items.length) return `<div class="chart-empty">no sites yet</div>`;
  const max = Math.max(...items.map((i) => i.latency), 100);
  return `<div class="bar-chart">${items
    .map((item) => {
      const height = Math.max(14, Math.round((item.latency / max) * 100));
      const color =
        item.status === "down"
          ? "var(--purple)"
          : item.status === "slow"
            ? "var(--orange)"
            : "var(--lime)";
      return `
      <div class="bar-col" title="${esc(item.name)} · ${ms(item.latency)}">
        ${avatar(item.name, "bar-avatar")}
        <div class="bar-track">
          <div class="bar" style="height:${height}%;background:${color}">
            <span class="bar-value">${item.latency >= 1000 ? (item.latency / 1000).toFixed(1) + "s" : item.latency + ""}</span>
          </div>
        </div>
      </div>`;
    })
    .join("")}</div>`;
}

export function timeline(incidents, { days = 7 } = {}) {
  const now = Date.now();
  const start = now - days * 86_400_000;
  const rows = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const dayStart = new Date(now - i * 86_400_000);
    dayStart.setHours(0, 0, 0, 0);
    rows.push(dayStart.getTime());
  }
  const rowFor = (ts) => {
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      if (ts >= rows[i]) return i;
    }
    return 0;
  };
  const body = rows
    .map((rowStart, index) => {
      const items = incidents.filter((incident) => rowFor(incident.started_at) === index);
      const pills = items
        .map((incident) => {
          const from = Math.max(0, (incident.started_at - rowStart) / 86_400_000) * 100;
          const endTs = incident.resolved_at ?? now;
          const to = Math.min(100, Math.max(from + 6, ((endTs - rowStart) / 86_400_000) * 100));
          const color = kindColor[incident.kind] ?? "var(--lime)";
          return `<span class="tl-pill" style="left:${from.toFixed(1)}%;width:${(to - from).toFixed(1)}%;background:${color}" title="${esc(incident.site_name)} · ${esc(incident.summary)}">
            <span class="tl-dot">${esc(initials(incident.site_name))}</span>
            <span class="tl-label">${esc(incident.site_name)}</span>
          </span>`;
        })
        .join("");
      return `<div class="tl-row"><span class="tl-date">${dayLabel(rowStart)}</span><div class="tl-track">${pills}</div></div>`;
    })
    .join("");
  const axis = `<div class="tl-axis"><span class="tl-date"></span><div class="tl-ticks">${[0, 6, 12, 18, 24]
    .map((hour) => `<span>${hour}</span>`)
    .join("")}</div></div>`;
  const legend = `<div class="legend">
      <span><i style="background:var(--orange)"></i>Down</span>
      <span><i style="background:var(--lime)"></i>Slow</span>
      <span><i style="background:var(--purple)"></i>SSL</span>
      <span><i style="background:var(--white)"></i>SEO</span>
      <span class="legend-total">Total: ${incidents.length}</span>
    </div>`;
  return `<div class="timeline">${body}${axis}${legend}</div>`;
}

export function statusPill(status) {
  const label = { up: "Up", slow: "Slow", down: "Down", unknown: "New", paused: "Paused" }[status] ?? status;
  return `<span class="pill pill-${status}"><i></i>${label}</span>`;
}

/* A real line chart: the shape of the last thirty days, with the axis of time
   under it. The sparkline answers "what happened in the last day"; this one
   answers "is it getting worse". */
export function lineChart(points, { width = 720, height = 190, tail = true } = {}) {
  const data = (points ?? []).filter((point) => Number.isFinite(point.v));
  if (data.length < 2) {
    return `<div class="chart-empty">Collecting history — the chart fills in as checks run.</div>`;
  }
  const tailData = tail ? data.filter((point) => Number.isFinite(point.p)) : [];
  const padLeft = 34;
  const padRight = 10;
  const padTop = 12;
  const padBottom = 26;
  const values = data.map((point) => point.v).concat(tailData.map((point) => point.p));
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = Math.max(1, max - min);
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const x = (index) => padLeft + (index / (data.length - 1)) * plotW;
  const y = (value) => padTop + (1 - (value - min) / span) * plotH;
  const path = (list, key) =>
    list.map((point, index) => `${index ? "L" : "M"}${x(index).toFixed(1)} ${y(point[key]).toFixed(1)}`).join(" ");
  const line = path(data, "v");
  const area = `${line} L${x(data.length - 1).toFixed(1)} ${padTop + plotH} L${padLeft} ${padTop + plotH} Z`;
  const ticks = [max, Math.round((max + min) / 2), min];
  const label = (ts) => {
    const date = new Date(ts);
    return `${String(date.getDate()).padStart(2, "0")}/${String(date.getMonth() + 1).padStart(2, "0")}`;
  };
  const stops = [0, Math.floor((data.length - 1) / 2), data.length - 1];
  const tailLine = tailData.length ? path(tailData, "p") : "";
  return `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Response time over time: average and p95">
  <defs><linearGradient id="chartfill" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#c6f24e" stop-opacity="0.28"/>
    <stop offset="100%" stop-color="#c6f24e" stop-opacity="0"/>
  </linearGradient></defs>
  ${ticks
    .map(
      (tick) =>
        `<line x1="${padLeft}" x2="${width - padRight}" y1="${y(tick).toFixed(1)}" y2="${y(tick).toFixed(1)}" stroke="#ffffff12" stroke-width="1"/>
         <text x="${padLeft - 6}" y="${(y(tick) + 4).toFixed(1)}" text-anchor="end" class="chart-tick">${Math.round(tick)}</text>`,
    )
    .join("")}
  <path d="${area}" fill="url(#chartfill)"/>
  ${tailLine ? `<path d="${tailLine}" fill="none" stroke="#ff9f45" stroke-width="1.6" stroke-dasharray="4 3" stroke-linejoin="round" opacity="0.85"/>` : ""}
  <path d="${line}" fill="none" stroke="#c6f24e" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
  ${stops
    .map(
      (index) =>
        `<text x="${x(index).toFixed(1)}" y="${height - 8}" text-anchor="${index === 0 ? "start" : index === data.length - 1 ? "end" : "middle"}" class="chart-tick">${label(data[index].t)}</text>`,
    )
    .join("")}
</svg>
<div class="chart-key">
  <span><i class="key-line key-avg"></i>average</span>
  ${tailData.length ? `<span><i class="key-line key-p95"></i>p95 — the slow tail</span>` : ""}
</div>`;
}

/* Thirty days as thirty marks: one glance at the days that were not perfect. */
export function uptimeStrip(days, { label = "30 days" } = {}) {
  const list = (days ?? []).slice(-30);
  if (!list.length) return `<div class="chart-empty">No daily history yet.</div>`;
  return `<div class="uptime-strip" role="img" aria-label="Daily uptime for the last ${list.length} days">
    ${list
      .map((day) => {
        const value = day.uptime;
        const tone = value === null ? "none" : value >= 99.5 ? "good" : value >= 98 ? "warn" : "bad";
        const date = new Date(day.day * 86_400_000).toISOString().slice(0, 10);
        return `<i class="strip-bar strip-${tone}" title="${date}: ${value === null ? "no checks" : value.toFixed(1) + "%"}"></i>`;
      })
      .join("")}
    <span class="strip-label">${esc(label)}</span>
  </div>`;
}
