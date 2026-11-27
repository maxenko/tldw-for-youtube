// Messages between the content script (the panel on youtube.com) and the background
// service worker. One-shot requests go through chrome.runtime.sendMessage; a summary
// streams over a long-lived port named PORT_NAME, as does a fact-check.

import type { ModelOption } from "./models";

export interface Segment {
  /** Panel stamp as shown, e.g. "1:02:03" or "4:05". */
  t: string;
  text: string;
}

export interface Transcript {
  videoId: string;
  segments: Segment[];
  fetchedAt: number;
}

export interface VideoMeta {
  videoId: string;
  title: string;
  channel: string;
}

/** What a generation produces: the summary, or a fact-check of the video's claims. */
export type ResultKind = "summary" | "check";

export interface CachedResult {
  /** Absent on summaries cached before fact-checks existed. */
  kind?: ResultKind;
  videoId: string;
  title: string;
  channel: string;
  prompt: string;
  provider: string;
  model: string;
  text: string;
  createdAt: number;
  /** "end_turn" normally; "max_tokens" means the text was cut short. */
  stopReason: string;
  /** Fact-checks only: whether Claude could search the web. */
  webSearch?: boolean;
}

export interface CacheStats {
  summaries: number;
  checks: number;
  transcripts: number;
  bytes: number;
}

/** chrome.runtime.sendMessage requests. */
export type Request =
  | { type: "get-results"; videoId: string }
  | { type: "get-transcript"; videoId: string }
  | { type: "put-transcript"; transcript: Transcript }
  | { type: "cache-stats" }
  | { type: "clear-cache" }
  | { type: "open-options" }
  | { type: "test-provider" }
  /** The models to offer; from the provider's API when possible. */
  /**
   * The models to offer; from the provider's API when possible. With `cachedOnly`, no
   * request is made (the panel: browsing YouTube must send nothing).
   */
  | { type: "list-models"; refresh?: boolean; cachedOnly?: boolean };

export type ListModelsReply = {
  models: ModelOption[];
  /** False when this is the built-in list (no key yet, or the API couldn't be reached). */
  fromApi: boolean;
};

export type GetResultsReply = {
  /** Cached results for this video under the current prompts and settings. */
  summary: CachedResult | null;
  check: CachedResult | null;
  /** True when no API key is configured, so the panel can say so up front. */
  needsSetup: boolean;
  /** A generation for this video is already running (e.g. in another tab), and which. */
  running: ResultKind | null;
};

export const PORT_NAME = "summarize";

/** window.postMessage tags between content.js (isolated world) and bridge.js (page world). */
export const BRIDGE_TO_PAGE = "tldw:content";
export const BRIDGE_FROM_PAGE = "tldw:page";

export type HarvestResult =
  | { ok: true; segments: Segment[] }
  | { ok: false; reason: "no-transcript" | "error"; detail: string };

/** Port: panel -> background. */
export type PortIn =
  | { type: "start"; kind: ResultKind; meta: VideoMeta; force: boolean }
  | { type: "stop" };

/** Port: background -> panel. */
export type PortOut =
  /** Full text so far; sent first when attaching to a running job, then deltas follow. */
  | { type: "snapshot"; text: string }
  | { type: "delta"; text: string }
  /** What the model is doing besides writing, e.g. "Searching: …". */
  | { type: "activity"; text: string }
  | { type: "done"; result: CachedResult; fromCache: boolean }
  | { type: "error"; message: string; code: ErrorCode };

export type ErrorCode =
  | "no-key"
  | "no-transcript"
  | "auth"
  | "rate-limit"
  | "overloaded"
  | "refusal"
  | "network"
  | "aborted"
  | "other";
