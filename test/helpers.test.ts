import { describe, expect, it } from "vitest";
import { clearCookie, readCookie, sessionCookie } from "../src/auth";
import { clientIp, newCode } from "../src/signup";
import { randomId } from "../src/alerts";
import { durationLabel, escapeHtml, timeLabel } from "../src/scheduler";

function request(headers: Record<string, string>): Request {
  return new Request("https://raqib.saiff.cyou/api/me", { headers });
}

describe("readCookie", () => {
  it("returns null when there is no cookie header", () => {
    expect(readCookie(request({}), "raqib_session")).toBeNull();
  });

  it("picks the named cookie out of several", () => {
    const req = request({ cookie: "theme=dark; raqib_session=abc123; lang=en" });
    expect(readCookie(req, "raqib_session")).toBe("abc123");
  });

  it("does not match a cookie whose name only starts with the one asked for", () => {
    const req = request({ cookie: "raqib_session_backup=other" });
    expect(readCookie(req, "raqib_session")).toBeNull();
  });

  it("decodes a percent-encoded value", () => {
    const req = request({ cookie: "raqib_session=a%20b" });
    expect(readCookie(req, "raqib_session")).toBe("a b");
  });

  it("treats a malformed escape as no session instead of throwing", () => {
    const req = request({ cookie: "raqib_session=%E0%A4%A" });
    expect(() => readCookie(req, "raqib_session")).not.toThrow();
    expect(readCookie(req, "raqib_session")).toBe("%E0%A4%A");
  });

});

describe("session cookies", () => {
  it("marks the session cookie http-only, secure and lax", () => {
    const cookie = sessionCookie("abc123");
    expect(cookie).toContain("raqib_session=abc123");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Max-Age=2592000");
  });

  it("expires the cookie on sign out", () => {
    expect(clearCookie()).toContain("Max-Age=0");
  });
});

describe("newCode", () => {
  it("is always six digits", () => {
    for (let i = 0; i < 200; i += 1) {
      const code = newCode();
      expect(code).toMatch(/^\d{6}$/);
    }
  });
});

describe("clientIp", () => {
  it("prefers the Cloudflare header", () => {
    const req = request({ "cf-connecting-ip": "1.2.3.4", "x-forwarded-for": "5.6.7.8" });
    expect(clientIp(req)).toBe("1.2.3.4");
  });

  it("falls back to the first forwarded address", () => {
    const req = request({ "x-forwarded-for": "5.6.7.8, 9.9.9.9" });
    expect(clientIp(req)).toBe("5.6.7.8");
  });

  it("returns null when neither header is present", () => {
    expect(clientIp(request({}))).toBeNull();
  });
});

describe("escapeHtml", () => {
  it("escapes the three characters Telegram parses", () => {
    expect(escapeHtml("<b>a & b</b>")).toBe("&lt;b&gt;a &amp; b&lt;/b&gt;");
  });

  it("leaves plain text alone", () => {
    expect(escapeHtml("all good")).toBe("all good");
  });
});

describe("timeLabel", () => {
  it("renders in Cairo time", () => {
    expect(timeLabel(Date.UTC(2026, 0, 1, 10, 30))).toBe("12:30");
  });
});

describe("durationLabel", () => {
  it("never reports less than a minute", () => {
    expect(durationLabel(0)).toBe("1m");
    expect(durationLabel(20_000)).toBe("1m");
  });

  it("moves up through minutes, hours and days", () => {
    expect(durationLabel(90 * 60_000)).toBe("1h 30m");
    expect(durationLabel(60 * 60_000)).toBe("1h");
    expect(durationLabel(26 * 60 * 60_000)).toBe("1d 2h");
  });
});

describe("randomId", () => {
  it("prefixes sixteen hex characters", () => {
    expect(randomId("inc_")).toMatch(/^inc_[0-9a-f]{16}$/);
  });

  it("does not repeat", () => {
    const ids = new Set(Array.from({ length: 500 }, () => randomId("x_")));
    expect(ids.size).toBe(500);
  });
});
