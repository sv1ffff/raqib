import { api, onMutation, onSessionChange } from "./api.js";
import {
  alertsPage,
  authPage,
  overviewPage,
  settingsPage,
  sitePage,
  sitesPage,
} from "./pages.js";
import { esc, hostOf, initials } from "./ui.js";

const root = document.getElementById("app");

const icons = {
  home: `<svg viewBox="0 0 24 24"><path d="M4 11.5 12 4l8 7.5M6 10v9h12v-9" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  globe: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M4 12h16M12 4c2.2 2.2 3.3 5 3.3 8s-1.1 5.8-3.3 8c-2.2-2.2-3.3-5-3.3-8s1.1-5.8 3.3-8Z" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`,
  bell: `<svg viewBox="0 0 24 24"><path d="M6.5 9.5a5.5 5.5 0 0 1 11 0c0 4 1.5 5.5 1.5 5.5H5s1.5-1.5 1.5-5.5ZM10 18a2 2 0 0 0 4 0" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  gear: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M12 3v2.2M12 18.8V21M4.2 7.5l1.9 1.1M17.9 15.4l1.9 1.1M4.2 16.5l1.9-1.1M17.9 8.6l1.9-1.1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  plus: `<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>`,
  search: `<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m16 16 4 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
  box: `<svg viewBox="0 0 24 24"><path d="M4 8.5 12 4l8 4.5v7L12 20l-8-4.5v-7Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M4 8.5 12 13l8-4.5M12 13v7" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>`,
};

function shell(active, content, user) {
  const tabIcons = { overview: icons.box, sites: icons.globe, alerts: icons.bell, settings: icons.gear };
  const tab = (href, label, key) =>
    `<a class="tab ${active === key ? "active" : ""}" href="${href}">${tabIcons[key] ?? ""}${label}</a>`;
  const railItem = (href, key, icon, title) =>
    `<a class="rail-btn ${active === key ? "active" : ""}" href="${href}" title="${title}" aria-label="${title}">${icon}</a>`;
  const local = String(user?.email ?? "").split("@")[0].split("+")[0];
  const displayName = user?.name || local.replace(/[._-]+/g, " ").replace(/\b[a-z]/g, (c) => c.toUpperCase()) || "Member";
  const displayHandle = "@" + (user?.handle || local || "member");
  return `
  <div class="shell">
    <header class="topbar">
      <a class="logo" href="/" aria-label="raqib">r</a>
      <nav class="tabs">
        ${tab("/", "Overview", "overview")}
        ${tab("/sites", "Sites", "sites")}
        ${tab("/alerts", "Alerts", "alerts")}
        ${tab("/settings", "Settings", "settings")}
      </nav>
      <div class="topbar-right">
        <button class="round-btn" id="search-btn" title="Search sites">${icons.search}</button>
        <div class="profile">
          <div class="profile-text"><strong>${esc(displayName)}</strong><span>${esc(displayHandle)}</span></div>
          <span class="avatar avatar-lg">${esc(initials(displayName))}<i class="profile-dot"></i></span>
        </div>
      </div>
    </header>
    <div class="layout">
      <aside class="rail">
        ${railItem("/", "overview", icons.home, "Overview")}
        ${railItem("/sites", "sites", icons.globe, "Sites")}
        ${railItem("/alerts", "alerts", icons.bell, "Alerts")}
        ${railItem("/settings", "settings", icons.gear, "Settings")}
        <button class="rail-btn rail-add" id="add-site-rail" title="Add site">${icons.plus}</button>
      </aside>
      <main class="view" id="view">${content}</main>
    </div>
  </div>`;
}

function authShell(content) {
  return `<div class="auth-bg">${content}</div>`;
}

/* Session facts stay put for the life of the page; page data is served from
   memory the moment a route renders, then refreshed in the background. */
let sessionCache = null;
let setupCache = null;
const pageCache = new Map();
let routeToken = 0;

function clearPageCache() {
  pageCache.clear();
}

/* Signing in, out, verifying or resetting changes who the page belongs to.
   Without this the cached "nobody is signed in" answer outlives the sign-in,
   and the router bounces the person straight back to the form. */
onSessionChange(() => {
  sessionCache = null;
  pageCache.clear();
});

