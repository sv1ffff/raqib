let onWrite = null;

export function onMutation(fn) {
  onWrite = fn;
}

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
    throw error;
  }
  // Marking alerts as read does not change what any page shows.
  const write = (options.method ?? "GET").toUpperCase() !== "GET" && !path.startsWith("/api/alerts/read");
  if (onWrite && write) onWrite();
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
  alerts: (limit = 60) => req(`/api/alerts?limit=${limit}`),
  markAlertsRead: () => req("/api/alerts/read", { method: "POST" }),
  settings: () => req("/api/settings"),
  saveSettings: (body) => req("/api/settings", { method: "PATCH", body: JSON.stringify(body) }),
  telegramConnect: (token) =>
    req("/api/telegram/connect", { method: "POST", body: JSON.stringify({ token }) }),
  telegramTest: () => req("/api/telegram/test", { method: "POST" }),
};
