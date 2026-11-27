// Messages between the content script (the panel on youtube.com) and the background
// service worker. One-shot requests go through chrome.runtime.sendMessage; a summary
// streams over a long-lived port named PORT_NAME.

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

export interface CachedSummary {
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
}

export interface CacheStats {
  summaries: number;
  transcripts: number;
  bytes: number;
}

/** chrome.runtime.sendMessage requests. */
export type Request =
  | { type: "get-summary"; videoId: string }
  | { type: "get-transcript"; videoId: string }
  | { type: "put-transcript"; transcript: Transcript }
  | { type: "cache-stats" }
  | { type: "clear-cache" }
  | { type: "open-options" }
  | { type: "test-provider" };

export type GetSummaryReply = {
  summary: CachedSummary | null;
  /** True when no API key is configured, so the panel can say so up front. */
  needsSetup: boolean;
  /** A generation for this video+prompt is already running (e.g. in another tab). */
  running: boolean;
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
  | { type: "start"; meta: VideoMeta; force: boolean }
  | { type: "stop" };

/** Port: background -> panel. */
export type PortOut =
  /** Full text so far; sent first when attaching to a running job, then deltas follow. */
  | { type: "snapshot"; text: string }
  | { type: "delta"; text: string }
  | { type: "done"; summary: CachedSummary; fromCache: boolean }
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
