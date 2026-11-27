import type { ErrorCode } from "../shared/protocol";
import type { ModelOption } from "../shared/models";
import type { Source } from "../shared/prompt";
import type { Settings } from "../shared/settings";

// The seam for other LLMs. A provider turns (system, user) text into streamed text and
// maps its own failures onto ProviderError codes the panel knows how to explain.

export interface SummarizeInput {
  system: string;
  user: string;
  settings: Settings;
  signal: AbortSignal;
  onText: (delta: string) => void;
  /** Let the model search the web (fact-checks). Providers without search ignore it. */
  webSearch?: boolean;
  /** Progress besides text, e.g. "Searching: …". */
  onActivity?: (text: string) => void;
  /** What the provider's API said about the selected model, if known. */
  modelInfo?: ModelOption;
}

export interface SummarizeResult {
  /** Model that actually answered (may differ from the requested one after a fallback). */
  model: string;
  stopReason: string;
  /** Web pages the answer cited, in citation order (may repeat). */
  sources: Source[];
}

export interface Provider {
  id: string;
  label: string;
  /** Null when the settings are usable, otherwise what the user must fix. */
  configProblem(settings: Settings): string | null;
  /** The model name to record on a summary made with these settings. */
  modelName(settings: Settings): string;
  summarize(input: SummarizeInput): Promise<SummarizeResult>;
  /** Cheap credential check for the options page (no tokens spent). */
  test(settings: Settings): Promise<void>;
  /** The models this key can use (no tokens spent). */
  listModels(settings: Settings): Promise<ModelOption[]>;
}

export class ProviderError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}
