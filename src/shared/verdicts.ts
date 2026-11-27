// Accuracy stats for a fact-check, counted from its Markdown: every claim is a list item
// that starts with its verdict in bold (the fact-check system prompt requires it). Counting
// the text rather than asking for a separate data block means the stats update while the
// report streams in, and work for fact-checks cached before this existed.

export const VERDICTS = ["accurate", "misleading", "false", "unsupported", "unverifiable"] as const;
export type Verdict = (typeof VERDICTS)[number];

export const VERDICT_LABELS: Record<Verdict, string> = {
  accurate: "Accurate",
  misleading: "Misleading",
  false: "False",
  unsupported: "Unsupported",
  unverifiable: "Can't verify",
};

export interface VerdictStats {
  counts: Record<Verdict, number>;
  /** Every claim with a verdict. */
  total: number;
  /** Claims that could be judged: all but "Can't verify". */
  judged: number;
  /** Share of judged claims rated Accurate, 0-100, or null when none could be judged. */
  accuracy: number | null;
}

// A list item ("- ", "* ", "1. ") whose first thing is a bold verdict, with or without a
// colon inside or after the bold.
const ITEM = /^\s*(?:[-*+]|\d+[.)])\s+\*\*\s*([^*]+?)\s*:?\s*\*\*/;

function verdictOf(label: string): Verdict | null {
  const l = label.toLowerCase().replace(/[’`]/g, "'").replace(/:$/, "").trim();
  if (l === "accurate" || l === "true" || l === "correct") return "accurate";
  if (l === "misleading" || l === "partly true" || l === "mostly true") return "misleading";
  if (l === "false" || l === "inaccurate" || l === "wrong") return "false";
  if (l === "unsupported" || l === "unproven") return "unsupported";
  if (l === "can't verify" || l === "cannot verify" || l === "unverifiable" || l === "can't be verified") return "unverifiable";
  return null;
}

export function verdictStats(markdown: string): VerdictStats {
  const counts = Object.fromEntries(VERDICTS.map((v) => [v, 0])) as Record<Verdict, number>;
  for (const line of markdown.split("\n")) {
    const m = ITEM.exec(line);
    const v = m && verdictOf(m[1]);
    if (v) counts[v]++;
  }
  const total = VERDICTS.reduce((n, v) => n + counts[v], 0);
  const judged = total - counts.unverifiable;
  return { counts, total, judged, accuracy: judged ? Math.round((counts.accurate / judged) * 100) : null };
}

/** Whole percentages of `total` that add up to exactly 100 (largest remainder). */
export function percentages(counts: Record<Verdict, number>, total: number): Record<Verdict, number> {
  const out = Object.fromEntries(VERDICTS.map((v) => [v, 0])) as Record<Verdict, number>;
  if (!total) return out;
  const raw = VERDICTS.map((v) => ({ v, exact: (counts[v] / total) * 100 }));
  for (const r of raw) out[r.v] = Math.floor(r.exact);
  let left = 100 - VERDICTS.reduce((n, v) => n + out[v], 0);
  for (const r of [...raw].sort((a, b) => (b.exact % 1) - (a.exact % 1))) {
    if (left <= 0) break;
    if (r.exact > out[r.v]) {
      out[r.v]++;
      left--;
    }
  }
  return out;
}

/** Colour band for the headline: green only for a fully accurate video. */
export function accuracyBand(accuracy: number | null): "good" | "mixed" | "poor" | "none" {
  if (accuracy === null) return "none";
  if (accuracy === 100) return "good";
  return accuracy >= 70 ? "mixed" : "poor";
}
