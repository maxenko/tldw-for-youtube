import { providerFor } from "../providers";
import { ProviderError } from "../providers/types";
import { buildUserMessage, SYSTEM_PROMPT } from "../shared/prompt";
import {
  PORT_NAME,
  type CachedSummary,
  type GetSummaryReply,
  type PortIn,
  type PortOut,
  type Request,
  type VideoMeta,
} from "../shared/protocol";
import { loadSettings } from "../shared/settings";
import { toTimestampedText } from "../shared/transcript";
import * as cache from "./cache";

// ---------------------------------------------------------------------------------------
// Jobs: one running generation per (video, prompt). A second panel asking for the same
// thing (another tab, or the same tab after navigating back) attaches to the running job
// instead of paying for a second one. A job keeps running when its panel goes away, so
// the result still lands in the cache; only an explicit Stop aborts it.

interface Job {
  text: string;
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

async function runJob(key: string, job: Job, meta: VideoMeta) {
  try {
    const settings = await loadSettings();
    const provider = providerFor(settings);
    const transcript = await cache.getTranscript(meta.videoId);
    if (!transcript || transcript.segments.length === 0) {
      throw new ProviderError("no-transcript", "No transcript is cached for this video. Try again.");
    }
    const result = await provider.summarize({
      system: SYSTEM_PROMPT,
      user: buildUserMessage(meta, toTimestampedText(transcript.segments), settings.prompt),
      settings,
      signal: job.abort.signal,
      onText: (delta) => {
        job.text += delta;
        broadcast(job, { type: "delta", text: delta });
      },
    });
    const summary: CachedSummary = {
      videoId: meta.videoId,
      title: meta.title,
      channel: meta.channel,
      prompt: settings.prompt,
      provider: provider.id,
      model: result.model,
      text: job.text,
      createdAt: Date.now(),
      stopReason: result.stopReason,
    };
    await cache.putSummary(summary);
    broadcast(job, { type: "done", summary, fromCache: false });
  } catch (e) {
    const err = e instanceof ProviderError ? e : new ProviderError("other", String(e));
    broadcast(job, { type: "error", code: err.code, message: err.message });
  } finally {
    jobs.delete(key);
    updateKeepAlive();
  }
}

async function start(port: chrome.runtime.Port, meta: VideoMeta, force: boolean) {
  const settings = await loadSettings();
  const provider = providerFor(settings);
  const problem = provider.configProblem(settings);
  if (problem) return send(port, { type: "error", code: "no-key", message: problem });

  const key = cache.summaryKey(meta.videoId, settings.prompt);
  const running = jobs.get(key);
  if (running) {
    running.listeners.add(port);
    return send(port, { type: "snapshot", text: running.text });
  }

  if (!force) {
    const hit = await cache.getSummary(meta.videoId, settings.prompt);
    if (hit) return send(port, { type: "done", summary: hit, fromCache: true });
  }

  const job: Job = { text: "", listeners: new Set([port]), abort: new AbortController() };
  jobs.set(key, job);
  updateKeepAlive();
  send(port, { type: "snapshot", text: "" });
  void runJob(key, job, meta);
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== PORT_NAME) return;
  port.onMessage.addListener((msg: PortIn) => {
    if (msg.type === "start") void start(port, msg.meta, msg.force);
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
    case "get-summary": {
      const settings = await loadSettings();
      const reply: GetSummaryReply = {
        summary: await cache.getSummary(req.videoId, settings.prompt),
        needsSetup: providerFor(settings).configProblem(settings) !== null,
        running: jobs.has(cache.summaryKey(req.videoId, settings.prompt)),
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
