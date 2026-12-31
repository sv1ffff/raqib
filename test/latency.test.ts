import { describe, expect, it } from "vitest";
import { addSample, bucketOf, formatHistogram, medianOf, mergeHistograms, p95, p95Of, parseHistogram } from "../src/latency";

describe("latency histogram", () => {
  it("keeps every sample and puts it in the right bucket", () => {
    const hist = [120, 130, 140, 150].reduce<string>((acc, ms) => addSample(acc, ms), "");
    expect(parseHistogram(hist).reduce((a, b) => a + b, 0)).toBe(4);
    expect(p95(hist)).toBe(200); // 150 ms sits in the 150-200 bucket
  });

  it("reports the tail, not the average", () => {
    // Nine fast answers and one very slow one: the average is 480 ms, which
    // reads as fine. p95 has to be the slow one.
    const samples = [80, 80, 80, 80, 80, 80, 80, 80, 80, 4000];
    const hist = samples.reduce<string>((acc, ms) => addSample(acc, ms), "");
    expect(p95(hist)).toBeGreaterThan(3000);
  });

  it("merges hours without losing a sample", () => {
    const a = addSample(addSample("", 100), 200);
    const b = addSample("", 900);
    const merged = mergeHistograms(a, b, null);
    expect(merged.reduce((sum, n) => sum + n, 0)).toBe(3);
    expect(p95Of(merged)).toBe(950); // 900 ms, rounded up to the bucket it falls in
    expect(medianOf(merged)).toBe(250);
  });

  it("ignores a missing sample and an empty histogram", () => {
    expect(addSample(null, null)).toBe("");
    expect(p95("")).toBe(null);
    expect(p95Of(mergeHistograms())).toBe(null);
  });

  it("round-trips through the stored string", () => {
    const hist = addSample(addSample("", 50), 5000);
    expect(formatHistogram(parseHistogram(hist))).toBe(hist);
    expect(bucketOf(0)).toBe(0);
    expect(bucketOf(20000)).toBeGreaterThan(bucketOf(5000));
  });
});
