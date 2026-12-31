import { USER_AGENT, describeError } from "./checks";

/**
 * A second and third opinion.
 *
 * Every check in raqib runs from Cloudflare's network, which is one vantage
 * point wearing a thousand addresses: a routing problem between Cloudflare and
 * one origin, or an origin that only blocks one network, reads as the whole
 * world being down. check-host.net runs the same request from volunteers in
 * other countries for free, so when the local check says a site is down, the
 * site gets asked again from three places before anything rings. A majority of
 * the answers decides, and the dashboard says where the answers came from.
 *
 * Only failures are confirmed this way: a healthy site never pays for it, and
 * the free service is never asked more than a handful of times an hour.
 */

const BASE = "https://check-host.net";
const ASK_NODES = 3;
const POLLS = 4;
const POLL_WAIT_MS = 1200;

export type VantageNode = {
  node: string;
  country: string;
  city: string;
  ok: boolean;
  status: number | null;
  ms: number | null;
};

export type VantageResult = {
  asked: number;
  answered: number;
  up: number;
  down: number;
  nodes: VantageNode[];
  link: string | null;
  note: string | null;
};

type NodeMap = Record<string, [string, string, string, string, string]>;

function summarize(
  nodes: NodeMap,
  answers: Record<string, [number, number, string, number | string, string] | null>,
  link: string | null,
): VantageResult {
  const list: VantageNode[] = [];
  for (const [name, meta] of Object.entries(nodes ?? {})) {
    const answer = answers?.[name] ?? null;
    if (!answer) continue;
    const ok = Number(answer[0]) === 1;
    const status = answer[3] === undefined || answer[3] === null ? null : Number(answer[3]);
    list.push({
      node: name.split(".")[0],
      country: meta?.[1] ?? "",
      city: meta?.[2] ?? "",
      ok,
      status: Number.isFinite(status as number) ? (status as number) : null,
      ms: Number.isFinite(Number(answer[1])) ? Math.round(Number(answer[1]) * 1000) : null,
    });
  }
  const up = list.filter((node) => node.ok).length;
  return {
    asked: Object.keys(nodes ?? {}).length,
    answered: list.length,
    up,
    down: list.length - up,
    nodes: list,
    link,
    note: list.length ? null : "no other location answered",
  };
}

export async function confirmFromVantages(url: string): Promise<VantageResult | null> {
  let requestId = "";
  let nodes: NodeMap = {};
  let link: string | null = null;
  try {
    const started = await fetch(
      `${BASE}/check-http?host=${encodeURIComponent(url)}&max_nodes=${ASK_NODES}`,
      {
        method: "GET",
        headers: { accept: "application/json", "user-agent": USER_AGENT },
        signal: AbortSignal.timeout(9000),
      },
    );
    if (!started.ok) {
      await started.body?.cancel();
      return null;
    }
    const body = (await started.json()) as {
      ok?: number;
      request_id?: string;
      permanent_link?: string;
      nodes?: NodeMap;
      error?: string;
    };
    if (!body.ok || !body.request_id) return null;
    requestId = body.request_id;
    nodes = body.nodes ?? {};
    link = body.permanent_link ?? null;
  } catch {
    // The service is a nice-to-have, never a dependency: without it the local
    // answer stands on its own exactly as it did before.
    return null;
  }

  let answers: Record<string, [number, number, string, number | string, string] | null> = {};
  for (let attempt = 0; attempt < POLLS; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, POLL_WAIT_MS));
    try {
      const response = await fetch(`${BASE}/check-result/${encodeURIComponent(requestId)}`, {
        headers: { accept: "application/json", "user-agent": USER_AGENT },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        continue;
      }
      answers = (await response.json()) as typeof answers;
    } catch {
      continue;
    }
    const pending = Object.keys(nodes).some((name) => answers?.[name] === null || answers?.[name] === undefined);
    if (!pending) break;
  }

  const result = summarize(nodes, answers, link);
  return result.answered ? result : { ...result, note: result.note ?? describeError("no answer") };
}

/** A majority of the answers that came back, with ties going to the local check. */
export function majorityUp(result: VantageResult | null): boolean | null {
  if (!result || result.answered < 2) return null;
  if (result.up === result.down) return null;
  return result.up > result.down;
}

export function vantageLine(result: VantageResult | null): string | null {
  if (!result || !result.answered) return null;
  const places = result.nodes
    .filter((node) => node.ok)
    .map((node) => node.city || node.country)
    .filter(Boolean)
    .slice(0, 3);
  if (!result.up) return `down from all ${result.answered} other locations`;
  if (result.down === 0) return `up from ${result.up} of ${result.answered} other locations`;
  return `up from ${result.up} of ${result.answered} other locations (${places.join(", ")})`;
}
