import { handleApi } from "./api";
import { badgeFor } from "./badge";
import { ASSETS } from "./assets";
import { RaqibDB } from "./db";
import { runScheduler } from "./scheduler";
import type { Env } from "./types";

export { RaqibDB };

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      return handleApi(request, env, ctx);
    }
    const badge = /^\/badge\/([a-z0-9]+)\.svg$/i.exec(url.pathname);
    if (badge) {
      const found = await badgeFor(env, badge[1]);
      if (!found) return new Response("Not found", { status: 404 });
      return new Response(found.svg, {
        headers: {
          "content-type": "image/svg+xml; charset=utf-8",
          // Short enough to stay honest when a site goes down, long enough that
          // a README full of badges never costs more than a few reads a minute.
          "cache-control": "public, max-age=60, s-maxage=60",
          "x-content-type-options": "nosniff",
        },
      });
    }
    const path = url.pathname === "/" ? "/index.html" : url.pathname;
    const asset = ASSETS[path] ?? (path.includes(".") ? null : ASSETS["/index.html"]);
    if (!asset) return new Response("Not found", { status: 404 });
    const body = asset.b64
      ? Uint8Array.from(atob(asset.body), (c) => c.charCodeAt(0))
      : asset.body;
    // The app shell is never cached so a deploy lands immediately; the files it
    // references carry ?v=<build>, so they can be cached hard.
    const versioned = url.searchParams.has("v");
    const cache =
      path === "/og.png"
        ? "public, max-age=3600"
        : path === "/index.html"
          ? "no-store"
          : versioned
            ? "public, max-age=31536000, immutable"
            : "public, max-age=300";
    return new Response(body, {
      headers: {
        "content-type": asset.type,
        "cache-control": cache,
        "x-content-type-options": "nosniff",
      },
    });
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runScheduler(env));
  },
};
