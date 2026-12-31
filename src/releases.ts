/**
 * What shipped, in the order it shipped. The dashboard shows the newest entry
 * to anyone who was already a member when it landed, once, and then never
 * again. Someone who signed up after a release is marked as having seen it, so
 * a new account is never greeted with a changelog of things that were always
 * there for them.
 */
export type Release = {
  version: string;
  date: string;
  title: string;
  items: string[];
};

export const RELEASES: Release[] = [
  {
    version: "1.0.0",
    date: "2026-12-29",
    title: "Raqib is live",
    items: [
      "Uptime, latency, certificate, SEO and broken link checks on their own cadences.",
      "Incidents that open and close themselves, with one Telegram message each way.",
    ],
  },
  {
    version: "1.1.0",
    date: "2026-12-30",
    title: "Thirty days, badges, and what changed",
    items: [
      "Thirty days of uptime with a percentage per site and a response-time chart over time, not a one-day sparkline.",
      "A public status badge per site at /badge/<token>.svg that says unknown rather than up when a check has gone stale.",
      "Maintenance windows: pause the alerts for a set period, per site or everywhere. Checks keep running and keep recording.",
      "Custom checks: a page must contain a phrase, an endpoint must return JSON, or a redirect must land on a given address.",
      "Every check now records TTFB, total time, page weight, DNS time, the IPv4 and IPv6 answers and the redirect chain.",
      "A security scan per site: five headers, mixed content, exposed files, SPF and DMARC, and domain expiry.",
      "Change detection: when the server, the DNS, the headers or the page change, the alert names the old value and the new one.",
    ],
  },
  {
    version: "1.1.1",
    date: "2026-12-31",
    title: "No more false alarms",
    items: [
      "A Cloudflare challenge is no longer read as a broken link: the crawl recognises the wall and records the link as blocked.",
      "One failed answer no longer counts as an outage, a broken link or a slow site. The check asks again before it rings.",
      "The SEO and security audits skip a site that answers robots with a challenge, instead of scoring the challenge page.",
    ],
  },
];

export const CURRENT_RELEASE = RELEASES[RELEASES.length - 1];

/** The release a given member should be shown, or null if there is nothing new for them. */
export function releaseForMember(
  seenVersion: string | null,
  memberSince: number,
): Release | null {
  const current = CURRENT_RELEASE;
  if (seenVersion === current.version) return null;
  const published = Date.parse(`${current.date}T00:00:00Z`);
  // Anyone who joined after the release has never known the product without it.
  if (Number.isFinite(published) && memberSince > published + 86_400_000) return null;
  return current;
}
