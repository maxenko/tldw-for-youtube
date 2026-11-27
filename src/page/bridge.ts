// Runs in the PAGE's JavaScript world (manifest "world": "MAIN"), because opening the
// transcript needs YouTube's own objects: `ytd-app.resolveCommand` and the Polymer data on
// the engagement-panel elements. Content scripts in the isolated world can't see either.
// (Measured 2026-11-26: some YouTube builds no longer have `resolveCommand` at all; there
// the "Show transcript" click path below does the work, and it is what the e2e test hit.)
//
// Why not fetch the transcript over HTTP: YouTube only serves it to requests carrying a
// BotGuard token its own page JavaScript mints (measured in TranscriptMiner, HANDOFF.md).
// Asking YouTube's command resolver to open the transcript panel makes the page mint that
// token and load the segments itself; we then read them from the DOM. Ported from
// TranscriptMiner/src/TranscriptMiner/Browser.fs (harvestScript).
//
// Talks to the isolated-world content script with window.postMessage. The page could forge
// these messages too; the worst it could do is hand us a fake transcript for its own page.

import { BRIDGE_FROM_PAGE, BRIDGE_TO_PAGE, type HarvestResult, type Segment } from "../shared/protocol";
const TRANSCRIPT_PANEL = "engagement-panel-searchable-transcript";
const SEG = "ytd-transcript-segment-renderer, transcript-segment-view-model";

type AnyObj = Record<string, any>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const segmentEls = () => [...document.querySelectorAll(SEG)];
const count = () => segmentEls().length;

function currentVideoId(): string {
  return new URL(location.href).searchParams.get("v") ?? "";
}

/** Text of the first few segments, used to tell a stale panel from a fresh one. */
function fingerprint(): string {
  return segmentEls()
    .slice(0, 4)
    .map((s) => (s.textContent ?? "").replace(/\s+/g, " ").trim())
    .join("|");
}

/**
 * Every transcript continuation command we can find for the CURRENT video. After in-page
 * navigation `window.ytInitialData` still describes the first video loaded, so it is used
 * only when it matches; the live sources are the panel elements' own data and the page
 * manager's current response.
 */
function findEndpoints(videoId: string): AnyObj[] {
  const out: AnyObj[] = [];
  const seen = new Set<string>();
  const visit = (o: any, depth: number) => {
    if (!o || typeof o !== "object" || depth > 12) return;
    const panel = o.engagementPanelSectionListRenderer ?? (o.targetId ? o : null);
    if (panel && panel.targetId === TRANSCRIPT_PANEL) {
      const ce = panel.content?.continuationItemRenderer?.continuationEndpoint;
      if (ce) {
        const k = JSON.stringify(ce);
        if (!seen.has(k)) {
          seen.add(k);
          out.push(ce);
        }
      }
    }
    for (const key in o) {
      try {
        visit(o[key], depth + 1);
      } catch {
        /* getters on Polymer objects can throw */
      }
    }
  };

  for (const el of document.querySelectorAll<HTMLElement & AnyObj>("ytd-engagement-panel-section-list-renderer")) {
    try {
      visit(el.data ?? el.__data?.data, 0);
    } catch {
      /* ignore */
    }
  }
  try {
    const mgr = document.querySelector<HTMLElement & AnyObj>("ytd-page-manager");
    const data = mgr?.getCurrentData?.();
    if (data?.endpoint?.watchEndpoint?.videoId === videoId || !data?.endpoint) {
      (data?.response?.engagementPanels ?? []).forEach((p: any) => visit(p, 0));
    }
  } catch {
    /* ignore */
  }
  try {
    const init = (window as AnyObj).ytInitialData;
    if (init?.currentVideoEndpoint?.watchEndpoint?.videoId === videoId) {
      (init.engagementPanels ?? []).forEach((p: any) => visit(p, 0));
    }
  } catch {
    /* ignore */
  }
  return out;
}

const EXPANDED = "ENGAGEMENT_PANEL_VISIBILITY_EXPANDED";

function expandedPanels(): Set<Element> {
  return new Set(document.querySelectorAll(`ytd-engagement-panel-section-list-renderer[visibility="${EXPANDED}"]`));
}

/**
 * Closes the panels we opened, leaving any the viewer had open alone. Uses YouTube's
 * command resolver when the page still has one, otherwise the panel's own close button.
 */
function closePanelsOpenedSince(before: Set<Element>, app: AnyObj | null) {
  for (const p of expandedPanels()) {
    if (before.has(p)) continue;
    const targetId = p.getAttribute("target-id");
    if (app && typeof app.resolveCommand === "function" && targetId) {
      try {
        app.resolveCommand(
          { changeEngagementPanelVisibilityAction: { targetId, visibility: "ENGAGEMENT_PANEL_VISIBILITY_HIDDEN" } },
          {},
        );
        continue;
      } catch {
        /* fall through to the button */
      }
    }
    p.querySelector<HTMLElement>('#visibility-button button, button[aria-label^="Close" i]')?.click();
  }
}

