#!/usr/bin/env python3
"""Build raqib: embed the web assets, compile the worker, bundle it into one module."""
import base64
import hashlib
import json
import pathlib
import re
import subprocess
import time
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
DIST = ROOT / "dist"

CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".webmanifest": "application/manifest+json",
    ".json": "application/json",
    ".woff2": "font/woff2",
}

MODULE_ORDER = ["assets", "schema", "db", "auth", "signup", "alerts", "badge", "checks", "latency", "vantage", "security", "releases", "scheduler", "api"]


def build_assets() -> int:
    entries = {}
    for path in sorted(WEB.rglob("*")):
        if not path.is_file():
            continue
        rel = "/" + path.relative_to(WEB).as_posix()
        if path.suffix in {".png", ".jpg", ".jpeg", ".webp", ".ico"}:
            entries[rel] = {
                "type": CONTENT_TYPES.get(path.suffix, "application/octet-stream"),
                "body": base64.b64encode(path.read_bytes()).decode("ascii"),
                "b64": True,
            }
            continue
        entries[rel] = {
            "type": CONTENT_TYPES.get(path.suffix, "application/octet-stream"),
            "body": path.read_text(encoding="utf-8"),
            "b64": False,
        }
    version = hashlib.sha1("".join(e["body"] for e in entries.values()).encode()).hexdigest()[:6] + str(int(time.time()))[-5:]
    if "/index.html" in entries:
        body = entries["/index.html"]["body"]
        body = body.replace('href="/styles.css"', f'href="/styles.css?v={version}"')
        body = body.replace('src="/app.js"', f'src="/app.js?v={version}"')
        body = body.replace('href="/favicon.svg"', f'href="/favicon.svg?v={version}"')
        entries["/index.html"]["body"] = body
    for module in ("/app.js", "/pages.js"):
        if module in entries:
            body = entries[module]["body"]
            for dep in ("./ui.js", "./api.js", "./pages.js"):
                body = body.replace(f'from "{dep}"', f'from "{dep}?v={version}"')
            entries[module]["body"] = body
    lines = ["export const ASSETS: Record<string, { type: string; body: string; b64?: boolean }> = {"]
    for rel, entry in entries.items():
        flag = ", b64: true" if entry.get("b64") else ""
        lines.append(
            f"  {json.dumps(rel)}: {{ type: {json.dumps(entry['type'])}, body: {json.dumps(entry['body'])}{flag} }},"
        )
    lines.append("};")
    (ROOT / "src" / "assets.ts").write_text("\n".join(lines) + "\n", encoding="utf-8")
    return len(entries)


def strip_imports(source: str) -> str:
    return re.sub(r"^import\s+[^;]*;\s*$", "", source, flags=re.MULTILINE)


def build_worker() -> int:
    chunks = []
    for name in MODULE_ORDER:
        source = strip_imports((DIST / f"{name}.js").read_text(encoding="utf-8"))
        source = re.sub(r"^export\s+", "", source, flags=re.MULTILINE)
        chunks.append(source)
    entry = strip_imports((DIST / "index.js").read_text(encoding="utf-8"))
    bundle = "\n".join(chunks) + "\n" + entry
    (ROOT / "worker.js").write_text(bundle, encoding="utf-8")
    return len(bundle)


def main() -> None:
    count = build_assets()
    print(f"assets embedded: {count}")
    result = subprocess.run(
        ["tsc", "-p", "tsconfig.worker.json"], cwd=ROOT, capture_output=True, text=True
    )
    if result.returncode != 0:
        print(result.stdout)
        print(result.stderr)
        sys.exit(1)
    size = build_worker()
    print(f"worker bundled: {size} bytes")


if __name__ == "__main__":
    main()
