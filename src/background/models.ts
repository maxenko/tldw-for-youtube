import { providerFor } from "../providers";
import { BUILTIN_MODELS, type ModelOption } from "../shared/models";
import type { ListModelsReply } from "../shared/protocol";
import type { Settings } from "../shared/settings";
import { hashString } from "../shared/transcript";

// The model list from the provider's API, kept a day in chrome.storage.local so opening
// settings or the panel doesn't call the API each time. Stored with a fingerprint of the
// key, so a different key (another account, other models) fetches afresh.

const KEY = "modelList";
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

interface Stored {
  fetchedAt: number;
  keyHash: string;
  models: ModelOption[];
}

async function readStored(settings: Settings): Promise<Stored | null> {
  const got = (await chrome.storage.local.get(KEY))[KEY] as Stored | undefined;
  return got && got.keyHash === hashString(settings.anthropic.apiKey) ? got : null;
}

export async function listModels(settings: Settings, { refresh = false, cachedOnly = false } = {}): Promise<ListModelsReply> {
  const provider = providerFor(settings);
  if (provider.configProblem(settings)) return { models: BUILTIN_MODELS, fromApi: false };
  const stored = await readStored(settings);
  if (cachedOnly) return stored ? { models: stored.models, fromApi: true } : { models: BUILTIN_MODELS, fromApi: false };
  if (stored && !refresh && Date.now() - stored.fetchedAt < MAX_AGE_MS) return { models: stored.models, fromApi: true };
  try {
    const models = await provider.listModels(settings);
    if (!models.length) throw new Error("empty model list");
    await chrome.storage.local.set({ [KEY]: { fetchedAt: Date.now(), keyHash: hashString(settings.anthropic.apiKey), models } satisfies Stored });
    return { models, fromApi: true };
  } catch {
    // Offline or a bad key: a stale list beats none, and the built-in one beats nothing.
    return stored ? { models: stored.models, fromApi: true } : { models: BUILTIN_MODELS, fromApi: false };
  }
}

/** What is known about the selected model, without calling the API. */
export async function selectedModelInfo(settings: Settings): Promise<ModelOption | undefined> {
  const id = settings.anthropic.model;
  const stored = await readStored(settings);
  return stored?.models.find((m) => m.id === id) ?? BUILTIN_MODELS.find((m) => m.id === id);
}

/**
 * Settings as a job will actually use them: a fact-check can search the web only if the
 * selected model supports it. Cache keys come from these, so the result is found again.
 */
export async function effectiveSettings(settings: Settings): Promise<{ settings: Settings; info: ModelOption | undefined }> {
  const info = await selectedModelInfo(settings);
  if (settings.checkWebSearch && info?.webSearch === false) return { settings: { ...settings, checkWebSearch: false }, info };
  return { settings, info };
}
