# Changelog

## 1.1.0 — 2026-12-30

### Added

- **Thirty days of uptime.** Hourly and daily rollups are written as each check lands, so the dashboard shows a percentage per site over a month and a response-time chart with a real time axis instead of a one-day sparkline. Raw checks stay for a week; existing history was folded into the rollups once on deploy.
- **Status badges.** `/badge/<token>.svg` per site, cacheable for a minute. A badge says `up` only when the stored status is up and the last check is younger than three intervals; otherwise it says `unknown`, because a monitor that stopped watching is not a site that is fine.
- **Maintenance windows.** Pause alerts per site or for every site, for thirty minutes up to a day. Checks keep running and keep being recorded; only incidents and alerts are suppressed, and they come back on their own.
- **Custom checks.** A page must contain a phrase, an endpoint must return valid JSON (optionally containing a fragment), or a redirect must land on a given address. Each has its own interval, incident, run-now and delete.
- **Delivery numbers.** TTFB separated from total, page weight, DNS time with the real A and AAAA answers, and the redirect chain with per-hop status and timing. Response time in the dashboard is now TTFB.
- **Security scan**, once a day: CSP, HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, http assets on an https page, the usual leaky paths (`.env`, `.git/config`, `backup.sql` and the rest - a hit opens a critical incident), SPF, DMARC, and domain expiry and registrar from RDAP.
- **Change detection.** Every check fingerprints the page (title, description, word count, a hash of the visible text, twelve sampled phrases) and the answer it got (server, headers, A and AAAA). Differences are stored with the old and the new value, and alerts name both. Body edits stay in the log; a page whose text is more than half replaced alerts, because that is what defacement looks like.
- **What is new.** Each release is shown once to members who were already there when it shipped, and never to someone who joined after it.

### Changed

- Checks run six at a time instead of one after another, so one slow host no longer holds up the rest of the pass.
- The certificate card states plainly that the TLS version, ALPN and the peer chain are not observable from a Worker, rather than showing an empty field.

### Notes

- Nothing here needs a paid API. DNS goes through 1.1.1.1, RDAP is public, and everything runs inside the free plan.

## 1.0.1 — 2026-12-30

### Fixed

- Signing in, signing out and finishing a password reset left the page holding the signed-out session it had cached on load, so the router sent the person straight back to the login form: a correct password appeared to do nothing at all, with no error and the fields cleared. The cached session is now dropped whenever the signed-in user changes, and a 401 from the server drops it too.
- The sign-in page said "Sign in to watch your sites", which reads like a streaming product. It now says what the page is for.

## 1.0.0 — 2026-12-30

First public release: raqib watches the sites you run and tells you when one breaks.

### What it does

- **Uptime and response time.** An HTTP check per site on its own interval. A 2xx or 3xx counts as up; 401, 403 and 429 count as reachable but blocked, not down.
- **Certificates.** Expiry read from certificate transparency (crt.sh, with Cert Spotter as a fallback), so no TLS handshake is needed to know when a certificate runs out.
- **SEO audit.** Title, description, canonical, robots, `lang`, heading count, alt text, `og:image`, `robots.txt` and sitemap URLs, scored with one written reason per finding.
- **Broken links.** A crawl that stays on the site, skips assets and stops at sixty pages.
- **Incidents.** Opened and resolved automatically, with a cooldown so a site that flaps does not send an alert every minute.
- **Alerts on Telegram**, with per-account settings, and a dashboard showing 24-hour uptime, average latency and the incident timeline.

### Accounts

- Email and password signup with a six-digit code by email. Passwords are hashed with PBKDF2-SHA256 at 100,000 iterations; sessions last thirty days.
- Password reset by emailed code. Setting a new password drops every existing session for the account.
- Every account is separate: sites, checks, incidents, alerts and Telegram settings are keyed to the account. Three sites per account, with an upgrade path.
- Rate limits per network and per address on signup, codes and reset, plus a five-try limit on each code.

### Added

- A test suite over the HTTP, SEO, link, cookie, label and id helpers, run with `npm test`, and `npm run typecheck` for the worker.
- CI that runs the typecheck and the tests on every push and pull request.

### Fixed

- A malformed session cookie threw while being decoded and turned the request into a 500. It now reads as no session.
- Numeric HTML entities (`&#8217;`, `&#x2014;`) were left raw in reported titles and descriptions.
