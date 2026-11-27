import type { CachedSummary, CacheStats, Transcript } from "../shared/protocol";
import { hashString } from "../shared/transcript";

// Two kinds of entry in chrome.storage.local:
//   sum:<videoId>:<promptHash>  -> CachedSummary   (one per video per prompt)
//   tx:<videoId>                -> Transcript      (so a new prompt doesn't re-scrape)
// plus "cacheIndex": { key: lastUsedMs } for least-recently-used eviction, so the index is
// the only thing read to decide what to drop (transcripts can be large).
//
// All index read-modify-writes go through one promise chain: the service worker can get
// two requests at once (two tabs), and interleaved get/set would lose entries.

const INDEX = "cacheIndex";
const MAX_SUMMARIES = 2000;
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

export function summaryKey(videoId: string, prompt: string): string {
  return `sum:${videoId}:${hashString(prompt.trim())}`;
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
    const drop = [...evict(idx, "sum:", MAX_SUMMARIES), ...evict(idx, "tx:", MAX_TRANSCRIPTS)];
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

export const getSummary = (videoId: string, prompt: string) => get<CachedSummary>(summaryKey(videoId, prompt));
export const putSummary = (s: CachedSummary) => put(summaryKey(s.videoId, s.prompt), s);
export const getTranscript = (videoId: string) => get<Transcript>(transcriptKey(videoId));
export const putTranscript = (t: Transcript) => put(transcriptKey(t.videoId), t);

export async function stats(): Promise<CacheStats> {
  const idx = await readIndex();
  const keys = Object.keys(idx);
  const bytes = await chrome.storage.local.getBytesInUse(null);
  return {
    summaries: keys.filter((k) => k.startsWith("sum:")).length,
    transcripts: keys.filter((k) => k.startsWith("tx:")).length,
    bytes,
  };
}

export async function clear(): Promise<void> {
  await serial(async () => {
    const all = await chrome.storage.local.get(null);
    const drop = Object.keys(all).filter((k) => k.startsWith("sum:") || k.startsWith("tx:") || k === INDEX);
    await chrome.storage.local.remove(drop);
  });
}
