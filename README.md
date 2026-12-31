# raqib

**رقـيـب** — one place that watches every site you run.

raqib checks each site on a schedule and tells you the moment something goes wrong: the site stops answering, it gets slow, its TLS certificate is about to expire, its SEO basics break, or a link on it dies. Alerts land in the dashboard and go out on whichever channels you turn on: Telegram, email, or a JSON webhook.

Live at **https://raqib.saiff.cyou**

<p align="center">
  <img src="docs/dashboard.png" alt="Raqib dashboard: uptime, status, incidents timeline and response time for six live sites" width="900" />
</p>

<p align="center">
  <img src="docs/mobile.png" alt="Raqib on a phone" width="280" />
</p>


## Accounts

raqib is open to anyone: sign up with an email and a password, and a six-digit code sent to that address confirms it. Each account is fully separate — your sites, checks, incidents, alerts and Telegram link belong to your account alone and no other account can read or touch them.

Every account gets three sites. Adding a fourth shows the upgrade button instead.

Forgot the password? `/forgot` emails a six-digit code and `/reset` swaps it for a new password; every old session dies with the old password.

Signups are protected by per-network and per-email rate limits, an emailed code, and a Cloudflare Turnstile check, so a script can't fill the database with accounts.

## What it checks

Checks run on their own cadences: uptime and response on a five minute default,
certificates every twelve hours, SEO every six, a link crawl daily, a security
scan daily, custom checks and change detection on every uptime check.

| Check | What it does | Default cadence |
| --- | --- | --- |
| Uptime & latency | HTTP status, response time, redirects, bot-walled responses | every 5 minutes |
| Certificate | Real certificate expiry for the host, read from public certificate transparency logs | every 12 hours |
| SEO | Title, meta description, canonical, `noindex`, H1s, image alt text, thin content, `robots.txt`, sitemap | every 6 hours |
| Broken links | Crawls from the sitemap and the home page, follows internal links across up to twelve pages (up to 150 links), reports 4xx/5xx and timeouts — a bot-protection challenge is recorded as blocked, never as broken | daily |
| Second opinion | A failed uptime check is asked again from three other countries before it counts; a majority decides | on failure only |

