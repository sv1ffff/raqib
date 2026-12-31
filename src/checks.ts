export const USER_AGENT = "Raqib/1.0 (+https://raqib.saiff.cyou)";
const HTTP_TIMEOUT_MS = 15000;
const MAX_HTML_BYTES = 400_000;

/**
 * Cloudflare answers a robot with a wall instead of the site: a managed
 * challenge comes back 403, "I'm under attack" mode 503, a rate rule 429, and
 * every one of them carries the same "Just a moment..." page. None of that says
 * anything about whether a page exists. A monitor that reads it as a failure
 * reports broken links and outages nobody can see in a browser, so every check
 * asks this question first.
 */
const WALL_STATUSES = new Set([401, 403, 405, 429, 503]);

const WALL_MARKERS: RegExp[] = [
  /just a moment\.\.\./i,
  /checking your browser before accessing/i,
  /enable javascript and cookies to continue/i,
  /cf-browser-verification/i,
  /\/cdn-cgi\/challenge-platform/i,
  /cf_chl_/i,
  /attention required!?\s*\|\s*cloudflare/i,
  /verifying you are human/i,
  /ddos-guard/i,
];

const WALL_TITLES = /just a moment|attention required|security check|verifying you are human|access denied/i;

/**
 * The one extra header a site's own WAF can be told to let through. It travels
 * with every request raqib makes for that site - the uptime check, the SEO
 * audit, the crawl and the link checks - because a wall does not care which
 * check is asking.
 */
export type ExtraHeaders = Record<string, string> | null | undefined;

export type Wall = { wall: boolean; vendor: string | null };

/** Is this response a bot-protection interstitial rather than the site itself? */
export function detectWall(status: number | null, headers: Headers | null, body: string | null): Wall {
  if (headers?.get("cf-mitigated")) return { wall: true, vendor: "cloudflare" };
  const sample = (body ?? "").slice(0, 20_000);
  if (!sample) return { wall: false, vendor: null };
  const hit = WALL_MARKERS.find((marker) => marker.test(sample));
  if (!hit) return { wall: false, vendor: null };
  if (status !== null && status !== 200 && !WALL_STATUSES.has(status)) return { wall: false, vendor: null };
  if (status === 200) {
    // A page that merely talks about challenges is not one: only the
    // interstitial's own title counts.
    const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(sample)?.[1] ?? "";
    if (!WALL_TITLES.test(title)) return { wall: false, vendor: null };
  }
  return { wall: true, vendor: /ddos-guard/i.test(sample) ? "ddos-guard" : "cloudflare" };
}

export type Hop = { url: string; status: number; ms: number };

export type DnsInfo = { ms: number | null; v4: string[]; v6: string[]; error: string | null };

export type HttpResult = {
  ok: boolean;
  status: number | null;
  latency: number;
  error: string | null;
  /** Time to the first response header, in ms. This is the number that moves when a site gets slow. */
  ttfb: number | null;
  /** Time to the last byte we were willing to read, in ms. */
  total: number;
  bytes: number;
  truncated: boolean;
  chain: Hop[];
  dns: DnsInfo | null;
  contentType: string | null;
  finalUrl: string | null;
  /** What the page said and what the server answered with, for change detection. */
  fingerprint: Fingerprint | null;
  /** The answer was a bot-protection challenge, not the site: up, but unreadable. */
  wall: boolean;
};

export type Fingerprint = {
  title: string | null;
  description: string | null;
  h1: number;
  words: number;
  hash: string;
  /** A handful of phrases from the visible text, used to measure how much of the page was replaced. */
  samples: string[];
  /** Behind Cloudflare or not: a proxied site's addresses rotate by design. */
  proxied: boolean;
  headers: Record<string, string | null>;
};

const FINGERPRINT_HEADERS = [
  "server",
  "content-type",
  "cache-control",
  "x-powered-by",
  "cf-cache-status",
  "content-security-policy",
  "strict-transport-security",
  "x-frame-options",
  "referrer-policy",
];

const REDIRECT_MAX = 5;
const BODY_CAP = 512_000;

/**
 * DNS is measured against 1.1.1.1 over DoH, because a Worker's own fetch does
 * not expose the resolver step. It answers two questions: how long a lookup
 * takes, and whether the host has an IPv6 address at all.
 */
