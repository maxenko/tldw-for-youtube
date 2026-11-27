import type { CacheStats, Request } from "../shared/protocol";
import { ANTHROPIC_MODELS, DEFAULT_CHECK_PROMPT, DEFAULT_PROMPT, loadSettings, saveSettings, type Effort, type Settings } from "../shared/settings";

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

for (const m of ANTHROPIC_MODELS) model.append(new Option(m.label, m.id));
model.append(new Option("Other model id…", CUSTOM));

function showModel(id: string) {
  const known = ANTHROPIC_MODELS.some((m) => m.id === id);
  model.value = known ? id : CUSTOM;
  customModel.hidden = known;
  customModel.value = known ? "" : id;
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
  showModel(current.anthropic.model);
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
  });

  clearCache.addEventListener("click", async () => {
    await ask({ type: "clear-cache" });
    await refreshStats();
  });
}

void init();
