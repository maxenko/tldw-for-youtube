// Shared setup for the e2e test and the store screenshots: a Chromium with dist/ loaded,
// pointed at live YouTube, with the Claude API mocked so nothing is billed.
//
// Needs a Chromium that still accepts --load-extension (branded Chrome 137+ does not):
// `npx playwright-core install chromium`, or set CHROMIUM to a chrome.exe from Chrome for
// Testing / Playwright. THEME=light|dark picks the colour scheme YouTube follows (default dark).
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

export const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

export async function launch({ outDir, width = 1400, height = 900, scale = 1, theme = process.env.THEME ?? "dark" }) {
  const distDir = path.resolve("dist");
  if (!fs.existsSync(path.join(distDir, "manifest.json"))) throw new Error("dist/ is empty: run npm run build first");
  const profile = path.join(outDir, "profile");
  fs.rmSync(profile, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROMIUM || chromium.executablePath(),
    headless: false, // YouTube refuses to load transcripts in headless mode
    viewport: { width, height },
    deviceScaleFactor: scale,
    colorScheme: theme === "light" ? "light" : "dark",
    locale: "en-US",
    args: [`--disable-extensions-except=${distDir}`, `--load-extension=${distDir}`, "--window-position=-2600,0", "--lang=en-US"],
    ignoreDefaultArgs: ["--enable-automation"],
  });
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker", { timeout: 15000 }));
  // The extension opens its settings on first install; close that tab.
  await new Promise((r) => setTimeout(r, 500));
  for (const p of ctx.pages()) if (p.url().startsWith("chrome-extension://")) await p.close();
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  return { ctx, sw, page };
}

export async function setSettings(sw, overrides = {}) {
  await sw.evaluate(
    (o) =>
      chrome.storage.local.set({
        settings: { provider: "anthropic", prompt: "Give me the essential takeaways", anthropic: { apiKey: "sk-ant-test", model: "claude-opus-5-5", effort: "medium" }, ...o },
      }),
    overrides,
  );
}

/** Serves a streamed Messages API reply. `reply(body)` returns the Markdown to stream. */
export async function mockClaude(ctx, reply) {
  const calls = [];
  const ev = (name, data) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
  await ctx.route("https://api.anthropic.com/**", async (route) => {
    const req = route.request();
    const body = req.postDataJSON();
    calls.push({ url: req.url(), headers: req.headers(), body });
    const text = reply(body);
    const stream =
      ev("message_start", {
        type: "message_start",
        message: { id: "msg_e2e", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } },
      }) +
      ev("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }) +
      text.match(/.{1,16}/gs).map((c) => ev("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: c } })).join("") +
      ev("content_block_stop", { type: "content_block_stop", index: 0 }) +
      ev("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 50 } }) +
      ev("message_stop", { type: "message_stop" });
    await route.fulfill({ status: 200, headers: { "content-type": "text/event-stream" }, body: stream });
  });
  return calls;
}

export async function dismissConsent(page) {
  for (const name of [/Reject all/i, /Accept all/i]) {
    const b = page.getByRole("button", { name }).first();
    if (await b.isVisible().catch(() => false)) {
      await b.click();
      await page.waitForLoadState("domcontentloaded");
      return;
    }
  }
}

export async function openVideo(page, videoId) {
  await page.goto(`https://www.youtube.com/watch?v=${videoId}`, { waitUntil: "domcontentloaded" });
  await dismissConsent(page);
  await page.waitForSelector("ytd-watch-flexy", { timeout: 45000 });
  await page.locator("#tldw-panel").waitFor({ timeout: 30000 });
  await page.evaluate(() => (window.__e2eDocument = true)); // detects full reloads later
}

/** In-page navigation, the way YouTube's own links do it (no page reload). */
export async function spaNavigate(page, videoId) {
  await page.evaluate(
    (v) =>
      document.querySelector("ytd-app").dispatchEvent(
        new CustomEvent("yt-navigate", {
          bubbles: true,
          composed: true,
          detail: { endpoint: { commandMetadata: { webCommandMetadata: { url: `/watch?v=${v}`, webPageType: "WEB_PAGE_TYPE_WATCH", rootVe: 3832 } }, watchEndpoint: { videoId: v } } },
        }),
      ),
    videoId,
  );
  await page.waitForFunction((v) => location.href.includes(v), videoId, { timeout: 30000 });
  await page.waitForTimeout(3000);
  return page.evaluate(() => window.__e2eDocument === true);
}

export function panel(page) {
  const root = page.locator("#tldw-panel");
  return {
    root,
    button: root.locator("header button.primary"),
    status: root.locator(".status"),
    summary: root.locator(".summary"),
    meta: root.locator(".meta"),
  };
}

export async function cachedTranscripts(sw) {
  return sw.evaluate(async () => {
    const all = await chrome.storage.local.get(null);
    return Object.entries(all)
      .filter(([k]) => k.startsWith("tx:"))
      .map(([k, v]) => ({ videoId: k.slice(3), segments: v.segments }));
  });
}
