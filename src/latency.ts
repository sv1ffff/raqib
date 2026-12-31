/**
 * Latency histograms.
 *
 * The thirty day chart used to plot the average per bucket, and an average is
 * the one number that hides the thing people feel: a site that answers in 80 ms
 * nine times out of ten and takes four seconds the tenth averages to 470 ms and
 * looks healthy. A percentile needs the shape of the distribution rather than
 * its sum, so every hourly rollup keeps a small histogram next to the sum, and
 * the chart reads p95 out of it. Buckets are fifty milliseconds wide where
 * response times actually live and widen as they get slower, so the stored
 * string stays a couple of hundred bytes an hour.
 */

const WIDTHS: { from: number; to: number; step: number }[] = [
  { from: 0, to: 1000, step: 50 },
  { from: 1000, to: 5000, step: 250 },
  { from: 5000, to: 20000, step: 1000 },
];
const OVERFLOW = WIDTHS.reduce((sum, band) => sum + (band.to - band.from) / band.step, 0);
const BUCKETS = OVERFLOW + 1;

export function bucketOf(ms: number): number {
  const value = Math.max(0, Math.round(ms));
  let index = 0;
  for (const band of WIDTHS) {
    if (value < band.to) return index + Math.floor((value - band.from) / band.step);
    index += (band.to - band.from) / band.step;
  }
  return OVERFLOW;
}

/** The slowest value the bucket can hold, so a reported p95 is never optimistic. */
export function bucketCeiling(index: number): number {
  let offset = 0;
  for (const band of WIDTHS) {
    const count = (band.to - band.from) / band.step;
    if (index < offset + count) return band.from + (index - offset + 1) * band.step;
    offset += count;
  }
  return 20000;
}

export function parseHistogram(raw: string | null | undefined): number[] {
  const counts = new Array<number>(BUCKETS).fill(0);
  if (!raw) return counts;
  const parts = raw.split(",");
  for (let i = 0; i < Math.min(parts.length, BUCKETS); i += 1) {
    const value = Number(parts[i]);
    if (Number.isFinite(value) && value > 0) counts[i] = value;
  }
  return counts;
}

export function formatHistogram(counts: number[]): string {
  let last = counts.length - 1;
  while (last > 0 && !counts[last]) last -= 1;
  return counts.slice(0, last + 1).map((value) => (value > 0 ? String(value) : "")).join(",");
}

export function addSample(raw: string | null | undefined, ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return raw ?? "";
  const counts = parseHistogram(raw);
  counts[bucketOf(ms)] += 1;
  return formatHistogram(counts);
}

export function mergeHistograms(...rows: (string | null | undefined)[]): number[] {
  const total = new Array<number>(BUCKETS).fill(0);
  for (const row of rows) {
    const counts = parseHistogram(row);
    for (let i = 0; i < BUCKETS; i += 1) total[i] += counts[i];
  }
  return total;
}

/** The p-th percentile in milliseconds, rounded up to the bucket it falls in. */
export function percentile(counts: number[], p: number): number | null {
  let total = 0;
  for (const count of counts) total += count;
  if (!total) return null;
  const target = Math.max(1, Math.ceil((p / 100) * total));
  let seen = 0;
  for (let i = 0; i < counts.length; i += 1) {
    seen += counts[i];
    if (seen >= target) return bucketCeiling(i);
  }
  return bucketCeiling(counts.length - 1);
}

export function p95(raw: string | null | undefined): number | null {
  return percentile(parseHistogram(raw), 95);
}

export function p95Of(counts: number[]): number | null {
  return percentile(counts, 95);
}

/** Median, for the "typical" number that the average keeps lying about. */
export function medianOf(counts: number[]): number | null {
  return percentile(counts, 50);
}
