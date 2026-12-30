import { afterEach, describe, expect, it, vi } from "vitest";
import { auditSeo, checkHttp, describeError, extractLinks, hostOf } from "../src/checks";

type Routes = Record<string, () => Response | Promise<Response>>;

function stubFetch(routes: Routes) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push(url);
    const route = routes[url];
    if (!route) throw new Error(`unexpected fetch ${url}`);
    return route();
  });
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const words = (n: number) => Array.from({ length: n }, () => "word").join(" ");

const goodPage = `<!doctype html>
<html lang="en">
<head>
  <title>Raqib watches every site you run around the clock</title>
  <meta name="description" content="Uptime, response time, certificates, SEO and broken links for every site you run, checked around the clock, with alerts on Telegram.">
  <link rel="canonical" href="https://example.com/">
  <meta property="og:image" content="https://example.com/og.png">
</head>
<body><h1>One dashboard</h1><img src="/a.png" alt="dashboard"><p>${words(150)}</p></body>
</html>`;

const robotsTxt = "User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml\n";
const sitemapXml = "<urlset><url><loc>https://example.com/</loc></url><url><loc>https://example.com/about</loc></url></urlset>";

describe("describeError", () => {
  it("names a timeout", () => {
    const error = new Error("The operation was aborted due to timeout");
    error.name = "TimeoutError";
    expect(describeError(error)).toBe("timeout");
  });

  it("names a failed connection", () => {
    expect(describeError(new TypeError("fetch failed"))).toBe("connection failed");
  });

  it("keeps other messages short", () => {
    expect(describeError(new Error("x".repeat(500))).length).toBe(200);
  });

  it("handles values that are not errors", () => {
    expect(describeError("nope")).toBe("nope");
  });
});

describe("hostOf", () => {
  it("drops the www prefix", () => {
    expect(hostOf("https://www.example.com/path")).toBe("example.com");
  });

  it("returns the input when it is not a url", () => {
    expect(hostOf("not a url")).toBe("not a url");
  });
});

describe("checkHttp", () => {
  it("reports a 200 as up with no error", async () => {
    stubFetch({ "https://example.com": () => new Response(null, { status: 200 }) });
    const result = await checkHttp("https://example.com");
    expect(result).toMatchObject({ ok: true, status: 200, error: null });
    expect(result.latency).toBeGreaterThanOrEqual(0);
  });

  it("reports a 404 as down with the reason", async () => {
    stubFetch({ "https://example.com": () => new Response(null, { status: 404 }) });
    expect(await checkHttp("https://example.com")).toMatchObject({ ok: false, status: 404, error: "not found 404" });
  });

  it("reports a 500 as a server error", async () => {
    stubFetch({ "https://example.com": () => new Response(null, { status: 500 }) });
    expect(await checkHttp("https://example.com")).toMatchObject({ ok: false, error: "server error 500" });
  });

  it("counts a blocked 403 as up, with a note", async () => {
    stubFetch({ "https://example.com": () => new Response(null, { status: 403 }) });
    expect(await checkHttp("https://example.com")).toMatchObject({
      ok: true,
      status: 403,
      error: "http 403 — access blocked",
    });
  });

  it("reports a connection failure instead of throwing", async () => {
    stubFetch({ "https://example.com": () => Promise.reject(new TypeError("fetch failed")) });
    expect(await checkHttp("https://example.com")).toMatchObject({ ok: false, status: null, error: "connection failed" });
  });
});

describe("auditSeo", () => {
  it("gives a clean page 100 and no issues", async () => {
    stubFetch({
      "https://example.com": () => new Response(goodPage, { status: 200 }),
      "https://example.com/robots.txt": () => new Response(robotsTxt, { status: 200 }),
      "https://example.com/sitemap.xml": () => new Response(sitemapXml, { status: 200 }),
    });
    const report = await auditSeo("https://example.com");
    expect(report.error).toBeNull();
    expect(report.score).toBe(100);
    expect(report.issues).toEqual([]);
    expect(report).toMatchObject({ h1: 1, images: 1, imagesMissingAlt: 0, ogImage: true, robotsTxt: true, sitemapUrls: 2 });
  });

  it("names each problem on a page that has none of the basics", async () => {
    stubFetch({
      "https://example.com": () => new Response("<html><body><p>hi</p></body></html>", { status: 200 }),
      "https://example.com/robots.txt": () => new Response("", { status: 404 }),
      "https://example.com/sitemap.xml": () => new Response("", { status: 404 }),
    });
    const report = await auditSeo("https://example.com");
    const ids = report.issues.map((issue) => issue.id);
    expect(ids).toEqual(
      expect.arrayContaining(["title", "description", "h1-missing", "canonical", "og-image", "lang", "thin", "robots", "sitemap"]),
    );
    expect(report.score).toBeLessThan(40);
    expect(report.robotsTxt).toBe(false);
    expect(report.sitemapUrls).toBe(0);
  });

  it("reports a noindex page as a high severity problem", async () => {
    stubFetch({
      "https://example.com": () =>
        new Response(goodPage.replace("<head>", '<head><meta name="robots" content="noindex">'), { status: 200 }),
      "https://example.com/robots.txt": () => new Response(robotsTxt, { status: 200 }),
      "https://example.com/sitemap.xml": () => new Response(sitemapXml, { status: 200 }),
    });
    const report = await auditSeo("https://example.com");
    expect(report.issues.find((issue) => issue.id === "noindex")).toMatchObject({ severity: "high" });
    expect(report.score).toBe(60);
  });

  it("stops at the status code when the page is not reachable", async () => {
    stubFetch({ "https://example.com": () => new Response("gone", { status: 404 }) });
    const report = await auditSeo("https://example.com");
    expect(report).toMatchObject({ ok: false, score: 0, error: "http 404" });
  });

  it("decodes numeric html entities in the title and description", async () => {
    const page = goodPage
      .replace("Raqib watches every site you run around the clock", "Tom&#8217;s guide to watching every site you run")
      .replace("Uptime, response time, certificates", "Uptime &#x2014; response time, certificates");
    stubFetch({
      "https://example.com": () => new Response(page, { status: 200 }),
      "https://example.com/robots.txt": () => new Response(robotsTxt, { status: 200 }),
      "https://example.com/sitemap.xml": () => new Response(sitemapXml, { status: 200 }),
    });
    const report = await auditSeo("https://example.com");
    expect(report.title).toBe("Tom’s guide to watching every site you run");
    expect(report.description).toContain("Uptime — response time");
  });
});

describe("extractLinks", () => {
  const html = `<html><body>
    <a href="/about">About</a>
    <a href="https://example.com/pricing/">Pricing</a>
    <a href="/about#team">About again</a>
    <a href="https://other.example.net/">Elsewhere</a>
    <a href="mailto:hi@example.com">Mail</a>
    <a href="/logo.png">Image</a>
    <a href="#top">Top</a>
  </body></html>`;

  it("keeps same-site pages, normalised and deduplicated", async () => {
    stubFetch({ "https://example.com": () => new Response(html, { status: 200 }) });
    expect(await extractLinks("https://example.com")).toEqual([
      "https://example.com/about",
      "https://example.com/pricing",
    ]);
  });

  it("returns nothing when the page does not load", async () => {
    stubFetch({ "https://example.com": () => new Response("", { status: 500 }) });
    expect(await extractLinks("https://example.com")).toEqual([]);
  });
});
