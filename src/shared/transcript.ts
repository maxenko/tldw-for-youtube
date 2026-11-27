import type { Segment } from "./protocol";

/** Parses a panel stamp ("4:05", "1:02:03") into seconds, or null. */
export function stampToSeconds(stamp: string): number | null {
  const parts = stamp.trim().split(":");
  if (parts.length < 2 || parts.length > 3) return null;
  let total = 0;
  for (const p of parts) {
    if (!/^\d{1,2}$/.test(p)) return null;
    total = total * 60 + Number(p);
  }
  return total;
}

export function secondsToStamp(s: number): string {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return (h > 0 ? `${h}:` : "") + `${mm}:${String(sec).padStart(2, "0")}`;
}

/**
 * Joins panel segments into ~30-second blocks, each led by its start stamp, the same shape
 * TranscriptMiner writes. Far fewer stamps than one per caption line (cheaper, easier for
 * the model to cite), while still precise enough to jump to the moment a point is made.
 */
export function toTimestampedText(segments: Segment[], blockSeconds = 30): string {
  const lines: string[] = [];
  let blockStart: number | null = null;
  let words: string[] = [];
  const flush = () => {
    if (words.length) lines.push(`[${secondsToStamp(blockStart ?? 0)}] ${words.join(" ")}`);
    words = [];
  };
  for (const seg of segments) {
    const text = seg.text.replace(/\s+/g, " ").trim();
    if (!text) continue;
    const at = stampToSeconds(seg.t);
    if (blockStart === null || (at !== null && at - blockStart >= blockSeconds)) {
      flush();
      blockStart = at ?? blockStart ?? 0;
    }
    words.push(text);
  }
  flush();
  return lines.join("\n");
}

/** Short stable hash (FNV-1a, 32-bit) used to key the cache by prompt text. */
export function hashString(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}
