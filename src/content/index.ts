// Isolated-world content script on youtube.com: the TL;DW panel. Nothing here runs
// automatically per video; a summary or fact-check is generated only when the user clicks
// its button. Cached results for the current video and prompts show straight away, free.

import { renderMarkdown } from "../shared/markdown";
import {
  BRIDGE_FROM_PAGE,
  BRIDGE_TO_PAGE,
  PORT_NAME,
  type CachedResult,
  type GetResultsReply,
  type HarvestResult,
  type ListModelsReply,
  type PortIn,
  type PortOut,
  type Request,
  type ResultKind,
  type Transcript,
  type VideoMeta,
} from "../shared/protocol";
import { toTimestampedText } from "../shared/transcript";
import { panelChoices, shortLabel, type ModelOption } from "../shared/models";
import { loadSettings, normalizeSettings, saveSettings } from "../shared/settings";
import { accuracyBand, percentages, VERDICT_LABELS, VERDICTS, verdictStats } from "../shared/verdicts";
import { icon, type IconName } from "./icons";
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
// The panel: a title that collapses it, and a cluster of icon buttons. Each icon button
// carries an aria-label (read by screen readers) and the same text as a hover tooltip.

/** What each result kind is called in the UI. */
const KINDS: Record<ResultKind, { label: string; icon: IconName; busy: string; noun: string }> = {
  summary: { label: "Summarize: the key takeaways", icon: "summarize", busy: "Summarizing…", noun: "summary" },
  check: { label: "Verify claims: fact-check what the video says", icon: "check", busy: "Checking claims…", noun: "fact-check" },
};

