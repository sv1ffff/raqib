export interface Env {
  ASSETS: Fetcher;
  DB: DurableObjectNamespace;
  OWNER_EMAIL?: string;
  SETUP_TOKEN?: string;
}

export type Site = {
  id: string;
  user_id: string;
  name: string;
  url: string;
  enabled: number;
  interval_minutes: number;
  ssl_warn_days: number;
  next_http_at: number;
  next_ssl_at: number;
  next_seo_at: number;
  next_links_at: number;
  status: string;
  status_since: number | null;
  last_http_at: number | null;
  last_status_code: number | null;
  last_latency_ms: number | null;
  last_error: string | null;
  /** A header a site's WAF can be told to skip, so a walled site can be read. */
  bypass_name: string | null;
  bypass_value: string | null;
  sort_order: number;
  created_at: number;
};

export type Incident = {
  id: string;
  site_id: string;
  kind: string;
  severity: string;
  summary: string;
  started_at: number;
  resolved_at: number | null;
  meta: string | null;
};

export type Check = {
  id: number;
  site_id: string;
  kind: string;
  ts: number;
  ok: number;
  status_code: number | null;
  latency_ms: number | null;
  detail: string | null;
};

export type Maintenance = {
  id: string;
  user_id: string;
  site_id: string | null;
  starts_at: number;
  ends_at: number;
  note: string | null;
  created_at: number;
};

export type CustomCheck = {
  id: string;
  site_id: string;
  user_id: string;
  name: string;
  kind: string;
  url: string;
  expect: string | null;
  enabled: number;
  interval_minutes: number;
  next_at: number;
  last_ok: number | null;
  last_note: string | null;
  last_at: number | null;
  last_ms: number | null;
  created_at: number;
};