async function renderPage(key, fetcher, render) {
  const token = routeToken;

  const cached = pageCache.get(key);
  if (cached !== undefined) render(cached);
  const fresh = await fetcher();
  if (token !== routeToken) return;
  const changed = cached === undefined || JSON.stringify(fresh) !== JSON.stringify(cached);
  pageCache.set(key, fresh);
  if (changed) render(fresh);
}

function navigate(path, replace = false) {
  if (replace) history.replaceState({}, "", path);
  else history.pushState({}, "", path);
  route();
}

async function route() {
  const path = location.pathname;
  const token = ++routeToken;
  try {
    const setup = setupCache ?? (setupCache = await api.setupStatus());
    if (token !== routeToken) return;
    if (setup.needsSetup) {
      if (path !== "/setup") return navigate("/setup", true);
      renderAuth("setup");
      return;
    }
    const me = sessionCache ?? (sessionCache = await api.me());
    if (token !== routeToken) return;
    if (!me.user) {
      if (path === "/signup") return renderAuth("signup");
      if (path === "/verify") {
        const email = new URLSearchParams(location.search).get("email") ?? "";
        return renderAuth("verify", { email });
      }
      if (path === "/forgot") return renderAuth("forgot");
      if (path === "/reset") {
        const email = new URLSearchParams(location.search).get("email") ?? "";
        return renderAuth("reset", { email });
      }
      if (path !== "/login") return navigate("/login", true);
      renderAuth("login");
      return;
    }
    if (
      path === "/login" ||
      path === "/setup" ||
      path === "/signup" ||
      path === "/verify" ||
      path === "/forgot" ||
      path === "/reset"
    ) {
      return navigate("/", true);
    }

    maybeShowWhatsNew();

    if (path === "/" || path === "") {
      await renderPage("/", () => api.overview(), (data) => {
        root.innerHTML = shell("overview", overviewPage(data), me.user);
        wireOverview();
      });
      return;
    }
    if (path === "/sites") {
      await renderPage("/sites", () => api.sites(), (data) => {
        root.innerHTML = shell("sites", sitesPage(data.sites), me.user);
        wireSites();
      });
      return;
    }
    const siteMatch = /^\/sites\/(.+)$/.exec(path);
    if (siteMatch) {
      await renderPage(path, () => api.site(siteMatch[1]), (data) => {
        root.innerHTML = shell("sites", sitePage(data), me.user);
        wireSite(data);
      });
      return;
    }
    if (path === "/alerts") {
      await renderPage("/alerts", () => api.alerts(), (data) => {
        root.innerHTML = shell("alerts", alertsPage(data.alerts), me.user);
      });
      api.markAlertsRead().catch(() => {});
      return;
    }
    if (path === "/settings") {
      await renderPage("/settings", () => api.settings(), (data) => {
        root.innerHTML = shell("settings", settingsPage(data.settings, me.user), me.user);
        wireSettings();
      });
      return;
    }

    navigate("/", true);
  } catch (error) {
    if (error.status === 401) {
      sessionCache = null;
      setupCache = null;
      clearPageCache();
      return navigate("/login", true);
    }
    root.innerHTML = shell("", `<div class="card card-full"><div class="empty">${esc(error.message)}</div></div>`);
  }
}

let turnstileToken = null;

