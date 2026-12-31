import { describe, expect, it } from "vitest";
import { majorityUp, vantageLine, type VantageResult } from "../src/vantage";

const node = (ok: boolean, city: string) => ({ node: city.toLowerCase(), country: city, city, ok, status: ok ? 200 : null, ms: 120 });

function result(nodes: VantageResult["nodes"]): VantageResult {
  const up = nodes.filter((n) => n.ok).length;
  return { asked: nodes.length, answered: nodes.length, up, down: nodes.length - up, nodes, link: null, note: null };
}

describe("vantage majority", () => {
  it("calls a site up when most of the other locations reach it", () => {
    expect(majorityUp(result([node(true, "Berlin"), node(true, "Paris"), node(false, "Sofia")]))).toBe(true);
  });

  it("calls a site down when most of the other locations fail", () => {
    expect(majorityUp(result([node(false, "Berlin"), node(false, "Paris"), node(true, "Sofia")]))).toBe(false);
  });

  it("does not decide on a tie or on a single answer", () => {
    expect(majorityUp(result([node(true, "Berlin"), node(false, "Paris")]))).toBe(null);
    expect(majorityUp(result([node(true, "Berlin")]))).toBe(null);
    expect(majorityUp(null)).toBe(null);
  });

  it("says where the answers came from", () => {
    expect(vantageLine(result([node(true, "Berlin"), node(true, "Paris"), node(true, "Sofia")]))).toBe(
      "up from 3 of 3 other locations",
    );
    expect(vantageLine(result([node(false, "Berlin"), node(false, "Paris")]))).toBe("down from all 2 other locations");
  });
});
