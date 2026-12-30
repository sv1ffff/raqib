export const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    iterations INTEGER NOT NULL,
    role TEXT NOT NULL DEFAULT 'owner',
    created_at INTEGER NOT NULL,
    last_login_at INTEGER,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    ua TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS sites (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    interval_minutes INTEGER NOT NULL DEFAULT 5,
    ssl_warn_days INTEGER NOT NULL DEFAULT 14,
    next_http_at INTEGER NOT NULL,
    next_ssl_at INTEGER NOT NULL,
    next_seo_at INTEGER NOT NULL,
    next_links_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'unknown',
    status_since INTEGER,
    last_http_at INTEGER,
    last_status_code INTEGER,
    last_latency_ms INTEGER,
    last_error TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS checks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    site_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    ts INTEGER NOT NULL,
    ok INTEGER NOT NULL,
    status_code INTEGER,
    latency_ms INTEGER,
    detail TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_checks_site_kind_ts ON checks (site_id, kind, ts)`,
  `CREATE INDEX IF NOT EXISTS idx_checks_ts ON checks (ts)`,
  `CREATE TABLE IF NOT EXISTS incidents (
    id TEXT PRIMARY KEY,
    site_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    severity TEXT NOT NULL,
    summary TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    resolved_at INTEGER,
    meta TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_incidents_site ON incidents (site_id, started_at)`,
  `CREATE TABLE IF NOT EXISTS alerts (
    id TEXT PRIMARY KEY,
    site_id TEXT,
    incident_id TEXT,
    channel TEXT NOT NULL,
    ts INTEGER NOT NULL,
    ok INTEGER NOT NULL,
    title TEXT NOT NULL,
    text TEXT NOT NULL,
    error TEXT,
    read_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_alerts_ts ON alerts (ts)`,
  `CREATE TABLE IF NOT EXISTS settings (
    user_id TEXT PRIMARY KEY,
    telegram_token TEXT,
    telegram_chat_id TEXT,
    telegram_enabled INTEGER NOT NULL DEFAULT 0,
    cooldown_minutes INTEGER NOT NULL DEFAULT 30,
    notify_resolved INTEGER NOT NULL DEFAULT 1,
    quiet_from INTEGER,
    quiet_to INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS seo_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    site_id TEXT NOT NULL,
    ts INTEGER NOT NULL,
    score INTEGER,
    issues TEXT,
    data TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_seo_site_ts ON seo_snapshots (site_id, ts)`,
  `CREATE TABLE IF NOT EXISTS links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    site_id TEXT NOT NULL,
    url TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    http_status INTEGER,
    ok INTEGER,
    found_on TEXT,
    checked_at INTEGER,
    UNIQUE (site_id, url)
  )`,
  `CREATE TABLE IF NOT EXISTS email_codes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    email TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    purpose TEXT NOT NULL DEFAULT 'signup',
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_codes_email ON email_codes (email, created_at)`,
  `CREATE TABLE IF NOT EXISTS rate_limits (
    key TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    count INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS ssl_certs (
    site_id TEXT PRIMARY KEY,
    not_after INTEGER,
    issuer TEXT,
    checked_at INTEGER,
    ok INTEGER,
    note TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS rollup_hourly (
    site_id TEXT NOT NULL,
    hour INTEGER NOT NULL,
    total INTEGER NOT NULL DEFAULT 0,
    ok INTEGER NOT NULL DEFAULT 0,
    sum_latency INTEGER NOT NULL DEFAULT 0,
    max_latency INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (site_id, hour)
  )`,
  `CREATE TABLE IF NOT EXISTS rollup_daily (
    site_id TEXT NOT NULL,
    day INTEGER NOT NULL,
    total INTEGER NOT NULL DEFAULT 0,
    ok INTEGER NOT NULL DEFAULT 0,
    sum_latency INTEGER NOT NULL DEFAULT 0,
    max_latency INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (site_id, day)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_rollup_hour ON rollup_hourly (hour)`,
  `CREATE TABLE IF NOT EXISTS maintenance (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    site_id TEXT,
    starts_at INTEGER NOT NULL,
    ends_at INTEGER NOT NULL,
    note TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_maintenance_window ON maintenance (user_id, starts_at, ends_at)`,
  `CREATE TABLE IF NOT EXISTS custom_checks (
    id TEXT PRIMARY KEY,
    site_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    url TEXT NOT NULL,
    expect TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    interval_minutes INTEGER NOT NULL DEFAULT 5,
    next_at INTEGER NOT NULL,
    last_ok INTEGER,
    last_note TEXT,
    last_at INTEGER,
    last_ms INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_custom_site ON custom_checks (site_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS security_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    site_id TEXT NOT NULL,
    ts INTEGER NOT NULL,
    score INTEGER,
    data TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_security_site_ts ON security_snapshots (site_id, ts)`,
  `CREATE TABLE IF NOT EXISTS changes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    site_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    field TEXT NOT NULL,
    ts INTEGER NOT NULL,
    old_value TEXT,
    new_value TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_changes_site_ts ON changes (site_id, ts)`,
];