type Ui = {
  host: HTMLElement;
  card: HTMLElement;
  actions: Record<ResultKind, HTMLButtonElement>;
  copyTranscript: HTMLButtonElement;
  stop: HTMLButtonElement;
  status: HTMLElement;
  /** The accuracy card above a fact-check. */
  score: HTMLElement;
  output: HTMLElement;
  /** The run card at the top of a result: which model made it, a model menu, Re-run, Copy. */
  runCard: HTMLElement;
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function iconButton(name: IconName, label: string, action: string, onClick: () => void): HTMLButtonElement {
  const b = el("button", "icon");
  b.type = "button";
  b.dataset.action = action;
  b.setAttribute("aria-label", label);
  b.title = label;
  b.append(icon(name));
  b.addEventListener("click", onClick);
  return b;
}

/** Shows a check mark on an icon button for a moment, e.g. after copying. */
function flashDone(b: HTMLButtonElement, name: IconName, label: string) {
  b.replaceChildren(icon("done"));
  b.title = label;
  setTimeout(() => {
    b.replaceChildren(icon(name));
    b.title = b.getAttribute("aria-label") ?? "";
  }, 1500);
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

  const actions = {
    summary: iconButton(KINDS.summary.icon, KINDS.summary.label, "summarize", () => void onActionClick("summary")),
    check: iconButton(KINDS.check.icon, KINDS.check.label, "verify", () => void onActionClick("check")),
  };
  const copyTranscript = iconButton("transcript", "Copy transcript", "copy-transcript", () => void onCopyTranscriptClick());
  const stop = iconButton("stop", "Stop", "stop", onStopClick);
  stop.hidden = true;
  const gear = iconButton("settings", "Settings: API key, prompts, model", "settings", () => {
    void ask({ type: "open-options" }).catch(() => undefined);
  });
  const cluster = el("div", "actions");
  cluster.setAttribute("role", "toolbar");
  cluster.setAttribute("aria-label", "TL;DW actions");
  cluster.append(actions.summary, actions.check, copyTranscript, stop, gear);
  header.append(title, cluster);

  const body = el("div", "body");
  const status = el("div", "status");
  status.setAttribute("role", "status");
  const output = el("div", "summary");
  const runCard = el("div", "runcard");
  const score = el("div", "score");
  score.setAttribute("role", "group");
  score.setAttribute("aria-label", "Accuracy of this video's claims");
  body.append(status, runCard, score, output);
  card.append(header, body);
  root.append(style, card);

  void chrome.storage.local.get("panelCollapsed").then((r) => {
    if (r.panelCollapsed) card.classList.add("collapsed");
  });

  return { host, card, actions, copyTranscript, stop, status, score, output, runCard };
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
/** Results known for this video, under the current prompts and settings. */
let results: Record<ResultKind, CachedResult | null> = { summary: null, check: null };
/** Which result the panel shows (or is generating); null on the idle intro. */
let view: ResultKind | null = null;
/** Models to offer, and the one set in settings (used by the next run). */
let models: ModelOption[] = [];
let currentModel = "";
/** What is running for this panel right now, if anything. */
let busy: ResultKind | "transcript" | null = null;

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
  const out = ui.output;
  const nearBottom = out.scrollHeight - out.scrollTop - out.clientHeight < 40;
  out.replaceChildren(renderMarkdown(text, seek));
  if (nearBottom) out.scrollTop = out.scrollHeight;
  renderScore();
}

/** Fills the accuracy card from the fact-check on show; empties it for anything else. */
function renderScore() {
  if (!ui) return;
  const card = ui.score;
  const stats = view === "check" ? verdictStats(text) : null;
  if (!stats || stats.total === 0) {
    card.replaceChildren();
    card.className = "score";
    return;
  }
  card.className = `score band-${accuracyBand(stats.accuracy)}`;
  const head = el("div", "score-head");
  if (stats.accuracy === null) {
    head.append(el("span", "score-word", "No claim could be verified"));
  } else {
    const off = 100 - stats.accuracy;
    head.append(el("span", "score-pct", `${stats.accuracy}%`), el("span", "score-word", "accurate"));
    if (off > 0) head.append(el("span", "score-off", `${off}% ${stats.counts.unsupported ? "inaccurate or unsupported" : "inaccurate"}`));
  }
  const sub = el(
    "div",
    "score-sub",
    `${stats.total} claim${stats.total === 1 ? "" : "s"} checked` +
      (stats.counts.unverifiable ? `, ${stats.counts.unverifiable} couldn't be verified and ${stats.counts.unverifiable === 1 ? "isn't" : "aren't"} scored` : ""),
  );
  const pct = percentages(stats.counts, stats.total);
  const bar = el("div", "score-bar");
  bar.setAttribute("aria-hidden", "true");
  const legend = el("ul", "score-legend");
  for (const v of VERDICTS) {
    const n = stats.counts[v];
    if (!n) continue;
    const seg = el("span", `seg v-${v}`);
    seg.style.flexGrow = String(n);
    seg.title = `${VERDICT_LABELS[v]}: ${n} (${pct[v]}%)`;
    bar.append(seg);
    const item = el("li");
    item.append(el("span", `dot v-${v}`), el("span", undefined, `${VERDICT_LABELS[v]} ${n} · ${pct[v]}%`));
    legend.append(item);
  }
  card.replaceChildren(head, sub, bar, legend);
}

function queueRender() {
  if (!renderQueued) {
    renderQueued = true;
    requestAnimationFrame(renderText);
  }
}

/** Syncs the header buttons with `busy` and `view`. */
function updateButtons() {
  if (!ui) return;
  for (const kind of ["summary", "check"] as const) {
    const b = ui.actions[kind];
    b.disabled = busy !== null;
    b.setAttribute("aria-pressed", String(view === kind));
  }
  ui.copyTranscript.disabled = busy !== null;
  ui.stop.hidden = busy === null;
}

function setBusy(next: typeof busy) {
  busy = next;
  updateButtons();
}

/** "Sonnet 5.5" for a model id, from the model list when it is there. */
function modelName(id: string): string {
  const m = models.find((x) => x.id === id);
  return m ? shortLabel(m.label) : id;
}

/** A menu of models. Choosing one spends nothing; it only picks what the next run uses. */
function modelSelect(selected: string): HTMLSelectElement {
  const select = el("select", "model");
  select.setAttribute("aria-label", "Model");
  select.title = "Model to use";
  for (const m of panelChoices(models, selected)) select.append(new Option(shortLabel(m.label), m.id));
  select.value = selected;
  return select;
}

/** Makes `id` the model in settings, so the next Summarize or Verify uses it too. */
async function useModel(id: string) {
  if (!id || id === currentModel) return;
  currentModel = id;
  const settings = await loadSettings();
  await saveSettings({ ...settings, anthropic: { ...settings.anthropic, model: id } });
}

function smallButton(text: string, action: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = el("button", undefined, text);
  b.type = "button";
  b.dataset.action = action;
  b.title = title;
  b.addEventListener("click", onClick);
  return b;
}

/**
 * The run card. With a result: who wrote it and when, plus a model menu, Re-run (with the
 * chosen model) and Copy. Without one (the idle intro): just the model menu.
 */
function showRunCard(r: CachedResult | null, note?: string) {
  if (!ui) return;
  const card = ui.runCard;
  card.replaceChildren();
  if (!r) {
    if (view !== null || busy !== null || !videoId) return;
    const row = el("div", "row");
    const select = modelSelect(currentModel);
    select.addEventListener("change", () => void useModel(select.value));
    row.append(el("span", "label", "Model"), select);
    card.append(row);
    return;
  }
  const kind = r.kind ?? "summary";
  const when = new Date(r.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const by = `${kind === "check" ? "Fact-check" : "Summary"} by ${modelName(r.model)}`;
  const parts = [by, kind === "check" ? (r.webSearch ? "web search" : "no web search") : undefined, note, when];
  const info = el("div", "info", parts.filter(Boolean).join(" · "));
  info.title = info.textContent ?? "";

  const select = modelSelect(panelChoices(models, currentModel).some((m) => m.id === r.model) ? r.model : currentModel);
  const rerun = smallButton("Re-run", "regenerate", "", () => {
    void useModel(select.value).then(() => run(kind, true));
  });
  const titleFor = () => {
    rerun.title = `Write a new ${KINDS[kind].noun} with ${modelName(select.value)} (calls the API again)`;
  };
  titleFor();
  select.addEventListener("change", titleFor);
  const copy = smallButton("Copy", "copy", `Copy this ${KINDS[kind].noun}`, () => {
    void navigator.clipboard.writeText(r.text).then(() => {
      copy.textContent = "Copied";
      setTimeout(() => (copy.textContent = "Copy"), 1500);
    });
  });
  const row = el("div", "row");
  row.append(select, rerun, copy);
  card.append(info, row);
}

function showIdle(needsSetup: boolean) {
  if (!ui) return;
  text = "";
  view = null;
  ui.output.replaceChildren();
  renderScore();
  setBusy(null);
  if (needsSetup) {
    ui.runCard.replaceChildren();
    setStatus("Welcome! Add your Anthropic API key in settings (the gear button) to start.");
  } else {
    showRunCard(null); // the model menu, so a model can be picked before the first run
    setStatus("");
    ui.output.append(
      el(
        "p",
        "intro",
        "Summarize for the key takeaways, or Verify claims to fact-check what the video says. Nothing is sent until you click one.",
      ),
    );
  }
}

function showResult(r: CachedResult, fromCache: boolean) {
  if (!ui) return;
  const kind = r.kind ?? "summary";
  results[kind] = r;
  view = kind;
  text = r.text;
  renderText();
  // A result opened from the cache starts at the top; one that just streamed in stays where
  // the reader followed it.
  if (fromCache) ui.output.scrollTop = 0;
  setBusy(null);
  setStatus(r.stopReason === "max_tokens" ? `The ${KINDS[kind].noun} hit the length limit and was cut short.` : "");
  showRunCard(r, fromCache ? "Cached" : undefined);
}

function showError(message: string) {
  setBusy(null);
  setStatus(message, "error");
}

function errorText(e: unknown): string {
  return e instanceof ContextGone ? "The extension was updated. Reload this page." : String(e);
}

function closePort() {
  if (port) {
    // Disconnecting does NOT stop the job: it finishes in the background and is cached.
    port.disconnect();
    port = null;
  }
}

/** The video's transcript: from the cache, or read from the page (and cached). */
async function loadTranscript(id: string, mySession: number): Promise<Transcript | null> {
  const cached = await ask<Transcript | null>({ type: "get-transcript", videoId: id });
  if (cached && cached.segments.length) return cached;
  setStatus("Reading transcript…", "busy");
  const result = await harvestFromPage(id);
  if (mySession !== session) return null;
  if (!result.ok) {
    showError(result.reason === "no-transcript" ? "No transcript available for this video." : result.detail);
    return null;
  }
  const transcript: Transcript = { videoId: id, segments: result.segments, fetchedAt: Date.now() };
  await ask({ type: "put-transcript", transcript });
  return transcript;
}

function attach(kind: ResultKind, meta: VideoMeta, force: boolean, mySession: number) {
  closePort();
  const p = chrome.runtime.connect({ name: PORT_NAME });
  port = p;
  view = kind;
  setBusy(kind);
  setStatus(`${KINDS[kind].busy.replace(/…$/, "")} with ${modelName(currentModel)}…`, "busy");
  p.onMessage.addListener((msg: PortOut) => {
    if (mySession !== session || port !== p) return;
    switch (msg.type) {
      case "snapshot":
        text = msg.text;
        showRunCard(null);
        queueRender();
        break;
      case "delta":
        text += msg.text;
        queueRender();
        break;
      case "activity":
        setStatus(msg.text, "busy");
        break;
      case "done":
        closePort();
        showResult(msg.result, msg.fromCache);
        break;
      case "error":
        closePort();
        if (msg.code === "aborted") {
          setBusy(null);
          setStatus("Stopped. Nothing was cached.");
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
  const start: PortIn = { type: "start", kind, meta, force };
  p.postMessage(start);
}

/** Generates a result of this kind; with `force`, even if one is cached. */
async function run(kind: ResultKind, force: boolean) {
  const id = videoId;
  if (!id || !ui || busy) return;
  const mySession = session;
  view = kind;
  setBusy(kind);
  text = "";
  ui.output.replaceChildren();
  renderScore();
  showRunCard(null);
  try {
    if (!(await loadTranscript(id, mySession))) return;
    if (mySession !== session) return;
    attach(kind, readMeta(id), force, mySession);
  } catch (e) {
    if (mySession === session) showError(errorText(e));
  }
}

/** A Summarize or Verify claims click: show that result if there is one, else make it. */
async function onActionClick(kind: ResultKind) {
  if (busy) return;
  const have = results[kind];
  if (have) {
    if (view !== kind) showResult(have, true);
    return;
  }
  await run(kind, false);
}

async function onCopyTranscriptClick() {
  const id = videoId;
  if (!id || !ui || busy) return;
  const mySession = session;
  const button = ui.copyTranscript;
  setBusy("transcript");
  try {
    const cachedBefore = await ask<Transcript | null>({ type: "get-transcript", videoId: id });
    const transcript = cachedBefore?.segments.length ? cachedBefore : await loadTranscript(id, mySession);
    if (mySession !== session) return;
    if (!transcript) return; // loadTranscript has said why
    setBusy(null);
    const meta = readMeta(id);
    const body = `${meta.title}\nhttps://www.youtube.com/watch?v=${id}\n\n${toTimestampedText(transcript.segments)}\n`;
    try {
      await navigator.clipboard.writeText(body);
      if (!cachedBefore?.segments.length) setStatus(""); // clears "Reading transcript…"
      flashDone(button, "transcript", "Transcript copied");
    } catch {
      // The browser only lets a page write the clipboard shortly after a click. Reading a
      // long transcript can take longer than that; the transcript is cached now, so a
      // second click copies at once.
      setStatus("Transcript ready. Click Copy transcript again to copy it.");
    }
  } catch (e) {
    if (mySession === session) showError(errorText(e));
  } finally {
    if (mySession === session && busy === "transcript") setBusy(null);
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
  results = { summary: null, check: null };
  busy = null;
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
    const [reply, modelList, settings] = await Promise.all([
      ask<GetResultsReply>({ type: "get-results", videoId: id }),
      ask<ListModelsReply>({ type: "list-models", cachedOnly: true }),
      loadSettings(),
    ]);
    if (mySession !== session) return;
    models = modelList.models;
    currentModel = settings.anthropic.model;
    results = { summary: reply.summary, check: reply.check };
    if (reply.running) attach(reply.running, readMeta(id), false, mySession);
    else if (reply.summary) showResult(reply.summary, true);
    else if (reply.check) showResult(reply.check, true);
    else showIdle(reply.needsSetup);
  } catch (e) {
    if (mySession === session) showError(errorText(e));
  }
}

// YouTube is a single-page app: it fires yt-navigate-finish after each in-page navigation.
document.addEventListener("yt-navigate-finish", () => void onNavigate());
window.addEventListener("popstate", () => void onNavigate());
void onNavigate();

/** Settings with the model blanked, to tell a model switch from other changes. */
function withoutModel(raw: unknown): string {
  const s = normalizeSettings(raw);
  return JSON.stringify({ ...s, anthropic: { ...s.anthropic, model: "" } });
}

// When settings change (new key, new prompt), refresh what the panel shows for this video,
// unless something is streaming in right now. A model switch alone changes no cached result
// (results are kept per prompt), so it only updates the menus.
chrome.storage.onChanged.addListener((changes) => {
  const c = changes.settings;
  if (!c) return;
  const model = normalizeSettings(c.newValue).anthropic.model;
  if (withoutModel(c.oldValue) === withoutModel(c.newValue)) {
    if (model === currentModel) return; // our own switch, already shown
    currentModel = model;
    if (!busy && ui) {
      const r = view ? results[view] : null;
      if (r) showRunCard(r, ui.runCard.textContent?.includes("Cached") ? "Cached" : undefined);
      else if (view === null) showRunCard(null);
    }
    return;
  }
  if (!port && videoId) void onNavigate(true);
});
