import { providerFor } from "../providers";
import { ProviderError } from "../providers/types";
import { buildUserMessage, checkSystemPrompt, sourcesMarkdown, SYSTEM_PROMPT } from "../shared/prompt";
import {
  PORT_NAME,
  type CachedResult,
  type GetResultsReply,
  type PortIn,
  type PortOut,
  type Request,
  type ResultKind,
  type VideoMeta,
} from "../shared/protocol";
import type { ModelOption } from "../shared/models";
import { loadSettings, type Settings } from "../shared/settings";
import { toTimestampedText } from "../shared/transcript";
import * as cache from "./cache";
import { effectiveSettings, listModels } from "./models";

// ---------------------------------------------------------------------------------------
// Jobs: one running generation per cache key, i.e. per (video, kind, prompt, and for a
// fact-check, web search on or off). A second panel asking for the same
// thing (another tab, or the same tab after navigating back) attaches to the running job
// instead of paying for a second one. A job keeps running when its panel goes away, so
// the result still lands in the cache; only an explicit Stop aborts it.

interface Job {
  kind: ResultKind;
  text: string;
  /** Latest progress note (e.g. a web search), replayed to panels that attach mid-job. */
  activity: string;
  listeners: Set<chrome.runtime.Port>;
  abort: AbortController;
}

const jobs = new Map<string, Job>();

function send(port: chrome.runtime.Port, msg: PortOut) {
  try {
    port.postMessage(msg);
  } catch {
    // Panel already gone; the job carries on regardless.
  }
}

function broadcast(job: Job, msg: PortOut) {
  for (const p of job.listeners) send(p, msg);
}

// MV3 stops an idle service worker after ~30 s. A streaming fetch on its own is not
// guaranteed to count as activity, so ping an extension API while any job runs.
let keepAlive: ReturnType<typeof setInterval> | undefined;
function updateKeepAlive() {
  if (jobs.size > 0 && !keepAlive) {
    keepAlive = setInterval(() => void chrome.runtime.getPlatformInfo(), 20_000);
  } else if (jobs.size === 0 && keepAlive) {
    clearInterval(keepAlive);
    keepAlive = undefined;
  }
}

async function runJob(key: string, job: Job, meta: VideoMeta, settings: Settings, modelInfo: ModelOption | undefined) {
  try {
    const provider = providerFor(settings);
    const transcript = await cache.getTranscript(meta.videoId);
    if (!transcript || transcript.segments.length === 0) {
      throw new ProviderError("no-transcript", "No transcript is cached for this video. Try again.");
    }
    const inputs = cache.inputsFor(job.kind, settings);
    const webSearch = job.kind === "check" && settings.checkWebSearch;
    const result = await provider.summarize({
      system: job.kind === "check" ? checkSystemPrompt(webSearch) : SYSTEM_PROMPT,
      user: buildUserMessage(meta, toTimestampedText(transcript.segments), inputs.prompt),
      settings,
      signal: job.abort.signal,
      webSearch,
      modelInfo,
      onText: (delta) => {
        job.text += delta;
        broadcast(job, { type: "delta", text: delta });
      },
      onActivity: (text) => {
        job.activity = text;
        broadcast(job, { type: "activity", text });
      },
    });
    const sources = sourcesMarkdown(result.sources);
    if (sources) {
      job.text = job.text.trimEnd() + sources;
      broadcast(job, { type: "snapshot", text: job.text });
    }
    const done: CachedResult = {
      kind: job.kind,
      videoId: meta.videoId,
      title: meta.title,
      channel: meta.channel,
      prompt: inputs.prompt,
      ...(job.kind === "check" ? { webSearch } : {}),
      provider: provider.id,
      model: result.model,
      text: job.text,
      createdAt: Date.now(),
      stopReason: result.stopReason,
    };
    await cache.putResult(done);
    broadcast(job, { type: "done", result: done, fromCache: false });
  } catch (e) {
    const err = e instanceof ProviderError ? e : new ProviderError("other", String(e));
    broadcast(job, { type: "error", code: err.code, message: err.message });
  } finally {
    jobs.delete(key);
    updateKeepAlive();
  }
}