async function loadTurnstile(siteKey) {
  const node = document.getElementById("turnstile");
  if (!siteKey || !node) return;
  // A stub window.turnstile (some blockers and extensions define one) must not
  // stop the real script from loading, so check for the render call itself.
  const ready = () => typeof window.turnstile?.render === "function";
  if (!ready()) {
    await new Promise((resolve) => {
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.onload = resolve;
      script.onerror = resolve;
      document.head.appendChild(script);
    });
    for (let i = 0; i < 20 && !ready(); i++) {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  if (!ready()) {
    // The widget could not load (blocked, offline, CSP): drop the reserved space
    // instead of leaving a gap. The server does not require the token.
    node.style.display = "none";
    return;
  }
  try {
    window.turnstile.render(node, {
      sitekey: siteKey,
      theme: "dark",
      callback: (token) => {
        turnstileToken = token;
      },
    });
  } catch {
    node.style.display = "none";
  }
}

function renderAuth(mode, options = {}) {
  root.innerHTML = authShell(authPage(mode, options));
  const form = document.getElementById("auth-form");
  const errorNode = document.getElementById("auth-error");

  if (mode === "signup") {
    api
      .config()
      .then((config) => loadTurnstile(config.turnstileSiteKey))
      .catch(() => {});
  }

  if (mode === "verify" || mode === "reset") {
    const resend = document.getElementById("resend");
    resend?.addEventListener("click", async () => {
      errorNode.textContent = "";
      try {
        if (mode === "reset") await api.forgot({ email: options.email });
        else await api.resendCode({ email: options.email });
        errorNode.style.color = "var(--lime)";
        errorNode.textContent = "New code sent.";
      } catch (error) {
        errorNode.style.color = "";
        errorNode.textContent = error.message;
      }
    });
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    errorNode.style.color = "";
    errorNode.textContent = "";
    try {
      if (mode === "verify") {
        const code = document.getElementById("auth-code").value.trim();
        await api.verify({ email: options.email, code });
        navigate("/", true);
        return;
      }
      if (mode === "forgot") {
        const email = document.getElementById("auth-email").value.trim();
        await api.forgot({ email });
        navigate(`/reset?email=${encodeURIComponent(email)}`, true);
        return;
      }
      if (mode === "reset") {
        const code = document.getElementById("auth-code").value.trim();
        const password = document.getElementById("auth-password").value;
        await api.reset({ email: options.email, code, password });
        navigate("/", true);
        return;
      }
      const email = document.getElementById("auth-email").value.trim();
      const password = document.getElementById("auth-password").value;
      if (mode === "signup") {
        await api.signup({ email, password, turnstile: turnstileToken });
        navigate(`/verify?email=${encodeURIComponent(email)}`, true);
        return;
      }
      if (mode === "setup") {
        const token = new URLSearchParams(location.search).get("token") ?? undefined;
        await api.setup({ email, password, token });
        navigate("/", true);
        return;
      }
      const result = await api.login({ email, password });
      if (result.needsVerification) {
        navigate(`/verify?email=${encodeURIComponent(email)}`, true);
        return;
      }
      navigate("/", true);
    } catch (error) {
      errorNode.textContent = error.message;
    }
  });
}

/* ------------------------------- dialogs -------------------------------- */

function openDialog(html, onMount) {
  const dialog = document.createElement("dialog");
  dialog.className = "dialog";
  dialog.innerHTML = html;
  document.body.appendChild(dialog);
  dialog.addEventListener("close", () => dialog.remove());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  onMount(dialog);
  dialog.showModal();
  return dialog;
}

function addSiteDialog() {
  openDialog(
    `<form class="dialog-body" id="site-form">
      <h3>Add a site</h3>
      <label class="field"><span>Address</span><input id="site-url" placeholder="https://example.com" required autocomplete="off" /></label>
      <label class="field"><span>Name (optional)</span><input id="site-name" placeholder="Example" autocomplete="off" /></label>
      <p class="auth-error" id="site-error"></p>
      <div class="row-actions">
        <button class="chip chip-action" type="submit">Add and check</button>
        <button class="chip" type="button" data-close>Cancel</button>
      </div>
    </form>`,
    (dialog) => {
      dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
      dialog.querySelector("#site-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        const url = dialog.querySelector("#site-url").value.trim();
        const name = dialog.querySelector("#site-name").value.trim();
        const errorNode = dialog.querySelector("#site-error");
        try {
          const result = await api.addSite({ url, name });
          dialog.close();
          navigate(`/sites/${result.site.id}`);
        } catch (error) {
          if (error.status === 402 || /limit/i.test(error.message)) {
            dialog.close();
            upgradeDialog();
            return;
          }
          errorNode.textContent = error.message;
        }
      });
    },
  );
}

function upgradeDialog() {
  openDialog(
    `<div class="dialog-body">
      <h3>Free plan: three sites</h3>
      <p class="hint">You are watching three sites already. The paid plan lifts the limit and keeps everything else the same: same checks, same alerts, no ads.</p>
      <a class="chip chip-action wide" href="https://instagram.com/ostrevon" target="_blank" rel="noreferrer">Ask about the paid plan</a>
      <p class="auth-alt">Message @ostrevon on Instagram and we will sort it out.</p>
      <div class="row-actions"><button class="chip" type="button" data-close>Close</button></div>
    </div>`,
    (dialog) => {
      dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
    },
  );
}

