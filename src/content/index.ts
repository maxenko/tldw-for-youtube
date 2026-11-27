// Isolated-world content script on youtube.com: the summary panel. Nothing here runs
// automatically per video; a summary is generated only when the user clicks Summarize.
// A cached summary for the current video + prompt is shown straight away, for free.

import { renderMarkdown } from "../shared/markdown";
import {
  BRIDGE_FROM_PAGE,
  BRIDGE_TO_PAGE,
  PORT_NAME,
  type CachedSummary,
  type GetSummaryReply,
  type HarvestResult,
  type PortIn,
  type PortOut,
  type Request,
  type Transcript,
  type VideoMeta,
} from "../shared/protocol";
import { PANEL_CSS } from "./panel.css";

const HOST_ID = "tldw-panel";

// ---------------------------------------------------------------------------------------
// Messaging helpers

class ContextGone extends Error {}

async function ask<T>(req: Request): Promise<T> {
  try {
    return (await chrome.runtime.sendMessage(req)) as T;
  } catch (e) {
    // After the extension is reloaded or updated, this page's copy is orphaned.
    if (String(e).includes("Extension context invalidated")) throw new ContextGone();
    throw e;
  }
}

let harvestSeq = 0;
function harvestFromPage(videoId: string): Promise<HarvestResult> {
  const id = `h${++harvestSeq}-${Math.random().toString(36).slice(2)}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      window.removeEventListener("message", onMsg);
      resolve({ ok: false, reason: "error", detail: "Timed out reading the transcript." });
    }, 120_000);
    function onMsg(ev: MessageEvent) {
      if (ev.source !== window || ev.data?.source !== BRIDGE_FROM_PAGE || ev.data.id !== id) return;
      clearTimeout(timer);
      window.removeEventListener("message", onMsg);
      resolve(ev.data.result);
    }
    window.addEventListener("message", onMsg);
    window.postMessage({ source: BRIDGE_TO_PAGE, type: "harvest", id, videoId }, "*");
  });
}

// ---------------------------------------------------------------------------------------
// Page helpers

function currentVideoId(): string | null {
  if (location.pathname !== "/watch") return null;
  return new URL(location.href).searchParams.get("v");
}

function readMeta(videoId: string): VideoMeta {
  const title =
    document.querySelector("ytd-watch-metadata h1")?.textContent?.trim() ||
    document.title.replace(/\s*-\s*YouTube\s*$/, "").replace(/^\(\d+\)\s*/, "");
  const channel =
    document.querySelector("ytd-watch-metadata ytd-channel-name a, #owner ytd-channel-name a")?.textContent?.trim() || "";
  return { videoId, title, channel };
}

function seek(seconds: number) {
  const video = document.querySelector<HTMLVideoElement>("video.html5-main-video, #movie_player video");
  if (!video) return;
  video.currentTime = seconds;
  void video.play().catch(() => undefined);
}

function mountPoint(): Element | null {
  return document.querySelector("ytd-watch-flexy #secondary-inner") ?? document.querySelector("ytd-watch-flexy #secondary");
}

// ---------------------------------------------------------------------------------------
// The panel

type Ui = {
  host: HTMLElement;
  card: HTMLElement;
  summarize: HTMLButtonElement;
  stop: HTMLButtonElement;
  status: HTMLElement;
  summary: HTMLElement;
  meta: HTMLElement;
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function buildUi(): Ui {
  const host = el("div");
  host.id = HOST_ID;
  const root = host.attachShadow({ mode: "open" });
  const style = el("style");
  style.textContent = PANEL_CSS;

  const card = el("div", "card");
  const header = el("header");
  const title = el("div", "title");
  title.append(el("span", "chev", "▼"), el("span", undefined, "TL;DW"));
  title.title = "Collapse / expand";
  title.addEventListener("click", () => {
    card.classList.toggle("collapsed");
    void chrome.storage.local.set({ panelCollapsed: card.classList.contains("collapsed") });
  });
  const summarize = el("button", "primary", "Summarize");
  summarize.addEventListener("click", () => void onSummarizeClick());
  const stop = el("button", undefined, "Stop");
  stop.hidden = true;
  stop.addEventListener("click", onStopClick);
  const gear = el("button", "icon", "⚙");
  gear.title = "Settings (API key, prompt, model)";
  gear.addEventListener("click", () => void ask({ type: "open-options" }).catch(() => undefined));
  header.append(title, summarize, stop, gear);

  const body = el("div", "body");
  const status = el("div", "status");
  const summary = el("div", "summary");
  const meta = el("div", "meta");
  body.append(status, summary, meta);
  card.append(header, body);
  root.append(style, card);

  void chrome.storage.local.get("panelCollapsed").then((r) => {
    if (r.panelCollapsed) card.classList.add("collapsed");
  });

  return { host, card, summarize, stop, status, summary, meta };
}

let ui: Ui | null = null;

/**
 * Dark or light, as YouTube currently shows it. YouTube marks dark mode with a `dark`
 * attribute on <html>; if that ever changes, the page background's brightness decides.
 */
function youtubeIsDark(): boolean {
  if (document.documentElement.hasAttribute("dark")) return true;
  const app = document.querySelector("ytd-app");
  const m = app && /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(getComputedStyle(app).backgroundColor);
  if (!m || m[4] === "0") return false;
  return 0.2126 * +m[1] + 0.7152 * +m[2] + 0.0722 * +m[3] < 128;
}

function applyTheme() {
  if (ui) ui.host.dataset.theme = youtubeIsDark() ? "dark" : "light";
}

// Follow theme switches made while the page is open.
new MutationObserver(applyTheme).observe(document.documentElement, { attributes: true, attributeFilter: ["dark"] });

function ensureMounted(): Ui | null {
  const target = mountPoint();
  if (!target) return null;
  if (!ui) ui = buildUi();
  applyTheme();
  if (ui.host.parentElement !== target) target.prepend(ui.host);
  ui.host.style.display = "";
  return ui;
}

// ---------------------------------------------------------------------------------------
// State per video. `session` increments on every navigation; async work started for an
// older session drops its results instead of painting them over the new video.

let session = 0;
let videoId: string | null = null;
let port: chrome.runtime.Port | null = null;
let text = "";
let renderQueued = false;
/** The summary currently shown, if any; Summarize then means "regenerate". */
let shown: CachedSummary | null = null;

function setStatus(msg: string, kind: "plain" | "busy" | "error" = "plain") {
  if (!ui) return;
  ui.status.replaceChildren();
  ui.status.className = kind === "error" ? "status error" : "status";
  if (kind === "busy") ui.status.append(el("span", "spinner"));
  if (msg) ui.status.append(el("span", undefined, msg));
  ui.status.style.display = msg ? "" : "none";
}

function renderText() {
  renderQueued = false;
  if (!ui) return;
  const nearBottom = ui.summary.scrollHeight - ui.summary.scrollTop - ui.summary.clientHeight < 40;
  ui.summary.replaceChildren(renderMarkdown(text, seek));
  if (nearBottom) ui.summary.scrollTop = ui.summary.scrollHeight;
}

function queueRender() {
  if (!renderQueued) {
    renderQueued = true;
    requestAnimationFrame(renderText);
  }
}

function setBusy(busy: boolean) {
  if (!ui) return;
  ui.summarize.hidden = busy;
  ui.stop.hidden = !busy;
}

function showMeta(s: CachedSummary | null, note?: string) {
  if (!ui) return;
  ui.meta.replaceChildren();
  if (!s) return;
  const when = new Date(s.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const info = el("span", "info", `${note ? note + " · " : ""}${s.model} · ${when}`);
  info.title = info.textContent ?? "";
  ui.meta.append(info);
  const copy = el("button", undefined, "Copy");
  copy.addEventListener("click", () => {
    void navigator.clipboard.writeText(s.text).then(() => {
      copy.textContent = "Copied";
      setTimeout(() => (copy.textContent = "Copy"), 1500);
    });
  });
  ui.meta.append(copy);
}

function showIdle(needsSetup: boolean) {
  if (!ui) return;
  text = "";
  shown = null;
  ui.summary.replaceChildren();
  showMeta(null);
  setBusy(false);
  ui.summarize.textContent = "Summarize";
  if (needsSetup) {
    setStatus("Welcome! Add your Anthropic API key in settings (⚙) to start summarizing.");
  } else {
    setStatus("");
    ui.summary.append(el("p", "intro", "Click Summarize to get the key takeaways of this video, using your prompt from settings."));
  }
}

function showSummary(s: CachedSummary, fromCache: boolean) {
  if (!ui) return;
  text = s.text;
  shown = s;
  renderText();
  // A summary opened from the cache starts at the top; one that just streamed in stays where
  // the reader followed it.
  if (fromCache) ui.summary.scrollTop = 0;
  setBusy(false);
  ui.summarize.textContent = "Regenerate";
  setStatus(s.stopReason === "max_tokens" ? "The summary hit the length limit and was cut short." : "");
  showMeta(s, fromCache ? "Cached" : undefined);
}

function showError(message: string) {
  setBusy(false);
  if (ui) ui.summarize.textContent = text ? "Regenerate" : "Try again";
  setStatus(message, "error");
}

function closePort() {
  if (port) {
    // Disconnecting does NOT stop the job: it finishes in the background and is cached.
    port.disconnect();
    port = null;
  }
}

async function ensureTranscript(id: string, mySession: number): Promise<boolean> {
  const cached = await ask<Transcript | null>({ type: "get-transcript", videoId: id });
  if (cached && cached.segments.length) return true;
  setStatus("Reading transcript…", "busy");
  const result = await harvestFromPage(id);
  if (mySession !== session) return false;
  if (!result.ok) {
    showError(result.reason === "no-transcript" ? "No transcript available for this video." : result.detail);
    return false;
  }
  await ask({ type: "put-transcript", transcript: { videoId: id, segments: result.segments, fetchedAt: Date.now() } });
  return true;
}

function attach(meta: VideoMeta, force: boolean, mySession: number) {
  closePort();
  const p = chrome.runtime.connect({ name: PORT_NAME });
  port = p;
  setBusy(true);
  setStatus("Summarizing…", "busy");
  p.onMessage.addListener((msg: PortOut) => {
    if (mySession !== session || port !== p) return;
    switch (msg.type) {
      case "snapshot":
        text = msg.text;
        showMeta(null);
        queueRender();
        break;
      case "delta":
        text += msg.text;
        queueRender();
        break;
      case "done":
        closePort();
        showSummary(msg.summary, msg.fromCache);
        break;
      case "error":
        closePort();
        if (msg.code === "aborted") {
          setBusy(false);
          setStatus("Stopped. Nothing was cached.");
          if (ui) ui.summarize.textContent = "Summarize";
        } else {
          showError(msg.message);
        }
        break;
    }
  });
  p.onDisconnect.addListener(() => {
    if (port === p) {
      port = null;
      if (mySession === session) showError("Lost connection to the extension. Try again.");
    }
  });
  const start: PortIn = { type: "start", meta, force };
  p.postMessage(start);
}

async function onSummarizeClick() {
  const id = videoId;
  if (!id || !ui) return;
  const mySession = session;
  const force = shown !== null;
  setBusy(true);
  ui.summary.replaceChildren();
  showMeta(null);
  try {
    if (!(await ensureTranscript(id, mySession))) return;
    if (mySession !== session) return;
    attach(readMeta(id), force, mySession);
  } catch (e) {
    if (mySession !== session) return;
    showError(e instanceof ContextGone ? "The extension was updated. Reload this page." : String(e));
  }
}

function onStopClick() {
  if (port) {
    // Generating: the background aborts the request and reports "aborted".
    const msg: PortIn = { type: "stop" };
    port.postMessage(msg);
  } else {
    // Still reading the transcript: drop that work and go back to the video's idle state.
    void onNavigate(true);
  }
}

/** Shows the right state for the current video. With `force`, re-reads it even if unchanged. */
async function onNavigate(force = false) {
  const id = currentVideoId();
  if (!force && id === videoId && ui?.host.isConnected) return;
  session++;
  const mySession = session;
  closePort();
  videoId = id;
  if (!id) {
    if (ui) ui.host.style.display = "none";
    return;
  }
  // #secondary may not exist yet on a cold load; poll briefly for it.
  for (let i = 0; i < 40 && !ensureMounted(); i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (mySession !== session) return;
  }
  if (!ui) return;
  try {
    const reply = await ask<GetSummaryReply>({ type: "get-summary", videoId: id });
    if (mySession !== session) return;
    if (reply.running) attach(readMeta(id), false, mySession);
    else if (reply.summary) showSummary(reply.summary, true);
    else showIdle(reply.needsSetup);
  } catch (e) {
    if (mySession === session) showError(e instanceof ContextGone ? "The extension was updated. Reload this page." : String(e));
  }
}

// YouTube is a single-page app: it fires yt-navigate-finish after each in-page navigation.
document.addEventListener("yt-navigate-finish", () => void onNavigate());
window.addEventListener("popstate", () => void onNavigate());
void onNavigate();

// When settings change (new key, new prompt), refresh what the panel shows for this video,
// unless a summary is streaming in right now.
chrome.storage.onChanged.addListener((changes) => {
  if (changes.settings && !port && videoId) void onNavigate(true);
});
