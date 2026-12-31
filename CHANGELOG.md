# Changelog

## 1.2.0 — 2026-12-31

### Added

- **A second and third opinion.** A failed uptime check is asked again, and if it fails twice the same address is checked from three other countries through check-host.net. A majority of those answers decides, so a routing problem between Cloudflare and one origin no longer reads as the site being down. The check record keeps every location and its answer, the site page says how many confirmed it, and a real outage now says "down from all 3 other locations" instead of asking you to take one network's word for it.
- **p95, per hour and per day.** The rollups carry a latency histogram next to the sum, so the chart draws the slow tail beside the average, and the site page and the overview show p95 for 24 hours and 7 days. Buckets are 50 ms wide where response times live and widen as they get slower, and a reported p95 is always the top of the bucket it fell in, so the number is never optimistic.
- **A per-site bypass header.** A site that challenges robots can now be read: one button generates `x-raqib-bypass: <token>`, every check for that site carries it, and the page prints the exact Cloudflare custom rule that skips the managed challenge for it. **Test bypass** asks the site twice, with the header and without, and says whether the rule is matching or the site never challenged raqib in the first place.
- **Email and webhook alerts.** Settings takes an email address and a webhook URL; an alert goes to every channel that is on, and the feed records which channels were tried and what failed. Telegram being down or muted no longer means a silent monitor.
- **A deeper crawl.** The crawler starts from the sitemap (including a sitemap index and the `Sitemap:` lines in `robots.txt`) as well as the home page, follows internal links across up to twelve pages and checks up to 150 links instead of reading the home page once. A single-page app is now crawled through its sitemap rather than reported as having no links.

### Changed

- Links are written to the database in one batch per crawl instead of one round trip each.
- The alert feed shows alerts that belong to no site (the test alert) instead of dropping them, and every alert row records the account it belongs to.

### Notes

- The second opinion costs nothing and runs only on a failure: a healthy site is never sent anywhere else, and the free service is never asked more than a handful of times an hour.
- Raw checks are still kept for seven days; the histograms give the thirty day chart its tail without keeping a month of samples.

## 1.1.1 — 2026-12-31

### Fixed

- **A bot wall is not a broken link.** Cloudflare answers a robot with a challenge page instead of the site — 403 for a managed challenge, 503 under attack, 429 when a rate rule trips — and the crawler read every one of those as a page that does not exist. The check now recognises the interstitial by its `cf-mitigated` header and by the page's own words, at any status, and records the link as `blocked` instead of `broken`. A site that walls the crawler is left for the next crawl rather than reported as having no links at all.
- **One bad answer is not an outage.** An uptime check that fails is asked once more before it counts, a link has to fail twice before it is called broken, and a response has to be slow twice in a row before it rings.
- **No score for a page nobody can see.** The SEO and security audits refuse to score a challenge page; a walled site used to read as a site with no title, no headers and no security at all.
- A challenge page is never used as the baseline for change detection, so a site that flips between walled and readable no longer reports its own title changing.
- The broken-links card says how many links sit behind bot protection instead of showing an empty list.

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
