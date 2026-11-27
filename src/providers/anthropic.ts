import Anthropic from "@anthropic-ai/sdk";
import type { ModelOption } from "../shared/models";
import type { Source } from "../shared/prompt";
import type { Settings } from "../shared/settings";
import { ProviderError, type Provider, type SummarizeInput, type SummarizeResult } from "./types";

/** Web searches one fact-check may run. Each is billed per search, on top of tokens. */
const MAX_SEARCHES = 8;
/**
 * Times a paused server-tool turn is resumed before the answer is taken as it stands. Kept
 * low: each resumed request may run up to MAX_SEARCHES more searches.
 */
const MAX_CONTINUATIONS = 2;

function client(settings: Settings): Anthropic {
  return new Anthropic({
    apiKey: settings.anthropic.apiKey,
    // This runs in the extension's own service worker with the user's own key, which
    // never reaches youtube.com; the key is stored only in chrome.storage.local.
    dangerouslyAllowBrowser: true,
    maxRetries: 2,
  });
}

function mapError(e: unknown): ProviderError {
  if (e instanceof ProviderError) return e;
  if (e instanceof Anthropic.APIUserAbortError) return new ProviderError("aborted", "Stopped.");
  if (e instanceof Anthropic.AuthenticationError)
    return new ProviderError("auth", "Anthropic rejected the API key. Check it in the extension settings.");
  if (e instanceof Anthropic.PermissionDeniedError)
    return new ProviderError("auth", "This API key isn't allowed to use the selected model.");
  if (e instanceof Anthropic.NotFoundError)
    return new ProviderError("other", "Model not found. Check the model name in the extension settings.");
  if (e instanceof Anthropic.RateLimitError)
    return new ProviderError("rate-limit", "Rate limited by Anthropic. Wait a minute and try again.");
  if (e instanceof Anthropic.InternalServerError)
    return new ProviderError("overloaded", "Anthropic is overloaded or had an error. Try again shortly.");
  if (e instanceof Anthropic.BadRequestError) return new ProviderError("other", `Request rejected: ${e.message}`);
  if (e instanceof Anthropic.APIConnectionError)
    return new ProviderError("network", "Couldn't reach api.anthropic.com. Check your connection.");
  if (e instanceof Anthropic.APIError) return new ProviderError("other", e.message);
  return new ProviderError("other", e instanceof Error ? e.message : String(e));
}

export const anthropicProvider: Provider = {
  id: "anthropic",
  label: "Anthropic (Claude)",

  configProblem(settings) {
    return settings.anthropic.apiKey ? null : "Add your Anthropic API key in the extension settings.";
  },

  modelName(settings) {
    return settings.anthropic.model;
  },

  async summarize({ system, user, settings, signal, onText, webSearch, onActivity, modelInfo }: SummarizeInput): Promise<SummarizeResult> {
    try {
      const api = client(settings);
      const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: user }];
      const sources: Source[] = [];
      // Haiku takes the basic web search tool; the newer one (with dynamic filtering) is
      // for the larger models. Haiku also has no server-side refusal fallback.
      const isHaiku = modelInfo?.line === "haiku";
      const searchTool = isHaiku
        ? { type: "web_search_20250305" as const, name: "web_search" as const, max_uses: MAX_SEARCHES }
        : { type: "web_search_20260209" as const, name: "web_search" as const, max_uses: MAX_SEARCHES };
      // Web search runs a server-side loop that can stop with pause_turn; sending the
      // turn back resumes it. Capped, so a runaway loop can't keep spending.
      for (let turn = 0; ; turn++) {
        const stream = api.beta.messages.stream(
          {
            model: settings.anthropic.model,
            max_tokens: modelInfo?.maxTokens ? Math.min(64000, modelInfo.maxTokens) : 64000,
            system,
            messages,
            // Effort only where the model takes it; an older model would reject it.
            ...(modelInfo?.effort === false ? {} : { output_config: { effort: settings.anthropic.effort } }),
            ...(webSearch ? { tools: [searchTool] } : {}),
            // If the model declines on policy grounds, the API retries on its default
            // fallback model inside the same call.
            ...(isHaiku ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
          },
          { signal },
        );
        stream.on("text", (delta) => onText(delta));
        stream.on("contentBlock", (block) => {
          if (block.type === "server_tool_use" && block.name === "web_search") {
            const query = (block.input as { query?: unknown } | null)?.query;
            onActivity?.(typeof query === "string" ? `Searching: ${query}` : "Searching the web…");
          }
        });
        const final = await stream.finalMessage();
        if (final.stop_reason === "refusal") {
          throw new ProviderError("refusal", "The model declined to work on this video.");
        }
        for (const block of final.content) {
          if (block.type !== "text") continue;
          for (const c of block.citations ?? []) {
            if (c.type === "web_search_result_location") sources.push({ url: c.url, title: c.title });
          }
        }
        if (final.stop_reason === "pause_turn" && turn < MAX_CONTINUATIONS) {
          messages.push({ role: "assistant", content: final.content });
          continue;
        }
        return { model: final.model, stopReason: final.stop_reason ?? "end_turn", sources };
      }
    } catch (e) {
      throw mapError(e);
    }
  },

  async test(settings) {
    if (!settings.anthropic.apiKey) throw new ProviderError("no-key", "No API key entered.");
    try {
      await client(settings).models.retrieve(settings.anthropic.model);
    } catch (e) {
      throw mapError(e);
    }
  },

  async listModels(settings) {
    if (!settings.anthropic.apiKey) throw new ProviderError("no-key", "No API key entered.");
    try {
      const out: ModelOption[] = [];
      for await (const m of client(settings).models.list({ lifecycle: ["active"] })) {
        const created = Date.parse(m.created_at);
        out.push({
          id: m.id,
          label: m.display_name || m.id,
          line: m.line,
          createdAt: Number.isFinite(created) ? created : 0,
          webSearch: m.capabilities?.server_tools?.web_search?.supported ?? null,
          effort: m.capabilities?.effort?.supported ?? null,
          maxTokens: m.max_tokens,
        });
      }
      return out;
    } catch (e) {
      throw mapError(e);
    }
  },
};