export async function resolveDns(host: string): Promise<DnsInfo> {
  const started = Date.now();
  const query = async (type: "A" | "AAAA"): Promise<string[]> => {
    const response = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`,
      {
        headers: { accept: "application/dns-json", "user-agent": USER_AGENT },
        signal: AbortSignal.timeout(6000),
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      return [];
    }
    const body = (await response.json()) as { Answer?: { data?: string }[] };
    return (body.Answer ?? []).map((row) => row.data ?? "").filter(Boolean);
  };
  try {
    const [v4, v6] = await Promise.all([query("A"), query("AAAA")]);
    return { ms: Date.now() - started, v4, v6, error: null };
  } catch (e) {
    return { ms: null, v4: [], v6: [], error: describeError(e) };
  }
}

export async function checkHttp(url: string, extra?: ExtraHeaders): Promise<HttpResult> {
  const started = Date.now();
  const dnsPromise = resolveDns(hostOf(url));
  const chain: Hop[] = [];
  let current = url;
  let response: Response | null = null;
  let error: string | null = null;
  let ttfb: number | null = null;

  for (let hop = 0; hop <= REDIRECT_MAX; hop += 1) {
    const hopStart = Date.now();
    try {
      response = await fetch(current, {
        method: "GET",
        redirect: "manual",
        headers: {
          "user-agent": USER_AGENT,
          accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
          "cache-control": "no-cache",
          ...(extra ?? {}),
        },
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
        cf: { cacheTtl: 0, cacheEverything: false },
      } as RequestInit);
    } catch (e) {
      error = describeError(e);
      response = null;
      break;
    }
    if (ttfb === null) ttfb = Date.now() - started;
    chain.push({ url: current, status: response.status, ms: Date.now() - hopStart });
    const location = response.headers.get("location");
    const redirecting = response.status >= 300 && response.status < 400 && !!location;
    if (!redirecting) break;
    try {
      await response.body?.cancel();
    } catch {
      /* already consumed */
    }
    if (hop === REDIRECT_MAX) break;
    try {
      current = new URL(location as string, current).toString();
    } catch {
      break;
    }
  }

  let bytes = 0;
  let truncated = false;
  let contentType: string | null = null;
  let fingerprint: Fingerprint | null = null;
  let pageText = "";
  if (response) {
    contentType = response.headers.get("content-type");
    const declared = Number(response.headers.get("content-length") ?? "");
    const looksHtml = /text\/html/i.test(contentType ?? "");
    if (Number.isFinite(declared) && declared > 0 && !looksHtml) {
      bytes = declared;
      truncated = declared > BODY_CAP;
      try {
        await response.body?.cancel();
      } catch {
        /* nothing to cancel */
      }
    } else if (response.body) {
      const chunks: Uint8Array[] = [];
      const reader = response.body.getReader();
      try {
        while (bytes < BODY_CAP) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (looksHtml && bytes <= BODY_CAP) chunks.push(value);
        }
        truncated = bytes >= BODY_CAP;
        await reader.cancel();
        if (looksHtml && chunks.length) {
          const text = new TextDecoder().decode(concat(chunks)).slice(0, BODY_CAP);
          pageText = text;
          fingerprint = fingerprintOf(text, response.headers);
        }
      } catch {
        /* body ended early */
      }
    }
  }

  const total = Date.now() - started;
  const status = response ? response.status : null;
  const blocked = status === 401 || status === 403 || status === 429;
  const wall = detectWall(status, response?.headers ?? null, pageText);
  const ok = wall.wall || (status !== null && status >= 200 && status < 400) || blocked;
  let dns: DnsInfo | null = null;
  try {
    dns = await dnsPromise;
  } catch {
    dns = null;
  }

  return {
    ok,
    status,
    latency: ttfb ?? total,
    error: ok
      ? wall.wall
        ? null
        : blocked
          ? `http ${status} — access blocked`
          : null
      : error ?? httpError(status),
    ttfb,
    total,
    bytes,
    truncated,
    chain,
    dns,
    contentType,
    finalUrl: chain.length ? chain[chain.length - 1].url : null,
    // A challenge page is not the site's content, so it must never become the
    // baseline the next change is measured against.
    fingerprint: wall.wall ? null : fingerprint,
    wall: wall.wall,
  };
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function fingerprintOf(html: string, headers: Headers): Fingerprint {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.replace(/\s+/g, " ").trim() ?? null;
  const description =
    /<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i.exec(html)?.[1]?.trim() ?? null;
  const h1 = (html.match(/<h1[\s>]/gi) ?? []).length;
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const words = text ? text.split(" ").length : 0;
  const headerMap: Record<string, string | null> = {};
  for (const name of FINGERPRINT_HEADERS) headerMap[name] = headers.get(name);
  const proxied = !!(headers.get("cf-ray") || /cloudflare/i.test(headers.get("server") ?? ""));
  return { title, description, h1, words, hash: hashText(text), samples: samplePhrases(text), proxied, headers: headerMap };
}

/** Twelve evenly spaced five-word phrases: enough to tell a rewrite from an edit. */
function samplePhrases(text: string): string[] {
  const words = text.split(" ").filter(Boolean);
  if (words.length < 30) return [];
  const count = 12;
  const step = Math.floor(words.length / count);
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const start = Math.min(words.length - 5, i * step);
    out.push(words.slice(start, start + 5).join(" ").toLowerCase());
  }
  return out;
}

/** Small, stable, non-cryptographic: this only has to notice that text moved. */
function hashText(value: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 + code, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16)}${h2.toString(16)}`;
}

function httpError(status: number | null): string | null {
  if (status === null) return null;
  if (status === 0) return "no response";
  if (status >= 500) return `server error ${status}`;
  if (status === 404) return "not found 404";
  if (status >= 400) return `http ${status}`;
  return null;
}

export function describeError(e: unknown): string {
  if (e instanceof Error) {
    if (e.name === "TimeoutError" || /timed out|timeout/i.test(e.message)) return "timeout";
    if (/fetch failed|network|connection/i.test(e.message)) return "connection failed";
    return e.message.slice(0, 200);
  }
  return String(e).slice(0, 200);
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/* ------------------------------------------------------------------ */
/* SSL certificate expiry, read from public certificate transparency  */
/* ------------------------------------------------------------------ */

export type SslResult = {
  ok: boolean;
  notAfter: number | null;
  issuer: string | null;
  note: string | null;
};

export async function checkSsl(host: string): Promise<SslResult> {
  const viaCrt = await crtSh(host);
  if (viaCrt.ok) return viaCrt;
  const viaSpotter = await certSpotter(host);
  if (viaSpotter.ok) return viaSpotter;
  return { ok: false, notAfter: null, issuer: null, note: viaCrt.note ?? viaSpotter.note ?? "unavailable" };
}

async function crtSh(host: string): Promise<SslResult> {
  const url = `https://crt.sh/?q=${encodeURIComponent(host)}&output=json&exclude=expired`;
  try {
    const response = await fetch(url, {
      headers: { "user-agent": USER_AGENT, accept: "application/json" },
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) {
      return { ok: false, notAfter: null, issuer: null, note: `crt.sh ${response.status}` };
    }
    const text = await response.text();
    const rows = JSON.parse(text) as { not_after?: string; issuer_name?: string; name_value?: string }[];
    let best: { ts: number; issuer: string } | null = null;
    for (const row of rows) {
      if (!row.not_after) continue;
      const names = (row.name_value ?? "").toLowerCase();
      if (names && !names.split("\n").some((n) => n.trim() === host || n.trim() === `*.${host}`)) {
        continue;
      }
      const ts = Date.parse(row.not_after);
      if (!Number.isFinite(ts)) continue;
      if (!best || ts > best.ts) best = { ts, issuer: row.issuer_name ?? "" };
    }
    if (!best) return { ok: false, notAfter: null, issuer: null, note: "no certificate found" };
    return { ok: true, notAfter: best.ts, issuer: cleanIssuer(best.issuer), note: null };
  } catch (e) {
    return { ok: false, notAfter: null, issuer: null, note: describeError(e) };
  }
}

async function certSpotter(host: string): Promise<SslResult> {
  const url = `https://api.certspotter.com/v1/issuances?domain=${encodeURIComponent(host)}&include_subdomains=false&expand=dns_names`;
  try {
    const response = await fetch(url, {
      headers: { "user-agent": USER_AGENT, accept: "application/json" },
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) {
      return { ok: false, notAfter: null, issuer: null, note: `certspotter ${response.status}` };
    }
    const rows = (await response.json()) as { not_after?: string; issuer?: { name?: string } }[];
    let best: { ts: number; issuer: string } | null = null;
    for (const row of rows) {
      if (!row.not_after) continue;
      const ts = Date.parse(row.not_after);
      if (!Number.isFinite(ts)) continue;
      if (!best || ts > best.ts) best = { ts, issuer: row.issuer?.name ?? "" };
    }
    if (!best) return { ok: false, notAfter: null, issuer: null, note: "no certificate found" };
    return { ok: true, notAfter: best.ts, issuer: cleanIssuer(best.issuer), note: null };
  } catch (e) {
    return { ok: false, notAfter: null, issuer: null, note: describeError(e) };
  }
}

function cleanIssuer(raw: string): string {
  const cn = /CN=([^,]+)/.exec(raw);
  if (cn) return cn[1].trim();
  const org = /O=([^,]+)/.exec(raw);
  if (org) return org[1].trim();
  return raw.split("\n")[0].slice(0, 60);
}

/* ------------------------------------------------------------------ */
/* SEO audit                                                          */
/* ------------------------------------------------------------------ */

export type SeoIssue = { id: string; severity: "high" | "medium" | "low"; message: string };

export type SeoReport = {
  ok: boolean;
  score: number;
  title: string | null;
  description: string | null;
  canonical: string | null;
  robots: string | null;
  lang: string | null;
  h1: number;
  images: number;
  imagesMissingAlt: number;
  ogImage: boolean;
  robotsTxt: boolean;
  sitemapUrls: number;
  words: number;
  issues: SeoIssue[];
  error: string | null;
};

export async function auditSeo(siteUrl: string, extra?: ExtraHeaders): Promise<SeoReport> {
  const empty: SeoReport = {
    ok: false,
    score: 0,
    title: null,
    description: null,
    canonical: null,
    robots: null,
    lang: null,
    h1: 0,
    images: 0,
    imagesMissingAlt: 0,
    ogImage: false,
    robotsTxt: false,
    sitemapUrls: 0,
    words: 0,
    issues: [],
    error: null,
  };

  let html = "";
  try {
    const response = await fetch(siteUrl, {
      redirect: "follow",
      headers: { "user-agent": USER_AGENT, accept: "text/html", ...(extra ?? {}) },
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      cf: { cacheTtl: 0 },
    } as RequestInit);
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      if (detectWall(response.status, response.headers, text).wall) {
        return { ...empty, error: "behind bot protection" };
      }
      return { ...empty, error: `http ${response.status}` };
    }
    const reader = response.body?.getReader();
    if (!reader) return { ...empty, error: "empty body" };
    const decoder = new TextDecoder();
    let size = 0;
    while (size < MAX_HTML_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      html += decoder.decode(value, { stream: true });
    }
    try {
      await reader.cancel();
    } catch {
      /* already closed */
    }
  } catch (e) {
    return { ...empty, error: describeError(e) };
  }

  const head = html.slice(0, MAX_HTML_BYTES);
  // An SEO audit of a challenge page scores the challenge, not the site.
  if (detectWall(200, null, head).wall) return { ...empty, error: "behind bot protection" };
  const title = matchText(head, /<title[^>]*>([\s\S]*?)<\/title>/i);
  const description = matchAttr(head, /<meta[^>]+name=["']description["'][^>]*>/i, "content");
  const canonical = matchAttr(head, /<link[^>]+rel=["']canonical["'][^>]*>/i, "href");
  const robots = matchAttr(head, /<meta[^>]+name=["']robots["'][^>]*>/i, "content");
  const lang = matchAttr(head, /<html[^>]*>/i, "lang");
  const h1 = (head.match(/<h1[\s>]/gi) ?? []).length;
  const imgTags = head.match(/<img\b[^>]*>/gi) ?? [];
  const imagesMissingAlt = imgTags.filter((tag) => !/\balt\s*=/.test(tag)).length;
  const ogImage = /<meta[^>]+property=["']og:image["']/i.test(head);
  const bodyText = head
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const words = bodyText ? bodyText.split(" ").length : 0;

  const issues: SeoIssue[] = [];
  let score = 100;
  const penalize = (points: number, id: string, severity: SeoIssue["severity"], message: string) => {
    score -= points;
    issues.push({ id, severity, message });
  };

  if (!title) penalize(20, "title", "high", "No page title");
  else if (title.length < 15) penalize(8, "title-short", "medium", `Title is short (${title.length} chars)`);
  else if (title.length > 65) penalize(5, "title-long", "low", `Title is long (${title.length} chars)`);

  if (!description) penalize(15, "description", "high", "No meta description");
  else if (description.length < 50) penalize(5, "description-short", "low", "Meta description is short");
  else if (description.length > 170) penalize(4, "description-long", "low", "Meta description is long");

  if (h1 === 0) penalize(10, "h1-missing", "medium", "No H1 heading");
  else if (h1 > 1) penalize(5, "h1-multiple", "low", `${h1} H1 headings`);

  if (robots && /noindex/i.test(robots)) penalize(40, "noindex", "high", "Page is marked noindex");
  if (!canonical) penalize(5, "canonical", "low", "No canonical link");
  if (!ogImage) penalize(4, "og-image", "low", "No og:image for link previews");
  if (!lang) penalize(3, "lang", "low", "No lang attribute on <html>");
  if (words < 120) penalize(6, "thin", "medium", `Thin content (${words} words)`);
  if (imagesMissingAlt > 0)
    penalize(Math.min(6, imagesMissingAlt), "img-alt", "low", `${imagesMissingAlt} images without alt text`);

  const origin = new URL(siteUrl).origin;
  let robotsTxt = false;
  let sitemapUrls = 0;
  try {
    const robotsRes = await fetch(`${origin}/robots.txt`, {
      headers: { "user-agent": USER_AGENT, ...(extra ?? {}) },
      signal: AbortSignal.timeout(8000),
      cf: { cacheTtl: 0 },
    } as RequestInit);
    if (robotsRes.ok) {
      const text = (await robotsRes.text()).slice(0, 20_000);
      robotsTxt = /user-agent:/i.test(text);
      const sitemapLine = /sitemap:\s*(\S+)/i.exec(text);
      const sitemapUrl = sitemapLine ? sitemapLine[1] : `${origin}/sitemap.xml`;
      sitemapUrls = await countSitemap(sitemapUrl, extra);
    } else {
      await robotsRes.body?.cancel();
    }
  } catch {
    robotsTxt = false;
  }
  if (!robotsTxt) penalize(4, "robots", "low", "robots.txt missing");
  if (sitemapUrls === 0) {
    sitemapUrls = await countSitemap(`${origin}/sitemap.xml`, extra);
  }
  if (sitemapUrls === 0) penalize(8, "sitemap", "medium", "No sitemap URLs found");

  return {
    ok: true,
    score: Math.max(0, Math.min(100, score)),
    title: title ? decodeEntities(title).slice(0, 120) : null,
    description: description ? decodeEntities(description).slice(0, 200) : null,
    canonical,
    robots,
    lang,
    h1,
    images: imgTags.length,
    imagesMissingAlt,
    ogImage,
    robotsTxt,
    sitemapUrls,
    words,
    issues,
    error: null,
  };
}

async function countSitemap(url: string, extra?: ExtraHeaders): Promise<number> {
  try {
    const response = await fetch(url, {
      headers: { "user-agent": USER_AGENT, ...(extra ?? {}) },
      signal: AbortSignal.timeout(8000),
      cf: { cacheTtl: 0 },
    } as RequestInit);
    if (!response.ok) {
      await response.body?.cancel();
      return 0;
    }
    const text = (await response.text()).slice(0, 200_000);
    const locs = text.match(/<loc>/gi) ?? [];
    return locs.length;
  } catch {
    return 0;
  }
}

function matchText(html: string, re: RegExp): string | null {
  const m = re.exec(html);
  return m ? m[1].replace(/\s+/g, " ").trim() : null;
}

function matchAttr(html: string, tagRe: RegExp, attr: string): string | null {
  const tag = tagRe.exec(html);
  if (!tag) return null;
  const attrRe = new RegExp(`${attr}\\s*=\\s*["']([^"']*)["']`, "i");
  const m = attrRe.exec(tag[0]);
  return m ? m[1].trim() : null;
}

function decodeEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => codePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => codePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, " ");
}

function codePoint(value: number): string {
  return Number.isFinite(value) && value >= 0 && value <= 0x10ffff ? String.fromCodePoint(value) : "";
}

/* ------------------------------------------------------------------ */
/* Link crawler                                                       */
/* ------------------------------------------------------------------ */

export type CrawlResult = {
  links: string[];
  wall: boolean;
  /** Pages actually fetched, so the dashboard can say how deep the crawl went. */
  pages: number;
  /** Addresses taken from the sitemap rather than from a link on a page. */
  sitemap: number;
};

const CRAWL_PAGES = 12;
const CRAWL_LINKS = 150;
const CRAWL_CONCURRENCY = 4;

const ASSET = /\.(png|jpe?g|gif|svg|webp|avif|ico|pdf|zip|rar|7z|mp4|mp3|wav|mov|css|js|mjs|json|xml|txt|woff2?|ttf|eot)$/i;

function linksIn(html: string, base: URL, into: Set<string>): void {
  const re = /<a\b[^>]*href\s*=\s*["']([^"'#]+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    const raw = match[1].trim();
    if (!raw || raw.startsWith("#")) continue;
    if (/^(mailto:|tel:|javascript:|data:|whatsapp:)/i.test(raw)) continue;
    let url: URL;
    try {
      url = new URL(raw, base);
    } catch {
      continue;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") continue;
    if (url.hostname !== base.hostname) continue;
    if (ASSET.test(url.pathname)) continue;
    url.hash = "";
    into.add(url.toString().replace(/\/$/, ""));
  }
}

/** Every <loc> in a sitemap or a sitemap index, one level deep. */
async function sitemapLinks(siteUrl: string, extra?: ExtraHeaders): Promise<string[]> {
  const base = new URL(siteUrl);
  const found: string[] = [];
  const read = async (target: string): Promise<string | null> => {
    try {
      const response = await fetch(target, {
        headers: { "user-agent": USER_AGENT, accept: "application/xml,text/xml,*/*;q=0.8", ...(extra ?? {}) },
        signal: AbortSignal.timeout(8000),
        cf: { cacheTtl: 0 },
      } as RequestInit);
      if (!response.ok) {
        await response.body?.cancel();
        return null;
      }
      return (await response.text()).slice(0, 500_000);
    } catch {
      return null;
    }
  };
  const candidates: string[] = [];
  const robots = await read(`${base.origin}/robots.txt`);
  if (robots) {
    for (const line of robots.split("\n")) {
      const match = /^\s*sitemap:\s*(\S+)/i.exec(line);
      if (match) candidates.push(match[1]);
    }
  }
  if (!candidates.length) candidates.push(`${base.origin}/sitemap.xml`);
  for (const candidate of candidates.slice(0, 3)) {
    const xml = await read(candidate);
    if (!xml) continue;
    const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((match) => match[1]);
    // A sitemap index points at more sitemaps; read the first few of those too.
    const nested = locs.filter((loc) => /\.xml(\?|$)/i.test(loc)).slice(0, 3);
    for (const loc of locs) {
      if (/\.xml(\?|$)/i.test(loc)) continue;
      try {
        const url = new URL(loc);
        if (url.hostname === base.hostname && !ASSET.test(url.pathname)) found.push(url.toString().replace(/\/$/, ""));
      } catch {
        /* a malformed line in somebody's sitemap is not our problem */
      }
    }
    for (const index of nested) {
      const inner = await read(index);
      if (!inner) continue;
      for (const loc of [...inner.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((match) => match[1])) {
        try {
          const url = new URL(loc);
          if (url.hostname === base.hostname && !ASSET.test(url.pathname)) found.push(url.toString().replace(/\/$/, ""));
        } catch {
          /* ignore */
        }
      }
    }
  }
  return [...new Set(found)];
}

/**
 * The crawl used to read the home page and stop, which on a site whose home
 * page is a landing screen found a handful of links and called it a day. It now
 * starts from the sitemap as well as the home page, follows internal links two
 * levels deep, and stops at a page budget instead of a link budget, so a real
 * site gets a real audit and a single-page app still gets its sitemap read.
 */
export async function crawlLinks(siteUrl: string, extra?: ExtraHeaders): Promise<CrawlResult> {
  const base = new URL(siteUrl);
  const home = siteUrl.replace(/\/$/, "");
  const found = new Set<string>();
  const queue: string[] = [];
  const seen = new Set<string>();
  let wall = false;
  let pages = 0;

  const fromSitemap = await sitemapLinks(siteUrl, extra);
  for (const link of fromSitemap) found.add(link);

  const first = await fetchPage(home, extra);
  if (first.wall) return { links: [], wall: true, pages: 0, sitemap: 0 };
  pages += 1;
  if (first.html) {
    linksIn(first.html, base, found);
    queue.push(...[...found].slice(0, CRAWL_LINKS));
  }
  if (!queue.length) queue.push(...fromSitemap.slice(0, CRAWL_LINKS));

  while (queue.length && pages < CRAWL_PAGES && !wall) {
    const batch = queue.splice(0, CRAWL_CONCURRENCY).filter((url) => !seen.has(url));
    const results = await Promise.all(
      batch.map(async (url) => {
        seen.add(url);
        return { url, page: await fetchPage(url, extra) };
      }),
    );
    for (const { page } of results) {
      if (page.wall) {
        // The site walls robots part way in: everything found so far is still
        // true, and the crawl stops rather than reporting an empty site.
        wall = pages <= 1;
        continue;
      }
      pages += 1;
      if (page.html) linksIn(page.html, base, found);
    }
    for (const url of [...found]) {
      if (seen.size + queue.length >= CRAWL_LINKS) break;
      if (!seen.has(url) && !queue.includes(url)) queue.push(url);
    }
  }

  const links = [...found].filter((url) => url !== home).slice(0, CRAWL_LINKS);
  return { links, wall, pages, sitemap: fromSitemap.length };
}

async function fetchPage(url: string, extra?: ExtraHeaders): Promise<{ html: string; wall: boolean }> {
  try {
    const response = await fetch(url, {
      redirect: "follow",
      headers: { "user-agent": USER_AGENT, accept: "text/html", ...(extra ?? {}) },
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      cf: { cacheTtl: 0 },
    } as RequestInit);
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      return { html: "", wall: detectWall(response.status, response.headers, text).wall };
    }
    const html = (await response.text()).slice(0, MAX_HTML_BYTES);
    if (detectWall(response.status, response.headers, html).wall) return { html: "", wall: true };
    return { html, wall: false };
  } catch {
    return { html: "", wall: false };
  }
}

export async function extractLinks(siteUrl: string): Promise<string[]> {
  return (await crawlLinks(siteUrl)).links;
}

export type LinkResult = { status: number | null; ok: boolean; note: string | null; wall: boolean };

const LINK_BODY_CAP = 64_000;

async function linkAttempt(
  url: string,
  method: "HEAD" | "GET",
  extra?: ExtraHeaders,
): Promise<{ status: number; headers: Headers; body: string }> {
  const response = await fetch(url, {
    method,
    redirect: "follow",
    headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml,*/*;q=0.8", ...(extra ?? {}) },
    signal: AbortSignal.timeout(12000),
    cf: { cacheTtl: 0 },
  } as RequestInit);
  const status = response.status;
  const headers = response.headers;
  let body = "";
  const type = headers.get("content-type") ?? "";
  if (method === "GET" && (/text\/html/i.test(type) || status >= 400)) {
    const reader = response.body?.getReader();
    if (reader) {
      const decoder = new TextDecoder();
      let size = 0;
      try {
        while (size < LINK_BODY_CAP) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          body += decoder.decode(value, { stream: true });
        }
        await reader.cancel();
      } catch {
        /* body ended early: the words we got are enough to judge a challenge */
      }
    }
  } else {
    try {
      await response.body?.cancel();
    } catch {
      /* already closed */
    }
  }
  return { status, headers, body };
}

/**
 * A link is broken when the server says the page is not there. It is not broken
 * when the server says it will not talk to a robot, and it is not broken on the
 * strength of one answer: a slow origin, a dropped connection and a proxy
 * hiccup all look like a 500 the first time.
 */
export async function checkLink(url: string, extra?: ExtraHeaders): Promise<LinkResult> {
  const classify = (status: number, headers: Headers, body: string): LinkResult => {
    if (detectWall(status, headers, body).wall) {
      return { status, ok: true, note: "behind bot protection", wall: true };
    }
    if (status >= 200 && status < 400) return { status, ok: true, note: null, wall: false };
    if (status === 401 || status === 403 || status === 429) {
      return { status, ok: true, note: "asks for a sign-in or blocks the request", wall: false };
    }
    return { status, ok: false, note: `http ${status}`, wall: false };
  };

  try {
    let attempt = await linkAttempt(url, "HEAD", extra);
    if (attempt.status === 400 || attempt.status === 403 || attempt.status === 405 || attempt.status === 429 || attempt.status === 501 || attempt.status === 503) {
      attempt = await linkAttempt(url, "GET", extra);
    }
    const first = classify(attempt.status, attempt.headers, attempt.body);
    if (first.ok) return first;

    await new Promise((resolve) => setTimeout(resolve, 1200));
    const second = await linkAttempt(url, "GET", extra);
    return classify(second.status, second.headers, second.body);
  } catch (e) {
    try {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      const retry = await linkAttempt(url, "GET", extra);
      return classify(retry.status, retry.headers, retry.body);
    } catch (retryError) {
      return { status: null, ok: false, note: describeError(retryError ?? e), wall: false };
    }
  }
}

/* ------------------------------------------------------------------ */
/* Custom checks: contains, json, redirect                            */
/* ------------------------------------------------------------------ */

export type CustomResult = {
  ok: boolean;
  note: string;
  ms: number;
  status: number | null;
  finalUrl: string | null;
};

const trimSlash = (value: string) => value.replace(/\/+$/, "");

export async function runCustomCheck(
  kind: string,
  url: string,
  expect: string | null,
  extra?: ExtraHeaders,
): Promise<CustomResult> {
  const started = Date.now();
  const want = (expect ?? "").trim();
  try {
    if (kind === "redirect") {
      const result = await checkHttp(url, extra);
      const finalUrl = result.finalUrl ?? url;
      const landed = !want || trimSlash(finalUrl) === trimSlash(want) || trimSlash(finalUrl).startsWith(trimSlash(want));
      if (result.wall) {
        return { ok: true, note: "behind bot protection", ms: Date.now() - started, status: result.status, finalUrl };
      }
      return {
        ok: result.ok && landed,
        note: landed ? `landed on ${finalUrl}` : `landed on ${finalUrl}, expected ${want}`,
        ms: Date.now() - started,
        status: result.status,
        finalUrl,
      };
    }

    const response = await fetch(url, {
      redirect: "follow",
      headers: {
        "user-agent": USER_AGENT,
        accept: kind === "json" ? "application/json, text/plain;q=0.8" : "text/html, */*;q=0.8",
        ...(extra ?? {}),
      },
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      cf: { cacheTtl: 0 },
    } as RequestInit);
    const status = response.status;
    const text = (await response.text()).slice(0, MAX_HTML_BYTES);
    const reachable = status >= 200 && status < 400;
    if (detectWall(status, response.headers, text).wall) {
      // The page never arrived, so neither its phrase nor its JSON can be
      // judged. Calling that a failed check would be an alarm about a wall.
      return { ok: true, note: "behind bot protection", ms: Date.now() - started, status, finalUrl: response.url };
    }

    if (kind === "json") {
      let parsed = true;
      try {
        JSON.parse(text);
      } catch {
        parsed = false;
      }
      if (!parsed) {
        return { ok: false, note: "response is not valid JSON", ms: Date.now() - started, status, finalUrl: response.url };
      }
      if (!want) {
        return { ok: reachable, note: "valid JSON", ms: Date.now() - started, status, finalUrl: response.url };
      }
      const found = text.includes(want);
      return {
        ok: reachable && found,
        note: found ? `contains ${want}` : `JSON is missing ${want}`,
        ms: Date.now() - started,
        status,
        finalUrl: response.url,
      };
    }

    const found = want ? text.toLowerCase().includes(want.toLowerCase()) : true;
    return {
      ok: reachable && found,
      note: !reachable ? `http ${status}` : found ? `found "${want}"` : `"${want}" not found`,
      ms: Date.now() - started,
      status,
      finalUrl: response.url,
    };
  } catch (e) {
    return { ok: false, note: describeError(e), ms: Date.now() - started, status: null, finalUrl: null };
  }
}


/* ------------------------------------------------------------------ */
/* Cloudflare's own address space                                     */
/* ------------------------------------------------------------------ */

const CF_V4: [string, number][] = [
  ["104.16.0.0", 12],
  ["172.64.0.0", 13],
  ["162.158.0.0", 15],
  ["188.114.96.0", 20],
  ["188.114.97.0", 20],
  ["141.101.64.0", 18],
  ["108.162.192.0", 18],
  ["190.93.240.0", 20],
  ["131.0.72.0", 22],
  ["173.245.48.0", 20],
  ["103.21.244.0", 22],
  ["103.22.200.0", 22],
  ["103.31.4.0", 22],
  ["197.234.240.0", 22],
  ["198.41.128.0", 17],
];

const CF_V6 = ["2606:4700:", "2803:f800:", "2405:b500:", "2405:8100:", "2a06:98c0:", "2c0f:f248:"];

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null;
    value = value * 256 + octet;
  }
  return value;
}

/** True when every address is inside Cloudflare's range, where rotation is normal. */
export function allCloudflare(addresses: string[]): boolean {
  if (!addresses.length) return false;
  return addresses.every((address) => {
    const ip = address.trim();
    if (ip.includes(":")) return CF_V6.some((prefix) => ip.toLowerCase().startsWith(prefix));
    const value = ipv4ToInt(ip);
    if (value === null) return false;
    return CF_V4.some(([network, bits]) => {
      const base = ipv4ToInt(network);
      if (base === null) return false;
      const mask = bits === 0 ? 0 : (-1 << (32 - bits)) >>> 0;
      return (value & mask) === (base & mask);
    });
  });
}
