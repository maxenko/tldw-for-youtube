import { BUILTIN_MODELS, LINE_NOTES, sortModels, type ModelOption } from "../shared/models";
import type { CacheStats, ListModelsReply, Request } from "../shared/protocol";
import { DEFAULT_CHECK_PROMPT, DEFAULT_PROMPT, loadSettings, saveSettings, type Effort, type Settings } from "../shared/settings";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const apiKey = $<HTMLInputElement>("apiKey");
const toggleKey = $<HTMLButtonElement>("toggleKey");
const testKey = $<HTMLButtonElement>("testKey");
const testResult = $<HTMLParagraphElement>("testResult");
const model = $<HTMLSelectElement>("model");
const customModel = $<HTMLInputElement>("customModel");
const effort = $<HTMLSelectElement>("effort");
const prompt = $<HTMLTextAreaElement>("prompt");
const resetPrompt = $<HTMLButtonElement>("resetPrompt");
const checkPrompt = $<HTMLTextAreaElement>("checkPrompt");
const checkWebSearch = $<HTMLInputElement>("checkWebSearch");
const resetCheckPrompt = $<HTMLButtonElement>("resetCheckPrompt");
const save = $<HTMLButtonElement>("save");
const saved = $<HTMLSpanElement>("saved");
const cacheStats = $<HTMLParagraphElement>("cacheStats");
const clearCache = $<HTMLButtonElement>("clearCache");

const CUSTOM = "__custom__";

const ask = <T>(req: Request) => chrome.runtime.sendMessage(req) as Promise<T>;

const modelHint = $<HTMLParagraphElement>("modelHint");
let models: ModelOption[] = BUILTIN_MODELS;

/** Fills the model list, keeping the choice on screen (or showing `id` if given). */
function fillModels(list: ModelOption[], id = model.value === CUSTOM ? customModel.value : model.value) {
  models = sortModels(list);
  model.replaceChildren();
  for (const m of models) {
    const note = m.line ? LINE_NOTES[m.line] : undefined;
    model.append(new Option(note ? `${m.label} (${note})` : m.label, m.id));
  }
  model.append(new Option("Other model id…", CUSTOM));
  showModel(id);
}

function showModel(id: string) {
  const known = models.some((m) => m.id === id);
  model.value = known ? id : CUSTOM;
  customModel.hidden = known;
  customModel.value = known ? "" : id;
}

/** Asks the background for the model list (from Anthropic's API once a key works). */
async function loadModels(refresh = false) {
  const r = await ask<ListModelsReply>({ type: "list-models", refresh });
  fillModels(r.models);
  modelHint.textContent = r.fromApi
    ? "The models your API key can use, from Anthropic."
    : "Built-in list. Add a working API key to see every model your key can use.";
}

function read(base: Settings): Settings {
  return {
    ...base,
    prompt: prompt.value,
    checkPrompt: checkPrompt.value,
    checkWebSearch: checkWebSearch.checked,
    anthropic: {
      apiKey: apiKey.value.trim(),
      model: model.value === CUSTOM ? customModel.value.trim() : model.value,
      effort: effort.value as Effort,
    },
  };
}

function flash(target: HTMLElement, msg: string, kind: "" | "ok" | "bad" = "") {
  target.textContent = msg;
  target.className = `hint ${kind}`.trim();
}

function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

async function refreshStats() {
  const s = await ask<CacheStats>({ type: "cache-stats" });
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  cacheStats.textContent = `${n(s.summaries, "summary", "summaries")}, ${n(s.checks, "fact-check", "fact-checks")} and ${n(
    s.transcripts,
    "transcript",
    "transcripts",
  )} cached (${formatBytes(s.bytes)} total storage).`;
}

async function init() {
  let current = await loadSettings();
  apiKey.value = current.anthropic.apiKey;
  fillModels(BUILTIN_MODELS, current.anthropic.model);
  void loadModels();
  effort.value = current.anthropic.effort;
  prompt.value = current.prompt;
  checkPrompt.value = current.checkPrompt;
  checkWebSearch.checked = current.checkWebSearch;
  void refreshStats();

  model.addEventListener("change", () => {
    customModel.hidden = model.value !== CUSTOM;
    if (!customModel.hidden) customModel.focus();
  });

  toggleKey.addEventListener("click", () => {
    const show = apiKey.type === "password";
    apiKey.type = show ? "text" : "password";
    toggleKey.textContent = show ? "Hide" : "Show";
  });

  resetPrompt.addEventListener("click", () => {
    prompt.value = DEFAULT_PROMPT;
  });

  resetCheckPrompt.addEventListener("click", () => {
    checkPrompt.value = DEFAULT_CHECK_PROMPT;
  });

  save.addEventListener("click", async () => {
    current = read(current);
    if (!current.anthropic.model) return flash(saved, "Enter a model id.", "bad");
    await saveSettings(current);
    current = await loadSettings();
    prompt.value = current.prompt; // an emptied prompt falls back to the default
    checkPrompt.value = current.checkPrompt;
    flash(saved, "Saved.", "ok");
    setTimeout(() => flash(saved, ""), 2000);
  });

  testKey.addEventListener("click", async () => {
    // Test what is on screen: save first so the background worker sees it.
    current = read(current);
    await saveSettings(current);
    flash(testResult, "Testing…");
    const r = await ask<{ ok: boolean; message?: string }>({ type: "test-provider" });
    flash(testResult, r.ok ? `Key works, and ${current.anthropic.model} is available.` : r.message ?? "Failed.", r.ok ? "ok" : "bad");
    if (r.ok) void loadModels(true); // a working key: fetch the models it can use
  });

  clearCache.addEventListener("click", async () => {
    await ask({ type: "clear-cache" });
    await refreshStats();
  });
}

void init();
