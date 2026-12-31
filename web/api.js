let onWrite = null;
let onSession = null;

export function onMutation(fn) {
  onWrite = fn;
}

/** Who is signed in changes on these; the cached session has to go with them. */
export function onSessionChange(fn) {
  onSession = fn;
}

const SESSION_PATHS = /^\/api\/(login|logout|verify|reset|setup)$/;

async function req(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: options.body ? { "content-type": "application/json" } : undefined,
    ...options,
  });
  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  if (!response.ok) {
    const error = new Error(data.error || `request failed (${response.status})`);
    error.status = response.status;
    // A session the server no longer honours must not stay cached on the page.
    if (response.status === 401 && onSession) onSession();
    throw error;
  }
  // Marking alerts as read does not change what any page shows.
  const write = (options.method ?? "GET").toUpperCase() !== "GET" && !path.startsWith("/api/alerts/read");
  if (onWrite && write) onWrite();
  if (onSession && SESSION_PATHS.test(path.split("?")[0])) onSession();
  return data;
}

export const api = {
  config: () => req("/api/config"),
  signup: (body) => req("/api/signup", { method: "POST", body: JSON.stringify(body) }),
  verify: (body) => req("/api/verify", { method: "POST", body: JSON.stringify(body) }),
  resendCode: (body) => req("/api/resend-code", { method: "POST", body: JSON.stringify(body) }),
  forgot: (body) => req("/api/forgot", { method: "POST", body: JSON.stringify(body) }),
  reset: (body) => req("/api/reset", { method: "POST", body: JSON.stringify(body) }),
  setupStatus: () => req("/api/setup/status"),
  setup: (body) => req("/api/setup", { method: "POST", body: JSON.stringify(body) }),
  login: (body) => req("/api/login", { method: "POST", body: JSON.stringify(body) }),
  logout: () => req("/api/logout", { method: "POST" }),
  me: () => req("/api/me"),
  overview: () => req("/api/overview"),
  sites: () => req("/api/sites"),
  addSite: (body) => req("/api/sites", { method: "POST", body: JSON.stringify(body) }),
  site: (id) => req(`/api/sites/${id}`),
  updateSite: (id, body) => req(`/api/sites/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteSite: (id) => req(`/api/sites/${id}`, { method: "DELETE" }),
  checkSite: (id, kind) => req(`/api/sites/${id}/check?kind=${kind}`, { method: "POST" }),
  siteBypass: (id, action) => req(`/api/sites/${id}/bypass`, { method: "POST", body: JSON.stringify({ action }) }),
  customChecks: (id) => req(`/api/sites/${id}/checks`),
  addCustomCheck: (id, body) => req(`/api/sites/${id}/checks`, { method: "POST", body: JSON.stringify(body) }),
  runCustomCheck: (id, checkId) => req(`/api/sites/${id}/checks/${checkId}/run`, { method: "POST" }),
  deleteCustomCheck: (id, checkId) => req(`/api/sites/${id}/checks/${checkId}`, { method: "DELETE" }),
  maintenance: () => req("/api/maintenance"),
  pauseAlerts: (body) => req("/api/maintenance", { method: "POST", body: JSON.stringify(body) }),
  resumeAlerts: (id) => req(`/api/maintenance/${id}`, { method: "DELETE" }),
  alerts: (limit = 60) => req(`/api/alerts?limit=${limit}`),
  whatsNew: () => req("/api/whats-new"),
  dismissWhatsNew: (version) => req("/api/whats-new/dismiss", { method: "POST", body: JSON.stringify({ version }) }),
  markAlertsRead: () => req("/api/alerts/read", { method: "POST" }),
  settings: () => req("/api/settings"),
  saveSettings: (body) => req("/api/settings", { method: "PATCH", body: JSON.stringify(body) }),
  telegramConnect: (token) =>
    req("/api/telegram/connect", { method: "POST", body: JSON.stringify({ token }) }),
  telegramTest: () => req("/api/telegram/test", { method: "POST" }),
};