// The last harvest, so segments still showing from a previous video aren't mistaken for
// the current one's.
let last: { videoId: string; fp: string } | null = null;

async function harvest(videoId: string): Promise<HarvestResult> {
  if (currentVideoId() !== videoId) return { ok: false, reason: "error", detail: "The page moved to another video." };

  const openBefore = expandedPanels();
  const staleFp = count() > 0 && last && last.videoId !== videoId && fingerprint() === last.fp ? last.fp : null;
  const fresh = () => count() > 0 && (staleFp === null || fingerprint() !== staleFp);

  const app = document.querySelector<HTMLElement & AnyObj>("ytd-app");
  const hasResolver = !!app && typeof app.resolveCommand === "function";

  if (!fresh() && hasResolver) {
    try {
      app!.resolveCommand({ showEngagementPanelEndpoint: { panelIdentifier: TRANSCRIPT_PANEL } }, {});
    } catch {
      /* harmless if it opened the wrong panel */
    }
    for (const ep of findEndpoints(videoId)) {
      if (fresh()) break;
      try {
        app!.resolveCommand(ep, {});
      } catch {
        continue;
      }
      for (let i = 0; i < 24 && !fresh(); i++) await sleep(500);
    }
  }

  // Fallback: click the "Show transcript" button, as a person would.
  if (!fresh()) {
    const buttons = [...document.querySelectorAll<HTMLElement>("ytd-watch-flexy button, ytd-watch-flexy tp-yt-paper-button")].filter(
      (b) => {
        const label = `${b.getAttribute("aria-label") ?? ""} ${b.innerText ?? ""}`.toLowerCase();
        return /show transcript/.test(label);
      },
    );
    for (const b of buttons) {
      if (fresh()) break;
      try {
        b.click();
      } catch {
        continue;
      }
      for (let i = 0; i < 24 && !fresh(); i++) await sleep(500);
    }
  }

  if (!fresh()) {
    closePanelsOpenedSince(openBefore, app);
    return { ok: false, reason: "no-transcript", detail: "This video has no transcript YouTube will show." };
  }

  // Segments stream in; wait until the count stops moving, then scroll to the end in case
  // the list renders lazily.
  const settle = async () => {
    let previous = -1;
    let stable = 0;
    for (let i = 0; i < 120 && stable < 3; i++) {
      await sleep(300);
      const n = count();
      if (n === previous) stable++;
      else {
        stable = 0;
        previous = n;
      }
    }
    return previous;
  };
  const pageScroll = window.scrollY;
  let before = await settle();
  for (let round = 0; round < 50; round++) {
    segmentEls().pop()?.scrollIntoView({ block: "end" });
    const after = await settle();
    if (after <= before) break;
    before = after;
  }

  // Some layouts hold more than one copy; read the panel with the most segments.
  const groups = new Map<Element, Element[]>();
  for (const s of segmentEls()) {
    const home = s.closest("ytd-engagement-panel-section-list-renderer") ?? document.body;
    if (!groups.has(home)) groups.set(home, []);
    groups.get(home)!.push(s);
  }
  const best = [...groups.values()].sort((a, b) => b.length - a.length)[0] ?? [];

  // Two layouts: classic `ytd-transcript-segment-renderer`, and the 2026
  // `transcript-segment-view-model` (the a11y label "3 seconds" is skipped on purpose).
  const segments: Segment[] = best
    .map((s) => {
      const t = s.querySelector(".segment-timestamp, .ytwTranscriptSegmentViewModelTimestamp");
      const x = s.querySelector('.segment-text, .ytAttributedStringHost, [role="text"]');
      return { t: (t?.textContent ?? "").trim(), text: (x?.textContent ?? "").replace(/\s+/g, " ").trim() };
    })
    .filter((s) => s.text);

  last = { videoId, fp: fingerprint() };
  closePanelsOpenedSince(openBefore, app);
  // scrollIntoView also scrolled the page itself; put the viewer back where they were.
  window.scrollTo({ top: pageScroll });

  if (currentVideoId() !== videoId) return { ok: false, reason: "error", detail: "The page moved to another video." };
  return segments.length
    ? { ok: true, segments }
    : { ok: false, reason: "no-transcript", detail: "The transcript panel opened but had no text." };
}

let busy: Promise<unknown> = Promise.resolve();

window.addEventListener("message", (ev) => {
  if (ev.source !== window || ev.data?.source !== BRIDGE_TO_PAGE || ev.data.type !== "harvest") return;
  const { id, videoId } = ev.data as { id: string; videoId: string };
  // One harvest at a time: two would fight over the same panel.
  busy = busy.then(async () => {
    let result: HarvestResult;
    try {
      result = await harvest(String(videoId));
    } catch (e) {
      result = { ok: false, reason: "error", detail: String(e) };
    }
    window.postMessage({ source: BRIDGE_FROM_PAGE, type: "harvest-result", id, result }, "*");
  });
});
