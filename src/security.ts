import { USER_AGENT, describeError, detectWall, hostOf, type ExtraHeaders } from "./checks";

/**
 * The security questions a site owner can actually answer from outside:
 * which headers come back, whether the page pulls anything over plain http,
 * whether the usual leaky files are sitting in the open, and whether the domain
 * publishes SPF and DMARC. Nothing here needs a paid API: DNS goes through
 * 1.1.1.1 and the registration date comes from RDAP.
 */

export type HeaderFinding = { name: string; value: string | null; ok: boolean; note: string };

export type LeakFinding = { path: string; status: number; serious: boolean; note: string };

export type SecurityReport = {
  ok: boolean;
  score: number;
  headers: HeaderFinding[];
  mixed: { count: number; examples: string[] };
  leaks: LeakFinding[];
  email: { spf: string | null; dmarc: string | null; mx: string[]; mailDomain: boolean };
  domain: { registrar: string | null; expiresAt: number | null; days: number | null };
  error: string | null;
};

const PROBES = [
  { path: "/.env", marker: /DB_|APP_KEY|SECRET|PASSWORD=/i },
  { path: "/.git/config", marker: /\[core\]/i },
  { path: "/backup.sql", marker: /CREATE TABLE|INSERT INTO/i },
  { path: "/dump.sql", marker: /CREATE TABLE|INSERT INTO/i },
  { path: "/wp-config.php.bak", marker: /DB_PASSWORD/i },
  { path: "/.aws/credentials", marker: /aws_access_key_id/i },
  { path: "/config.json", marker: /"(password|secret|apiKey)"/i },
  { path: "/phpinfo.php", marker: /PHP Version/i },
  { path: "/.DS_Store", marker: /\x00\x00\x00\x01Bud1/ },
  { path: "/server-status", marker: /Apache Server Status/i },
];

const HEADERS: { name: string; ok: (value: string) => boolean; note: string }[] = [
  { name: "content-security-policy", ok: (v) => v.length > 8, note: "Limits what a page can load and run" },
  { name: "strict-transport-security", ok: (v) => /max-age=\d{5,}/i.test(v), note: "Forces https for a year or more" },
  { name: "x-frame-options", ok: (v) => /deny|sameorigin/i.test(v), note: "Stops other sites framing yours" },
  { name: "x-content-type-options", ok: (v) => /nosniff/i.test(v), note: "Stops content sniffing" },
  { name: "referrer-policy", ok: (v) => v.length > 3, note: "Controls what leaks in the referer" },
];

export async function auditSecurity(siteUrl: string, extra?: ExtraHeaders): Promise<SecurityReport> {
  const origin = new URL(siteUrl).origin;
  const host = hostOf(siteUrl);
  const domain = host.split(".").slice(-2).join(".");
  const report: SecurityReport = {
    ok: false,
    score: 0,
    headers: [],
    mixed: { count: 0, examples: [] },
    leaks: [],
    email: { spf: null, dmarc: null, mx: [], mailDomain: false },
    domain: { registrar: null, expiresAt: null, days: null },
    error: null,
  };

  let html = "";
  let responseHeaders = new Headers();
  try {
    const response = await fetch(siteUrl, {
      redirect: "follow",
      headers: { "user-agent": USER_AGENT, accept: "text/html", ...(extra ?? {}) },
      signal: AbortSignal.timeout(15000),
      cf: { cacheTtl: 0 },
    } as RequestInit);
    responseHeaders = response.headers;
    html = (await response.text()).slice(0, 400_000);
    // Scoring a challenge page reports a site with no security headers at all,
    // which is exactly the kind of alarm nobody can act on.
    if (detectWall(response.status, response.headers, html).wall) {
      return { ...report, error: "behind bot protection" };
    }
    if (!response.ok) {
      return { ...report, error: `http ${response.status}` };
    }
  } catch (e) {
    return { ...report, error: describeError(e) };
  }

  for (const header of HEADERS) {
    const value = responseHeaders.get(header.name);
    report.headers.push({ name: header.name, value, ok: value ? header.ok(value) : false, note: header.note });
  }

  const mixed: string[] = [];
  const re = /<(?:img|script|link|iframe|source|video|audio)\b[^>]*?\b(?:src|href)\s*=\s*["'](http:\/\/[^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) && mixed.length < 40) {
    mixed.push(match[1]);
  }
  report.mixed = { count: mixed.length, examples: [...new Set(mixed)].slice(0, 5) };

  const probes = await Promise.all(
    PROBES.map(async (probe) => {
      try {
        const response = await fetch(`${origin}${probe.path}`, {
          redirect: "manual",
          headers: { "user-agent": USER_AGENT, accept: "*/*", ...(extra ?? {}) },
          signal: AbortSignal.timeout(8000),
          cf: { cacheTtl: 0 },
        } as RequestInit);
        const status = response.status;
        const body = status === 200 ? (await response.text()).slice(0, 20_000) : "";
        if (status !== 200) {
          await response.body?.cancel().catch(() => {});
          return { path: probe.path, status, serious: false, note: status >= 300 && status < 400 ? "redirected" : "not found" };
        }
        const hit = probe.marker.test(body);
        return {
          path: probe.path,
          status,
          serious: hit,
          note: hit ? "public and looks real" : "200 but not the expected file",
        };
      } catch (e) {
        return { path: probe.path, status: 0, serious: false, note: describeError(e) };
      }
    }),
  );
  report.leaks = probes;

  const [spf, dmarc, mx, domainInfo] = await Promise.all([
    lookupTxt(domain).then((rows) => rows.find((row) => /^v=spf1/i.test(row)) ?? null),
    lookupTxt(`_dmarc.${domain}`).then((rows) => rows.find((row) => /^v=DMARC1/i.test(row)) ?? null),
    lookupMx(domain),
    lookupDomain(domain),
  ]);
  // A domain with no MX and no SPF does not handle mail, so a missing SPF is not
  // a misconfiguration there - it is a domain that simply does not send email.
  // Reporting it would be a false alarm, and false alarms are how a monitor
  // stops being believed.
  const mailDomain = mx.length > 0 || spf !== null;
  report.email = { spf, dmarc, mx, mailDomain };
  report.domain = domainInfo;

  const headerScore = report.headers.filter((h) => h.ok).length;
  let score = 100;
  score -= (HEADERS.length - headerScore) * 7;
  if (report.mixed.count > 0) score -= 10;
  if (report.leaks.some((leak) => leak.serious)) score -= 45;
  if (report.email.mailDomain && !spf) score -= 8;
  if (report.email.mailDomain && !dmarc) score -= 12;
  if (domainInfo.days !== null && domainInfo.days < 30) score -= 20;

  return { ...report, ok: true, score: Math.max(0, Math.min(100, score)) };
}

