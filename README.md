# raqib

**رقـيـب** — one place that watches every site you run.

raqib checks each site on a schedule and tells you the moment something goes wrong: the site stops answering, it gets slow, its TLS certificate is about to expire, its SEO basics break, or a link on it dies. Alerts land in the dashboard and, when you connect a bot, in Telegram.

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

| Check | What it does | Default cadence |
| --- | --- | --- |
| Uptime & latency | HTTP status, response time, redirects, bot-walled responses | every 5 minutes |
| Certificate | Real certificate expiry for the host, read from public certificate transparency logs | every 12 hours |
| SEO | Title, meta description, canonical, `noindex`, H1s, image alt text, thin content, `robots.txt`, sitemap | every 6 hours |
| Broken links | Crawls the homepage, follows internal links, reports 4xx/5xx and timeouts | daily |

Every failed check opens an **incident**; the incident closes itself when the site recovers. You get one alert when it opens and one when it closes, never a stream of repeats.

## How it is built

- **Cloudflare Workers** — one worker serves the app, the API and the scheduled checks.
- **Durable Objects with SQLite storage** — the database. A single object owns every table, so there is one writer and no race conditions, and the free plan covers it.
- **Cron trigger** — runs every minute and picks up whatever checks are due.
- **Vanilla JavaScript + SVG** — the whole front end is hand-written, no framework, no build step; charts are drawn with SVG from real check history.

No servers to pay for, no external database, no third-party monitoring service.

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

## Running it yourself

```bash
git clone https://github.com/sv1ffff/raqib.git
cd raqib
python3 scripts/build.py     # embeds the web assets, compiles, bundles the worker
python3 scripts/deploy.py    # uploads the worker, sets the cron, attaches the domain
```

`scripts/deploy.py` expects a Cloudflare API token in `$TOKEN_FILE` and your account and zone ids at the top of the file. The worker needs two bindings: the `DB` Durable Object namespace and `OWNER_EMAIL`, the address that owns the instance. Signup codes go out through [Resend](https://resend.com); set the API key and the Turnstile secret once with `POST /api/admin/secret?t=$SETUP_TOKEN` after deploying.

The first visit to a fresh deployment opens a setup screen; the account it creates is the owner.

## Telegram alerts

Create a bot with [@BotFather](https://t.me/BotFather), paste its token in **Settings**, send `/start` to the bot, then press connect. raqib picks the chat id up on its own and from then on sends incident alerts there.

## Licence

MIT — see [LICENSE](LICENSE).