function siteSettingsDialog(site) {
  openDialog(
    `<form class="dialog-body" id="settings-form">
      <h3>${esc(site.name)}</h3>
      <label class="field"><span>Name</span><input id="edit-name" value="${esc(site.name)}" /></label>
      <label class="field"><span>Check every (minutes)</span><input id="edit-interval" type="number" min="1" max="1440" value="${site.interval_minutes}" /></label>
      <label class="field"><span>Certificate warning (days)</span><input id="edit-ssl" type="number" min="1" max="90" value="${site.ssl_warn_days}" /></label>
      <label class="toggle"><input id="edit-enabled" type="checkbox" ${site.enabled ? "checked" : ""} /><span>Monitoring enabled</span></label>
      <div class="row-actions">
        <button class="chip chip-action" type="submit">Save</button>
        <button class="chip" type="button" id="delete-site">Delete site</button>
        <button class="chip" type="button" data-close>Close</button>
      </div>
    </form>`,
    (dialog) => {
      dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
      dialog.querySelector("#settings-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        await api.updateSite(site.id, {
          name: dialog.querySelector("#edit-name").value,
          interval_minutes: Number(dialog.querySelector("#edit-interval").value),
          ssl_warn_days: Number(dialog.querySelector("#edit-ssl").value),
          enabled: dialog.querySelector("#edit-enabled").checked,
        });
        dialog.close();
        route();
      });
      dialog.querySelector("#delete-site").addEventListener("click", async () => {
        if (!confirm(`Delete ${site.name} and its history?`)) return;
        await api.deleteSite(site.id);
        dialog.close();
        navigate("/sites");
      });
    },
  );
}

/* ------------------------------- wiring --------------------------------- */

function wireOverview() {
  document.getElementById("refresh-btn")?.addEventListener("click", () => {
    clearPageCache();
    route();
  });
  document.getElementById("add-site-btn")?.addEventListener("click", addSiteDialog);
  document.getElementById("add-site-rail")?.addEventListener("click", addSiteDialog);
  /* the search button is wired once, globally, at the bottom of this file */
}

function wireSites() {
  document.getElementById("add-site-btn")?.addEventListener("click", addSiteDialog);
  document.getElementById("add-site-rail")?.addEventListener("click", addSiteDialog);
}

function wireSite(data) {
  const site = data.site;
  const activeWindow = (data.maintenance ?? []).find((row) => row.ends_at > Date.now());
  document.getElementById("add-site-rail")?.addEventListener("click", addSiteDialog);
  document.getElementById("pause-alerts")?.addEventListener("click", () => pauseAlertsDialog(site, activeWindow));
  document.getElementById("add-custom-check")?.addEventListener("click", () => {
    const form = document.getElementById("custom-check-form");
    if (form) form.hidden = !form.hidden;
  });
  document.getElementById("custom-check-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    try {
      await api.addCustomCheck(site.id, {
        name: fieldValue(fields, "name"),
        kind: fieldValue(fields, "kind"),
        url: fieldValue(fields, "url"),
        expect: fieldValue(fields, "expect"),
        interval_minutes: Number(fieldValue(fields, "interval_minutes") || 5),
      });
      form.reset();
      form.hidden = true;
      route();
    } catch (error) {
      alert(error.message);
    }
  });
  document.querySelectorAll("[data-run-check]").forEach((button) => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      await api.runCustomCheck(site.id, button.dataset.runCheck).catch(() => {});
      setTimeout(() => route(), 1500);
    });
  });
  document.querySelectorAll("[data-delete-check]").forEach((button) => {
    button.addEventListener("click", async () => {
      if (!confirm("Delete this check?")) return;
      await api.deleteCustomCheck(site.id, button.dataset.deleteCheck).catch(() => {});
      route();
    });
  });
  document.getElementById("copy-badge")?.addEventListener("click", async (event) => {
    const input = document.querySelector(".badge-input");
    if (!input) return;
    try {
      await navigator.clipboard.writeText(input.value);
      event.currentTarget.textContent = "Copied";
      setTimeout(() => {
        event.currentTarget.textContent = "Copy";
      }, 1600);
    } catch {
      input.select();
    }
  });
  document.getElementById("check-now")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = "Checking…";
    try {
      await api.checkSite(site.id, "http");
      await route();
    } catch (error) {
      button.textContent = "Failed";
    }
  });
  document.getElementById("generate-bypass")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const status = document.getElementById("bypass-status");
    const rotating = button.textContent.includes("Rotate");
    if (rotating && !confirm("Rotating replaces the header. The old rule stops matching until you update it.")) return;
    button.disabled = true;
    try {
      await api.siteBypass(site.id, "generate");
      await route();
    } catch (error) {
      status.textContent = error.message;
      button.disabled = false;
    }
  });
  document.getElementById("test-bypass")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const status = document.getElementById("bypass-status");
    button.disabled = true;
    status.textContent = "Asking the site with the header…";
    try {
      const result = await api.siteBypass(site.id, "test");
      status.textContent = result.message;
    } catch (error) {
      status.textContent = error.message;
    }
    button.disabled = false;
  });
  document.getElementById("copy-bypass")?.addEventListener("click", async (event) => {
    const code = document.querySelector(".bypass-code");
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code.textContent.trim());
      event.currentTarget.textContent = "Copied";
      setTimeout(() => {
        event.currentTarget.textContent = "Copy";
      }, 1600);
    } catch {
      /* the text is selectable either way */
    }
  });
  document.getElementById("site-menu")?.addEventListener("click", () => siteSettingsDialog(site));
}

