import { handleApi } from "./api";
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
    const path = url.pathname === "/" ? "/index.html" : url.pathname;
    const asset = ASSETS[path] ?? (path.includes(".") ? null : ASSETS["/index.html"]);
    if (!asset) return new Response("Not found", { status: 404 });
    const body = asset.b64
      ? Uint8Array.from(atob(asset.body), (c) => c.charCodeAt(0))
      : asset.body;
    return new Response(body, {
      headers: {
        "content-type": asset.type,
        "cache-control": path === "/og.png" ? "public, max-age=3600" : "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runScheduler(env));
  },
};
