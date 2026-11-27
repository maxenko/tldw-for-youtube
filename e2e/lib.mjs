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
        settings: { provider: "anthropic", prompt: "Give me the essential takeaways", anthropic: { apiKey: "sk-ant-test", model: "claude-sonnet-5-5", effort: "medium" }, ...o },
      }),
    overrides,
  );
}

/** What the mocked models API lists: one of each line, plus an older Sonnet. */
const e2eModel = (id, display_name, line, created_at) => ({
  type: "model",
  id,
  display_name,
  line,
  created_at,
  lifecycle: "active",
  max_tokens: 128000,
  capabilities: { server_tools: { supported: true, web_search: { supported: true }, code_execution: { supported: true } }, effort: { supported: true } },
});
const E2E_MODELS_PAGE = {
  data: [
    e2eModel("claude-sonnet-5-5", "Claude Sonnet 5.5", "sonnet", "2026-10-01T00:00:00Z"),
    e2eModel("claude-opus-5-5", "Claude Opus 5.5", "opus", "2026-09-01T00:00:00Z"),
    e2eModel("claude-haiku-5-5", "Claude Haiku 5.5", "haiku", "2026-09-15T00:00:00Z"),
    e2eModel("claude-fable-5-2", "Claude Fable 5.2", "fable", "2026-08-01T00:00:00Z"),
    e2eModel("claude-sonnet-5", "Claude Sonnet 5", "sonnet", "2026-03-01T00:00:00Z"),
  ],
  has_more: false,
  first_id: "claude-sonnet-5-5",
  last_id: "claude-sonnet-5",
};

/** The web page the mocked web search finds and cites. */
export const E2E_SOURCE = { url: "https://example.org/e2e-source", title: "E2E source page" };

/** Serves a streamed Messages API reply. `reply(body)` returns the Markdown to stream. */
export async function mockClaude(ctx, reply) {
  const calls = [];
  calls.modelListRequests = 0;
  const ev = (name, data) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
  await ctx.route("https://api.anthropic.com/**", async (route) => {
    const req = route.request();
    // The models API (GET, free) is answered separately and not counted as a call.
    if (req.method() === "GET" && new URL(req.url()).pathname.startsWith("/v1/models")) {
      calls.modelListRequests++;
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(E2E_MODELS_PAGE) });
    }
    const body = req.postDataJSON();
    calls.push({ url: req.url(), headers: req.headers(), body });
    const text = reply(body);
    // A request that may search the web gets one search, its result, and a citation on the
    // text, the way the API streams them.
    const search = (body.tools ?? []).some((t) => t.name === "web_search");
    const at = search ? 2 : 0;
    const stream =
      ev("message_start", {
        type: "message_start",
        message: { id: "msg_e2e", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } },
      }) +
      (search
        ? ev("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "server_tool_use", id: "srvtoolu_e2e", name: "web_search", input: {} } }) +
          ev("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify({ query: "e2e claim check" }) } }) +
          ev("content_block_stop", { type: "content_block_stop", index: 0 }) +
          ev("content_block_start", {
            type: "content_block_start",
            index: 1,
            content_block: { type: "web_search_tool_result", tool_use_id: "srvtoolu_e2e", content: [{ type: "web_search_result", url: E2E_SOURCE.url, title: E2E_SOURCE.title, encrypted_content: "x", page_age: null }] },
          }) +
          ev("content_block_stop", { type: "content_block_stop", index: 1 })
        : "") +
      ev("content_block_start", { type: "content_block_start", index: at, content_block: { type: "text", text: "" } }) +
      text.match(/.{1,16}/gs).map((c) => ev("content_block_delta", { type: "content_block_delta", index: at, delta: { type: "text_delta", text: c } })).join("") +
      (search
        ? ev("content_block_delta", {
            type: "content_block_delta",
            index: at,
            delta: { type: "citations_delta", citation: { type: "web_search_result_location", url: E2E_SOURCE.url, title: E2E_SOURCE.title, cited_text: "x", encrypted_index: "x" } },
          })
        : "") +
      ev("content_block_stop", { type: "content_block_stop", index: at }) +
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
    summarize: root.locator('header button[data-action="summarize"]'),
    verify: root.locator('header button[data-action="verify"]'),
    copyTranscript: root.locator('header button[data-action="copy-transcript"]'),
    headerButtons: root.locator("header button"),
    status: root.locator(".status"),
    summary: root.locator(".summary"),
    runCard: root.locator(".runcard"),
    modelSelect: root.locator(".runcard select"),
    copy: root.locator('.runcard button[data-action="copy"]'),
    regenerate: root.locator('.runcard button[data-action="regenerate"]'),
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
