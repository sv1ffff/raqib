#!/usr/bin/env python3
"""Deploy raqib to Cloudflare Workers using the account API token."""
import json
import mimetypes
import pathlib
import os
import sys
import urllib.error
import urllib.request
import uuid

ROOT = pathlib.Path(__file__).resolve().parent.parent
TOKEN_FILE = pathlib.Path("/home/sandbox/.vault/cloudflare-api-token-saiff-cyou-582fae/password")
ACCOUNT_ID = "93bd355a427fed58a6abbe31101db94b"
ZONE_ID = "db276912a608dc85e1f48073df0045ec"
WORKER_NAME = os.environ.get("RAQIB_WORKER", "raqib")
HOSTNAME = "raqib.saiff.cyou"
API = "https://api.cloudflare.com/client/v4"
SETUP_TOKEN_FILE = pathlib.Path("/tmp/setup-token")
SETUP_TOKEN = SETUP_TOKEN_FILE.read_text().strip() if SETUP_TOKEN_FILE.exists() else ""


# Where the token comes from, in order: an environment variable, a file at
# /tmp/cf-token, then the vault path this script has always used.
TOKEN_ENV = "CF_API_TOKEN"
FALLBACK_FILE = pathlib.Path("/tmp/cf-token")


def token() -> str:
    from_env = os.environ.get(TOKEN_ENV, "").strip()
    if from_env:
        return from_env
    if FALLBACK_FILE.exists():
        value = FALLBACK_FILE.read_text(encoding="utf-8").strip()
        if value:
            return value
    return TOKEN_FILE.read_text(encoding="utf-8").strip()


def api(method: str, path: str, body: bytes | None = None, content_type: str = "application/json") -> dict:
    request = urllib.request.Request(
        API + path,
        data=body,
        method=method,
        headers={"Authorization": f"Bearer {token()}", "Content-Type": content_type},
    )
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            raw = response.read().decode("utf-8", "replace")
            try:
                return json.loads(raw)
            except json.JSONDecodeError:
                return {"raw": raw[:200], "success": True}
    except urllib.error.HTTPError as error:
        payload = error.read().decode("utf-8", "replace")
        raise SystemExit(f"{method} {path} -> {error.code}: {payload[:2000]}")


def migrations_metadata() -> dict:
    try:
        api("GET", f"/accounts/{ACCOUNT_ID}/workers/scripts/{WORKER_NAME}")
        return {"new_tag": "v1", "old_tag": "v1"}
    except SystemExit:
        return {"new_tag": "v1", "new_sqlite_classes": ["RaqibDB"]}


MIGRATIONS: dict = {}


def upload_worker() -> dict:
    global MIGRATIONS
    MIGRATIONS = migrations_metadata()
    metadata = {
        "main_module": "worker.js",
        "compatibility_date": "2026-12-01",
        "compatibility_flags": ["nodejs_compat"],
        "bindings": [
            {"type": "durable_object_namespace", "name": "DB", "class_name": "RaqibDB"},
            {"type": "plain_text", "name": "OWNER_EMAIL", "text": "santadisx@gmail.com"},
        ] + ([{"type": "plain_text", "name": "SETUP_TOKEN", "text": SETUP_TOKEN}] if SETUP_TOKEN else []),
        "migrations": MIGRATIONS,
        "observability": {"enabled": True},
    }
    boundary = "----raqib" + uuid.uuid4().hex
    code = (ROOT / "worker.js").read_bytes()
    parts = []
    parts.append(f"--{boundary}\r\nContent-Disposition: form-data; name=\"metadata\"\r\nContent-Type: application/json\r\n\r\n{json.dumps(metadata)}\r\n".encode())
    parts.append(f"--{boundary}\r\nContent-Disposition: form-data; name=\"worker.js\"; filename=\"worker.js\"\r\nContent-Type: application/javascript+module\r\n\r\n".encode() + code + b"\r\n")
    parts.append(f"--{boundary}--\r\n".encode())
    payload = b"".join(parts)
    return api(
        "PUT",
        f"/accounts/{ACCOUNT_ID}/workers/scripts/{WORKER_NAME}",
        payload,
        f"multipart/form-data; boundary={boundary}",
    )


def set_schedule() -> dict:
    body = json.dumps([{"cron": "* * * * *"}]).encode()
    return api("PUT", f"/accounts/{ACCOUNT_ID}/workers/scripts/{WORKER_NAME}/schedules", body)


def attach_domain() -> dict:
    existing = api("GET", f"/accounts/{ACCOUNT_ID}/workers/domains")
    for item in existing.get("result", []):
        if item.get("hostname") == HOSTNAME:
            return {"already": True, "id": item.get("id")}
    body = json.dumps(
        {
            "environment": "production",
            "hostname": HOSTNAME,
            "service": WORKER_NAME,
            "zone_id": ZONE_ID,
        }
    ).encode()
    return api("POST", f"/accounts/{ACCOUNT_ID}/workers/domains", body)


def main() -> None:
    which = sys.argv[1] if len(sys.argv) > 1 else "all"
    if which in ("all", "worker"):
        result = upload_worker()
        print("worker:", json.dumps(result.get("result", {}).get("id") or result.get("errors"))[:300])
    if which in ("all", "schedule"):
        result = set_schedule()
        print("schedule:", json.dumps(result.get("result"))[:300])
    if which in ("all", "domain"):
        result = attach_domain()
        print("domain:", json.dumps(result)[:400])


if __name__ == "__main__":
    main()