function wireSettings() {
  document.getElementById("add-site-rail")?.addEventListener("click", addSiteDialog);
  const status = document.getElementById("tg-status");
  document.getElementById("tg-connect")?.addEventListener("click", async () => {
    const token = document.getElementById("tg-token").value.trim();
    status.textContent = "Connecting…";
    try {
      const result = await api.telegramConnect(token);
      if (result.connected) {
        status.textContent = `Connected to ${result.chat.name}`;
      } else {
        status.textContent = `Open t.me/${result.botUsername ?? "your bot"} and send /start, then press connect again`;
      }
    } catch (error) {
      status.textContent = error.message;
    }
  });
  document.getElementById("tg-test")?.addEventListener("click", async () => {
    status.textContent = "Sending…";
    try {
      const result = await api.telegramTest();
      status.textContent = result.ok ? "Test sent" : `Failed: ${result.error}`;
    } catch (error) {
      status.textContent = error.message;
    }
  });
  document.getElementById("save-rules")?.addEventListener("click", async () => {
    const note = document.getElementById("rules-status");
    await api.saveSettings({
      cooldown_minutes: Number(document.getElementById("cooldown").value),
      notify_resolved: document.getElementById("notify-resolved").checked,
    });
    note.textContent = "Saved";
    setTimeout(() => (note.textContent = ""), 2000);
  });
  document.getElementById("save-email")?.addEventListener("click", async () => {
    const note = document.getElementById("email-status");
    note.textContent = "Saving…";
    try {
      await api.saveSettings({
        email_alerts: document.getElementById("email-alerts").checked,
        alert_email: document.getElementById("alert-email").value.trim() || null,
      });
      note.textContent = "Saved";
    } catch (error) {
      note.textContent = error.message;
    }
    setTimeout(() => (note.textContent = ""), 2200);
  });
  document.getElementById("save-webhook")?.addEventListener("click", async () => {
    const note = document.getElementById("webhook-status");
    note.textContent = "Saving…";
    try {
      await api.saveSettings({
        webhook_enabled: document.getElementById("webhook-enabled").checked,
        webhook_url: document.getElementById("webhook-url").value.trim() || null,
      });
      note.textContent = "Saved";
    } catch (error) {
      note.textContent = error.message;
    }
    setTimeout(() => (note.textContent = ""), 2200);
  });
  document.getElementById("logout")?.addEventListener("click", async () => {
    await api.logout();
    navigate("/login", true);
  });
}

window.addEventListener("popstate", () => route());
route();
setInterval(() => {
  if (location.pathname === "/" && document.visibilityState === "visible") route();
}, 60_000);




/* --------------------------------- search -------------------------------- */