A failed answer is asked once more before it counts, and a link has to fail twice before it is called broken: a dropped connection, a slow origin or a challenge page is not a site that is down. If the second answer is a failure too, raqib asks [check-host.net](https://check-host.net) to try the same address from three other countries. A majority of those answers decides, so "down" means the site is down rather than "down from Cloudflare", and the alert says which locations answered.

## The slow tail

Every hour and every day keeps a latency histogram next to the sum, so the dashboard can show **p95** beside the average — the number that says what the unluckiest visitor in twenty waited. An average of 470 ms can hide nine 80 ms answers and one four-second answer; p95 cannot.

## Sites behind a bot wall

A site that answers robots with a Cloudflare challenge cannot be read by the SEO audit or the crawl. Give it a bypass header (one click on the site page), then add one rule on that site's own WAF: when the header is present, skip the managed challenge. Every check raqib makes for that site carries the header, and **Test bypass** asks the site twice — with the header and without it — so you know whether the rule is actually matching.

Every failed check opens an **incident**; the incident closes itself when the site recovers. You get one alert when it opens and one when it closes, never a stream of repeats.

## How it is built

- **Cloudflare Workers** — one worker serves the app, the API and the scheduled checks.
- **Durable Objects with SQLite storage** — the database. A single object owns every table, so there is one writer and no race conditions, and the free plan covers it.
- **Cron trigger** — runs every minute and picks up whatever checks are due.
- **Vanilla JavaScript + SVG** — the whole front end is hand-written, no framework, no build step; charts are drawn with SVG from real check history.

No servers to pay for, no external database, no third-party monitoring service.

## Badges

Every site gets a public badge, shown on its page in the dashboard:

```md
![raqib](https://raqib.saiff.cyou/badge/<token>.svg)
```

It is cached for sixty seconds and it is deliberately allowed to say `unknown`:
if the last check is older than three intervals the badge goes grey rather than
claiming a site is up on stale information.

## Maintenance windows

Pause alerts for one site or for everything, for thirty minutes up to a day.
Checks keep running and keep recording during a window; only incidents and
alerts are suppressed, and they resume on their own when it ends.

## Change detection

Each check stores a fingerprint of the page and of the answer it got: title,
description, word count, a hash of the visible text and twelve sampled phrases,
plus the server header, the security headers and the A and AAAA records. The
next check compares them and records what moved, old value and new value.
Server, DNS, header and title changes alert; body edits stay in the change log
unless more than half the page's text was replaced, which is treated as
defacement and alerts.

## What it cannot see

A Cloudflare Worker cannot open a raw TLS socket to a proxied host, so the
negotiated TLS version, ALPN, the peer certificate chain and the connect/TLS
split are not observable from here, and neither is HTTP/3. The certificate card
says so rather than showing a blank field. Certificate expiry comes from
transparency logs rather than a handshake: fast, and correct about the date, but
it cannot tell you what chain a browser is actually served.

What it does now see: a second and third opinion on every failure, the p95 tail
rather than only the average, and the inside of a site that walls robots.

## API

All endpoints are JSON and sit behind a session cookie, except health, config, signup and verification.

```
GET    /api/health
GET    /api/config                public signup config (Turnstile site key)
POST   /api/signup                create an account, mails a six-digit code
POST   /api/verify                confirm the code, opens the session
POST   /api/resend-code
POST   /api/forgot                mails a reset code
POST   /api/reset                 code plus a new password, drops old sessions
GET    /api/setup/status
POST   /api/setup                 first-run owner account
POST   /api/login  /api/logout
GET    /api/overview              dashboard payload
GET    /api/sites                 POST /api/sites
GET    /api/sites/:id             PATCH /api/sites/:id   DELETE /api/sites/:id
POST   /api/sites/:id/check?kind=http|ssl|seo|links
GET    /api/alerts                POST /api/alerts/read
GET    /api/settings              PATCH /api/settings
POST   /api/telegram/connect      POST /api/telegram/test
```

## Artwork in `docs/`

None of this is served by the app. It is the source artwork for the repo, the bot and social, kept here so a rejected direction can never be mistaken for the shipped one. Every image is generated by the script named next to it.

| File | What it is | Script |
| --- | --- | --- |
| `dashboard.png`, `mobile.png` | The screenshots used at the top of this README | hand captured |
| `og-a.png`, `og-b.png` | Two link-preview directions; **A is the one that shipped**, `web/og.png` | `scripts/make-og.py` |
| `bot-avatar-a.png`, `bot-avatar-b.png` | First two bot-avatar directions. **Rejected, not used anywhere** | `scripts/make-bot-avatar.py` |
| `bot-pulse.png`, `bot-face.png`, `bot-status.png` | Current bot-avatar candidates, 512x512. **None chosen yet**, so the Telegram bot still has its old picture | `scripts/make-bot-avatar.py` |
| `ig-story-nourl.png` | Instagram story (1080x1920) **as it will be posted**: no URL, because the link goes in the caption | `scripts/make-social.py` |
| `ig-story.png` | The same story with the URL printed on it. Superseded, kept in case the caption changes | `scripts/make-social.py` |
| `ig-story-face.png` | Story built around the bot character, the one he asked for. No URL | `scripts/make-social.py` |
| `ig-post.png` | Instagram feed post (1080x1080), carries the URL | `scripts/make-social.py` |

`scripts/make-bot-avatar.py` writes all five avatar files at once, so running it again overwrites both the rejected directions and the current candidates.

The image scripts read Anton and Inter from `.fonts/`, which is not committed. Before running one, put the five files there from Google Fonts: `Anton-400.ttf`, `Inter-400.ttf`, `Inter-500.ttf`, `Inter-600.ttf`, `Inter-700.ttf`.

## Running it yourself

```bash
git clone https://github.com/sv1ffff/raqib.git
cd raqib
python3 scripts/build.py     # embeds the web assets, compiles, bundles the worker
python3 scripts/deploy.py    # uploads the worker, sets the cron, attaches the domain
```

`scripts/deploy.py` expects a Cloudflare API token in `$TOKEN_FILE` and your account and zone ids at the top of the file. The worker needs two bindings: the `DB` Durable Object namespace and `OWNER_EMAIL`, the address that owns the instance. Signup codes go out through [Resend](https://resend.com); set the API key and the Turnstile secret once with `POST /api/admin/secret?t=$SETUP_TOKEN` after deploying.

The first visit to a fresh deployment opens a setup screen; the account it creates is the owner.

## Alert channels

Telegram, email and a webhook can each be switched on in **Settings**; an alert goes to every channel that is on. Email uses the same sender the sign-in codes come from, and the webhook is a JSON `POST` with `event`, `title`, `text`, `site_id`, `site_url`, `incident_id` and `ts`, which is enough to drive Slack, Discord or a script. One channel being down is not a silent monitor any more.

## Telegram alerts

Create a bot with [@BotFather](https://t.me/BotFather), paste its token in **Settings**, send `/start` to the bot, then press connect. raqib picks the chat id up on its own and from then on sends incident alerts there.

## Licence

MIT — see [LICENSE](LICENSE).
