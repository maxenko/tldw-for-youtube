// The models the user can pick. The list comes from the provider's models API (with the
// user's key) so new models appear without an extension update; BUILTIN_MODELS is the
// fallback before a key is entered or when the API can't be reached.

export interface ModelOption {
  id: string;
  /** Display name, e.g. "Claude Sonnet 5.5". */
  label: string;
  /** Model line ("haiku", "sonnet", "opus", "fable", …), as the API reports it. */
  line: string | null;
  /** Release time in ms, for "newest first"; 0 when unknown. */
  createdAt: number;
  /** Capabilities as the API reports them; null when unknown (assume supported). */
  webSearch: boolean | null;
  effort: boolean | null;
  /** Largest max_tokens the model accepts, when known. */
  maxTokens?: number | null;
}

export const DEFAULT_MODEL = "claude-sonnet-5-5";

export const BUILTIN_MODELS: ModelOption[] = [
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", line: "sonnet", createdAt: 0, webSearch: true, effort: true },
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", line: "opus", createdAt: 0, webSearch: true, effort: true },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", line: "haiku", createdAt: 0, webSearch: true, effort: true },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2", line: "fable", createdAt: 0, webSearch: true, effort: true },
];

/** Cheapest to most capable: the order the panel's model menu lists lines in. */
const LINE_ORDER = ["haiku", "sonnet", "opus", "fable", "mythos"];

/** What each line is good for, shown after its name in settings. */
export const LINE_NOTES: Record<string, string> = {
  haiku: "cheapest, fastest",
  sonnet: "balanced, default",
  opus: "more thorough",
  fable: "most capable, priciest",
};

/** "Claude Sonnet 5.5" -> "Sonnet 5.5", for the panel's narrow menu. */
export function shortLabel(label: string): string {
  return label.replace(/^Claude\s+/i, "");
}

/**
 * The panel's menu: the newest model of each line, cheapest line first, plus the current
 * model if it is something else (an older model or a custom id).
 */
export function panelChoices(models: ModelOption[], current: string): ModelOption[] {
  const newest = new Map<string, ModelOption>();
  for (const m of models) {
    if (!m.line || !LINE_ORDER.includes(m.line)) continue;
    const seen = newest.get(m.line);
    if (!seen || m.createdAt > seen.createdAt) newest.set(m.line, m);
  }
  const out = LINE_ORDER.flatMap((l) => newest.get(l) ?? []);
  if (current && !out.some((m) => m.id === current)) {
    out.push(models.find((m) => m.id === current) ?? { id: current, label: current, line: null, createdAt: 0, webSearch: null, effort: null });
  }
  return out;
}

/** Settings' full list: newest first within each line, lines cheapest first, others last. */
export function sortModels(models: ModelOption[]): ModelOption[] {
  const rank = (m: ModelOption) => {
    const i = m.line ? LINE_ORDER.indexOf(m.line) : -1;
    return i === -1 ? LINE_ORDER.length : i;
  };
  return [...models].sort((a, b) => rank(a) - rank(b) || b.createdAt - a.createdAt || a.label.localeCompare(b.label));
}
