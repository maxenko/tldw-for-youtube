// End-to-end check of the built extension against LIVE YouTube, with Claude mocked (no key,
// no cost). Run after `npm run build`:  npm run e2e   (see lib.mjs for CHROMIUM / THEME)
// Exits non-zero on the first failed check. Screenshots land in e2e/out/.
import path from "node:path";
import fs from "node:fs";
import { cachedTranscripts, launch, log, mockClaude, openVideo, panel, setSettings, spaNavigate } from "./lib.mjs";

const VIDEO_LONG = "qRx17d0TWAk"; // ~1 h, captions
const VIDEO_NO_CAPTIONS = "IkCg7ArEPCQ";
const VIDEO_SHORT = "UF8uR6Z6KLc"; // Steve Jobs, Stanford 2005: ~15 min, captions

const outDir = path.resolve("e2e/out");
fs.mkdirSync(outDir, { recursive: true });

let failures = 0;
function check(name, ok, detail = "") {
  log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failures++;
}

const { ctx, sw, page } = await launch({ outDir });
const calls = await mockClaude(ctx, (body) => {
  const title = /<title>(.*)<\/title>/.exec(body.messages[0].content)?.[1] ?? "?";
  return `One-line summary of **${title}**.\n\n## Key takeaways\n- First point [0:05]\n- Second point with \`code\` [0:43]\n  - nested detail\n- Third point [1:10]`;
});
await setSettings(sw);
const ui = panel(page);

async function summarize() {
  await ui.button.click();
  await ui.meta.locator("button").waitFor({ timeout: 120000 });
}

try {
  // 1. Summarize a long video.
  await openVideo(page, VIDEO_LONG);
  check("panel shows Summarize on a fresh video", (await ui.button.textContent()) === "Summarize");
  await page.waitForTimeout(2000);
  let t0 = Date.now();
  await summarize();
  check("summary arrives", true, `${((Date.now() - t0) / 1000).toFixed(1)} s`);
  check("timestamps are buttons", (await ui.summary.locator("button.ts").count()) === 3);
  const theme = await ui.root.evaluate((h) => ({ theme: h.dataset.theme, fg: getComputedStyle(h.shadowRoot.querySelector(".card")).color }));
  check("panel follows YouTube's theme", theme.theme === (process.env.THEME === "light" ? "light" : "dark"), JSON.stringify(theme));

  const sent = calls[0]?.body;
  check("one API call", calls.length === 1);
  check("request: model, effort, fallbacks, streaming", sent.model === "claude-opus-5-5" && sent.output_config?.effort === "medium" && sent.fallbacks === "default" && sent.stream === true);
  check("request carries title and timestamped transcript", /<title>.+<\/title>/.test(sent.messages[0].content) && /\[0:0\d\] \S/.test(sent.messages[0].content));

  const long = (await cachedTranscripts(sw)).find((t) => t.videoId === VIDEO_LONG);
  check("whole transcript read", !!long && long.segments.length > 300 && long.segments.at(-1).t.startsWith("59:"), `${long?.segments.length} segments, last ${long?.segments.at(-1).t}`);
  const openPanels = await page.evaluate(() => document.querySelectorAll('ytd-engagement-panel-section-list-renderer[visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"]').length);
  check("YouTube's transcript panel closed again", openPanels === 0);

  await ui.summary.locator("button.ts").nth(1).click();
  await page.waitForTimeout(500);
  const time = await page.evaluate(() => document.querySelector("video")?.currentTime ?? -1);
  check("clicking [0:43] seeks the video", Math.abs(time - 43) < 2, `${time.toFixed(1)} s`);

  // 2. Reload: cached, no API call.
  await page.reload({ waitUntil: "domcontentloaded" });
  await ui.meta.locator("button").waitFor({ timeout: 30000 });
  check("reload shows the cached summary", (await ui.meta.textContent()).startsWith("Cached") && calls.length === 1);
  check("button offers Regenerate", (await ui.button.textContent()) === "Regenerate");
  await page.evaluate(() => (window.__e2eDocument = true));

  // 3. In-page navigation to a video without captions.
  check("in-page navigation (no reload)", await spaNavigate(page, VIDEO_NO_CAPTIONS));
  t0 = Date.now();
  await ui.button.click();
  await page.waitForFunction(() => /No transcript/.test(document.querySelector("#tldw-panel").shadowRoot.querySelector(".status").textContent), null, { timeout: 60000 });
  check("no-captions video says so, without an API call", calls.length === 1, `${((Date.now() - t0) / 1000).toFixed(1)} s`);

  // 4. In-page navigation to another captioned video, then summarize it.
  await spaNavigate(page, VIDEO_SHORT);
  check("new video shows Summarize", (await ui.button.textContent()) === "Summarize");
  await summarize();
  const short = (await cachedTranscripts(sw)).find((t) => t.videoId === VIDEO_SHORT);
  check("second transcript is that video's", !!short && short.segments.at(-1).t.startsWith("15:"), `last ${short?.segments.at(-1).t}`);
  check("second request names the right video", calls.at(-1).body.messages[0].content.includes("Stanford"));
  await ui.root.screenshot({ path: path.join(outDir, "panel.png") });

  // 5. Back to the first video in-page: cached.
  await spaNavigate(page, VIDEO_LONG);
  await ui.meta.locator("button").waitFor({ timeout: 20000 });
  check("going back shows the cached summary", (await ui.meta.textContent()).startsWith("Cached") && calls.length === 2);

  // 6. Settings page.
  const opt = await ctx.newPage();
  await opt.goto(sw.url().replace("background.js", "options.html"));
  await opt.waitForTimeout(800);
  const stats = await opt.locator("#cacheStats").textContent();
  check("settings page shows cache stats", stats.startsWith("2 summaries and 2 transcripts"), stats);
  await opt.screenshot({ path: path.join(outDir, "options.png"), fullPage: true });
} catch (e) {
  failures++;
  log("FAIL  unexpected error:", e.message, "| panel status:", await ui.status.textContent().catch(() => "?"));
} finally {
  await ctx.close();
}

log(failures ? `${failures} check(s) failed` : "all checks passed");
process.exit(failures ? 1 : 0);