async function lookupTxt(name: string): Promise<string[]> {
  try {
    const response = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=TXT`,
      { headers: { accept: "application/dns-json", "user-agent": USER_AGENT }, signal: AbortSignal.timeout(6000) },
    );
    if (!response.ok) {
      await response.body?.cancel();
      return [];
    }
    const body = (await response.json()) as { Answer?: { data?: string }[] };
    return (body.Answer ?? [])
      .map((row) => (row.data ?? "").replace(/^"|"$/g, "").replace(/"\s*"/g, ""))
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function lookupMx(domain: string): Promise<string[]> {
  try {
    const response = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=MX`,
      { headers: { accept: "application/dns-json", "user-agent": USER_AGENT }, signal: AbortSignal.timeout(6000) },
    );
    if (!response.ok) {
      await response.body?.cancel();
      return [];
    }
    const body = (await response.json()) as { Answer?: { data?: string }[] };
    return (body.Answer ?? []).map((row) => (row.data ?? "").trim()).filter(Boolean);
  } catch {
    return [];
  }
}

async function lookupDomain(domain: string): Promise<{ registrar: string | null; expiresAt: number | null; days: number | null }> {
  const empty = { registrar: null, expiresAt: null, days: null };
  try {
    const response = await fetch(`https://rdap.org/domain/${encodeURIComponent(domain)}`, {
      headers: { "user-agent": USER_AGENT, accept: "application/rdap+json, application/json" },
      signal: AbortSignal.timeout(9000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return empty;
    }
    const body = (await response.json()) as {
      events?: { eventAction?: string; eventDate?: string }[];
      entities?: { roles?: string[]; vcardArray?: unknown[] }[];
    };
    const expiry = (body.events ?? []).find((event) => /expiration/i.test(event.eventAction ?? ""));
    const expiresAt = expiry?.eventDate ? Date.parse(expiry.eventDate) : null;
    const registrarEntity = (body.entities ?? []).find((entity) => (entity.roles ?? []).includes("registrar"));
    let registrar: string | null = null;
    const vcard = registrarEntity?.vcardArray;
    if (Array.isArray(vcard) && Array.isArray(vcard[1])) {
      const fn = (vcard[1] as unknown[][]).find((row) => row[0] === "fn");
      if (fn && typeof fn[3] === "string") registrar = fn[3];
    }
    return {
      registrar,
      expiresAt,
      days: expiresAt ? Math.floor((expiresAt - Date.now()) / 86_400_000) : null,
    };
  } catch {
    return empty;
  }
}