async function start(port: chrome.runtime.Port, kind: ResultKind, meta: VideoMeta, force: boolean) {
  const { settings, info } = await effectiveSettings(await loadSettings());
  const provider = providerFor(settings);
  const problem = provider.configProblem(settings);
  if (problem) return send(port, { type: "error", code: "no-key", message: problem });

  const inputs = cache.inputsFor(kind, settings);
  const key = cache.resultKey(kind, meta.videoId, inputs);
  const running = jobs.get(key);
  if (running) {
    running.listeners.add(port);
    send(port, { type: "snapshot", text: running.text });
    if (running.activity) send(port, { type: "activity", text: running.activity });
    return;
  }

  if (!force) {
    const hit = await cache.getResult(kind, meta.videoId, inputs);
    if (hit) return send(port, { type: "done", result: hit, fromCache: true });
  }

  const job: Job = { kind, text: "", activity: "", listeners: new Set([port]), abort: new AbortController() };
  jobs.set(key, job);
  updateKeepAlive();
  send(port, { type: "snapshot", text: "" });
  void runJob(key, job, meta, settings, info);
  // The user is contacting the provider anyway: refresh a stale model list on the side.
  void listModels(settings).catch(() => undefined);
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== PORT_NAME) return;
  port.onMessage.addListener((msg: PortIn) => {
    if (msg.type === "start") void start(port, msg.kind, msg.meta, msg.force);
    if (msg.type === "stop") {
      for (const job of jobs.values()) if (job.listeners.has(port)) job.abort.abort();
    }
  });
  port.onDisconnect.addListener(() => {
    for (const job of jobs.values()) job.listeners.delete(port);
  });
});

// ---------------------------------------------------------------------------------------
// One-shot requests.

async function handle(req: Request): Promise<unknown> {
  switch (req.type) {
    case "get-results": {
      const { settings } = await effectiveSettings(await loadSettings());
      const summaryInputs = cache.inputsFor("summary", settings);
      const checkInputs = cache.inputsFor("check", settings);
      const runningKind = (["summary", "check"] as const).find((k) =>
        jobs.has(cache.resultKey(k, req.videoId, k === "summary" ? summaryInputs : checkInputs)),
      );
      const reply: GetResultsReply = {
        summary: await cache.getResult("summary", req.videoId, summaryInputs),
        check: await cache.getResult("check", req.videoId, checkInputs),
        needsSetup: providerFor(settings).configProblem(settings) !== null,
        running: runningKind ?? null,
      };
      return reply;
    }
    case "get-transcript":
      return await cache.getTranscript(req.videoId);
    case "put-transcript":
      await cache.putTranscript(req.transcript);
      return true;
    case "cache-stats":
      return await cache.stats();
    case "clear-cache":
      await cache.clear();
      return true;
    case "open-options":
      await chrome.runtime.openOptionsPage();
      return true;
    case "list-models":
      return await listModels(await loadSettings(), { refresh: req.refresh, cachedOnly: req.cachedOnly });
    case "test-provider": {
      const settings = await loadSettings();
      try {
        await providerFor(settings).test(settings);
        return { ok: true };
      } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) };
      }
    }
  }
}

chrome.runtime.onMessage.addListener((req: Request, _sender, reply) => {
  handle(req).then(reply, (e) => reply({ error: String(e) }));
  return true; // reply asynchronously
});

chrome.action.onClicked.addListener(() => void chrome.runtime.openOptionsPage());

// First install: open settings, since nothing works until an API key is entered.
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === chrome.runtime.OnInstalledReason.INSTALL) void chrome.runtime.openOptionsPage();
});