async function searchDialog() {
  let sites = [];
  try {
    sites = (await api.sites()).sites;
  } catch {
    sites = [];
  }
  openDialog(
    `<div class="dialog-body">
      <h3>Search sites</h3>
      <label class="field"><span>Name or address</span><input id="search-input" placeholder="ronqa, saiff.cyou" autocomplete="off" /></label>
      <div class="search-results" id="search-results"></div>
      <div class="row-actions"><button class="chip" type="button" data-close>Close</button></div>
    </div>`,
    (dialog) => {
      const input = dialog.querySelector("#search-input");
      const list = dialog.querySelector("#search-results");
      const draw = () => {
        const q = input.value.trim().toLowerCase();
        const matches = sites
          .filter((site) => !q || site.name.toLowerCase().includes(q) || site.url.toLowerCase().includes(q))
          .slice(0, 8);
        list.innerHTML = matches.length
          ? matches
              .map(
                (site) => `<a class="site-row" href="/sites/${esc(site.id)}" data-id="${esc(site.id)}">
                  <span class="site-main"><strong>${esc(site.name)}</strong><span>${esc(hostOf(site.url))}</span></span>
                  <span class="site-meta">${site.status === "up" ? "Up" : site.status === "down" ? "Down" : site.status === "slow" ? "Slow" : "—"}</span>
                </a>`,
              )
              .join("")
          : `<p class="hint">${sites.length ? "No site matches that." : "No sites yet."}</p>`;
      };
      input.addEventListener("input", draw);
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          const first = list.querySelector("a[data-id]");
          if (first) first.click();
        }
      });
      list.addEventListener("click", (event) => {
        const link = event.target.closest("a[data-id]");
        if (!link) return;
        event.preventDefault();
        dialog.close();
        navigate(`/sites/${link.dataset.id}`);
      });
      dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
      draw();
      setTimeout(() => input.focus(), 30);
    },
  );
}

document.addEventListener("click", (event) => {
  const button = event.target.closest("#search-btn");
  if (!button) return;
  event.preventDefault();
  searchDialog();
});

/* Internal links navigate in place instead of reloading the document. */
document.addEventListener("click", (event) => {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target.closest("a");
  if (!link) return;
  const href = link.getAttribute("href");
  if (!href || link.target === "_blank" || link.hasAttribute("download")) return;
  if (!href.startsWith("/")) return;
  if (href === location.pathname + location.search) {
    event.preventDefault();
    return;
  }
  event.preventDefault();
  navigate(href);
});

/* Anything that changes data on the server invalidates what we remember. */
onMutation(clearPageCache);

function fieldValue(fields, key) {
  const value = fields.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function pauseAlertsDialog(site, activeWindow) {
  openDialog(
    `<div class="dialog-body">
      <h3>Pause alerts</h3>
      <p class="muted">Checks keep running and keep being recorded. Only the alerts stop, and they come back on their own when the window ends.</p>
      <div class="row-actions">
        <button class="chip chip-action" data-minutes="30">30 minutes</button>
        <button class="chip chip-action" data-minutes="120">2 hours</button>
        <button class="chip chip-action" data-minutes="1440">1 day</button>
        <button class="chip" data-minutes="0">Every site, 1 hour</button>
        ${activeWindow ? `<button class="chip" id="resume-alerts">Resume now</button>` : ""}
        <button class="chip" data-close>Cancel</button>
      </div>
    </div>`,
    (dialog) => {
      dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
      dialog.querySelectorAll("[data-minutes]").forEach((button) => {
        button.addEventListener("click", async () => {
          const minutes = Number(button.dataset.minutes);
          const everything = minutes === 0;
          await api.pauseAlerts({ siteId: everything ? null : site.id, minutes: everything ? 60 : minutes });
          dialog.close();
          route();
        });
      });
      dialog.querySelector("#resume-alerts")?.addEventListener("click", async () => {
        await api.resumeAlerts(activeWindow.id);
        dialog.close();
        route();
      });
    },
  );
}

let whatsNewChecked = false;

/** Once per page load, once per release, and never for someone who joined after it. */
async function maybeShowWhatsNew() {
  if (whatsNewChecked) return;
  whatsNewChecked = true;
  try {
    const data = await api.whatsNew();
    const release = data?.release;
    if (!release) return;
    openDialog(
      `<div class="dialog-body">
        <h3>What is new in ${esc(release.version)}</h3>
        <p class="muted">${esc(release.title)}</p>
        <ul class="release-list">${release.items.map((item) => `<li>${esc(item)}</li>`).join("")}</ul>
        <div class="row-actions"><button class="chip chip-action" id="dismiss-whats-new">Got it</button></div>
      </div>`,
      (dialog) => {
        const dismiss = () => api.dismissWhatsNew(release.version).catch(() => {});
        dialog.querySelector("#dismiss-whats-new").addEventListener("click", () => {
          dismiss();
          dialog.close();
        });
        dialog.addEventListener("close", dismiss);
      },
    );
  } catch {
    /* never let a changelog break the app */
  }
}
