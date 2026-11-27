import type { CachedResult, CacheStats, ResultKind, Transcript } from "../shared/protocol";
import type { Settings } from "../shared/settings";
import { hashString } from "../shared/transcript";

// Three kinds of entry in chrome.storage.local:
//   sum:<videoId>:<promptHash>  -> CachedResult    (a summary; one per video per prompt)
//   chk:<videoId>:<hash>        -> CachedResult    (a fact-check; per video, prompt and
//                                                   whether it could search the web)
//   tx:<videoId>                -> Transcript      (so a new prompt doesn't re-scrape)
// plus "cacheIndex": { key: lastUsedMs } for least-recently-used eviction, so the index is
// the only thing read to decide what to drop (transcripts can be large).
//
// All index read-modify-writes go through one promise chain: the service worker can get
// two requests at once (two tabs), and interleaved get/set would lose entries.

const INDEX = "cacheIndex";
const MAX_SUMMARIES = 2000;
const MAX_CHECKS = 2000;
const MAX_TRANSCRIPTS = 300;

type Index = Record<string, number>;

let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn);
  chain = next.catch(() => undefined);
  return next;
}

async function readIndex(): Promise<Index> {
  const got = await chrome.storage.local.get(INDEX);
  const idx = got[INDEX];
  return idx && typeof idx === "object" ? (idx as Index) : {};
}

/** What a result of this kind depends on, besides the video. */
export interface ResultInputs {
  prompt: string;
  /** Fact-checks only. */
  webSearch?: boolean;
}

export function inputsFor(kind: ResultKind, settings: Settings): ResultInputs {
  return kind === "check" ? { prompt: settings.checkPrompt, webSearch: settings.checkWebSearch } : { prompt: settings.prompt };
}

export function resultKey(kind: ResultKind, videoId: string, inputs: ResultInputs): string {
  // Summary keys are unchanged from before fact-checks existed, so old summaries still hit.
  if (kind === "summary") return `sum:${videoId}:${hashString(inputs.prompt.trim())}`;
  return `chk:${videoId}:${hashString(`${inputs.webSearch ? "web" : "noweb"}\n${inputs.prompt.trim()}`)}`;
}

function transcriptKey(videoId: string): string {
  return `tx:${videoId}`;
}

function evict(idx: Index, prefix: string, max: number): string[] {
  const keys = Object.keys(idx).filter((k) => k.startsWith(prefix));
  if (keys.length <= max) return [];
  keys.sort((a, b) => idx[a] - idx[b]);
  const drop = keys.slice(0, keys.length - max);
  for (const k of drop) delete idx[k];
  return drop;
}

async function put(key: string, value: unknown): Promise<void> {
  await serial(async () => {
    const idx = await readIndex();
    idx[key] = Date.now();
    const drop = [
      ...evict(idx, "sum:", MAX_SUMMARIES),
      ...evict(idx, "chk:", MAX_CHECKS),
      ...evict(idx, "tx:", MAX_TRANSCRIPTS),
    ];
    await chrome.storage.local.set({ [key]: value, [INDEX]: idx });
    if (drop.length) await chrome.storage.local.remove(drop);
  });
}

async function get<T>(key: string): Promise<T | null> {
  const got = await chrome.storage.local.get(key);
  const value = (got[key] as T | undefined) ?? null;
  if (value !== null) {
    // Touch for LRU; not awaited by the caller's critical path beyond this call.
    await serial(async () => {
      const idx = await readIndex();
      idx[key] = Date.now();
      await chrome.storage.local.set({ [INDEX]: idx });
    });
  }
  return value;
}

export const getResult = (kind: ResultKind, videoId: string, inputs: ResultInputs) =>
  get<CachedResult>(resultKey(kind, videoId, inputs));
export const putResult = (r: CachedResult) => {
  const kind = r.kind ?? "summary";
  return put(resultKey(kind, r.videoId, { prompt: r.prompt, webSearch: r.webSearch }), r);
};
export const getTranscript = (videoId: string) => get<Transcript>(transcriptKey(videoId));
export const putTranscript = (t: Transcript) => put(transcriptKey(t.videoId), t);

export async function stats(): Promise<CacheStats> {
  const idx = await readIndex();
  const keys = Object.keys(idx);
  const bytes = await chrome.storage.local.getBytesInUse(null);
  return {
    summaries: keys.filter((k) => k.startsWith("sum:")).length,
    checks: keys.filter((k) => k.startsWith("chk:")).length,
    transcripts: keys.filter((k) => k.startsWith("tx:")).length,
    bytes,
  };
}

export async function clear(): Promise<void> {
  await serial(async () => {
    const all = await chrome.storage.local.get(null);
    const drop = Object.keys(all).filter((k) => k.startsWith("sum:") || k.startsWith("chk:") || k.startsWith("tx:") || k === INDEX);
    await chrome.storage.local.remove(drop);
  });
}
