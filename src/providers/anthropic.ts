import Anthropic from "@anthropic-ai/sdk";
import type { Settings } from "../shared/settings";
import { ProviderError, type Provider, type SummarizeInput, type SummarizeResult } from "./types";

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

  async summarize({ system, user, settings, signal, onText }: SummarizeInput): Promise<SummarizeResult> {
    try {
      const stream = client(settings).beta.messages.stream(
        {
          model: settings.anthropic.model,
          max_tokens: 64000,
          system,
          messages: [{ role: "user", content: user }],
          output_config: { effort: settings.anthropic.effort },
          // If the model declines on policy grounds, the API retries on its default
          // fallback model inside the same call. Models without fallbacks ignore it.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
        },
        { signal },
      );
      stream.on("text", (delta) => onText(delta));
      const final = await stream.finalMessage();
      if (final.stop_reason === "refusal") {
        throw new ProviderError("refusal", "The model declined to summarize this video.");
      }
      return { model: final.model, stopReason: final.stop_reason ?? "end_turn" };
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
};
