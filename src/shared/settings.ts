// User settings, persisted in chrome.storage.local (never synced: the API key stays on
// this machine). Provider-specific settings live under their own key so adding OpenAI,
// a local Ollama server, etc. later is a new entry, not a schema change.

export type ProviderId = "anthropic";

export type Effort = "low" | "medium" | "high";

export interface AnthropicSettings {
  apiKey: string;
  model: string;
  effort: Effort;
}

export interface Settings {
  provider: ProviderId;
  /** Instructions for summaries. */
  prompt: string;
  /** Instructions for fact-checks (the Verify claims button). */
  checkPrompt: string;
  /** Let fact-checks search the web. Costs more per check, but can cite sources. */
  checkWebSearch: boolean;
  anthropic: AnthropicSettings;
}

export const DEFAULT_PROMPT = `Write Cliffs Notes for this video: everything I would have learned by watching it attentively, in a summary I can read in a minute or two.

First, work out what kind of video this is and why someone would watch it. Then keep what serves that purpose and drop the rest. For example:
- Stocks, investing, markets: every ticker or asset mentioned, the thesis and reasoning for each, price targets and predictions with their timeframes, the strategies described, and the risks or conditions the speaker names.
- Tutorials and how-tos: the steps, the tools and settings, and the mistakes to avoid.
- News and analysis: what happened, why it matters, and what is expected next.
- Personal stories, vlogs and interviews: what happened to the person and the lessons they draw from it.
For any other kind of video, apply the same test: what would the viewer want to walk away knowing?

Cut all filler: intros, greetings, sponsor reads, requests to like and subscribe, recaps, repetition, tangents, and personal anecdotes, unless the story is the point of the video.

Format:
- Start with one sentence saying what the video is and its main conclusion.
- Then give the takeaways as short bullet points, most important first, each with the [m:ss] timestamp where it comes up.
- Keep concrete specifics: names, numbers, tickers, dates, prices. If the speaker gives a reason, include it in a few words.
- If the video makes a claim without backing it up, or is mainly selling something, say so in one line.
- Be as short as the content allows. A thin video gets a short summary.`;

export const DEFAULT_CHECK_PROMPT = `Fact-check this video: tell me which of its claims hold up, so I know what to trust before I act on it or repeat it.

Pick the claims that matter: facts, numbers, predictions and advice a viewer might act on or pass along. Skip small talk, obvious facts and plain opinions, unless an opinion is presented as established fact.

For each claim, give a verdict:
- **Accurate**: supported by reliable evidence.
- **Misleading**: true in part, but missing context, cherry-picked or overstated.
- **False**: contradicted by reliable evidence.
- **Unsupported**: stated without evidence, and I can't find any either way.
- **Can't verify**: too recent, too specific or too private to check.

Format:
- Start with one or two sentences on how reliable the video is overall.
- Then list the claims, most consequential first, as bullet points: the verdict in bold, the claim in a few words, its [m:ss] timestamp, then the reason in one or two sentences, with the correct figure or fact where the video got it wrong.
- After the claims, name any conflicts of interest (selling something, sponsored, talking up their own holdings) and any reasoning that doesn't follow from the evidence.
- If the video holds up, say so briefly rather than inventing problems.`;

export const ANTHROPIC_MODELS: { id: string; label: string }[] = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5 (default)" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 (cheapest)" },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2 (most capable, priciest)" },
];

export const DEFAULT_SETTINGS: Settings = {
  provider: "anthropic",
  prompt: DEFAULT_PROMPT,
  checkPrompt: DEFAULT_CHECK_PROMPT,
  checkWebSearch: true,
  anthropic: {
    apiKey: "",
    model: "claude-opus-5-5",
    effort: "medium",
  },
};

const KEY = "settings";

/** Fills anything missing from an older or partial stored copy with defaults. */
export function normalizeSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Settings>;
  const a = (r.anthropic && typeof r.anthropic === "object" ? r.anthropic : {}) as Partial<AnthropicSettings>;
  const effort: Effort = a.effort === "low" || a.effort === "high" ? a.effort : "medium";
  return {
    provider: "anthropic",
    prompt: typeof r.prompt === "string" && r.prompt.trim() ? r.prompt : DEFAULT_PROMPT,
    checkPrompt: typeof r.checkPrompt === "string" && r.checkPrompt.trim() ? r.checkPrompt : DEFAULT_CHECK_PROMPT,
    checkWebSearch: typeof r.checkWebSearch === "boolean" ? r.checkWebSearch : true,
    anthropic: {
      apiKey: typeof a.apiKey === "string" ? a.apiKey.trim() : "",
      model: typeof a.model === "string" && a.model.trim() ? a.model.trim() : DEFAULT_SETTINGS.anthropic.model,
      effort,
    },
  };
}

export async function loadSettings(): Promise<Settings> {
  const got = await chrome.storage.local.get(KEY);
  return normalizeSettings(got[KEY]);
}

export async function saveSettings(s: Settings): Promise<void> {
  await chrome.storage.local.set({ [KEY]: normalizeSettings(s) });
}

export const SETTINGS_KEY = KEY;
