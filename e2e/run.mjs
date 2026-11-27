// End-to-end check of the built extension against LIVE YouTube, with Claude mocked (no key,
// no cost). Run after `npm run build`:  npm run e2e   (see lib.mjs for CHROMIUM / THEME)
// Exits non-zero on the first failed check. Screenshots land in e2e/out/.
import path from "node:path";
import fs from "node:fs";
import { cachedTranscripts, E2E_SOURCE, launch, log, mockClaude, openVideo, panel, setSettings, spaNavigate } from "./lib.mjs";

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
await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: "https://www.youtube.com" });
const calls = await mockClaude(ctx, (body) => {
  const title = /<title>(.*)<\/title>/.exec(body.messages[0].content)?.[1] ?? "?";
  if (body.tools) {
    // The first fact-check finds a problem; a regenerated one finds none.
    const earlier = calls.filter((c) => c.body.tools).length;
    return earlier > 1
      ? `Holds up.\n\n- **Accurate**: first claim [0:05]\n- **Accurate**: second claim [0:43]`
      : `Mostly reliable.\n\n- **Accurate**: first claim [0:05]\n- **Misleading**: second claim [0:43]`;
  }
  return `One-line summary of **${title}**.\n\n## Key takeaways\n- First point [0:05]\n- Second point with \`code\` [0:43]\n  - nested detail\n- Third point [1:10]`;
});
await setSettings(sw);
const ui = panel(page);

/** Clicks an action button and waits for its finished result. */
async function generate(button) {
  await button.click();
  await ui.copy.waitFor({ timeout: 120000 });
}
const summarize = () => generate(ui.summarize);
const pressed = async (b) => (await b.getAttribute("aria-pressed")) === "true";
const sourceLinks = () => ui.summary.locator(`a[href="${E2E_SOURCE.url}"]`);

try {
  // 1. Summarize a long video.
  await openVideo(page, VIDEO_LONG);
  check("panel shows the intro on a fresh video", /Summarize for the key takeaways/.test(await ui.summary.textContent()) && (await ui.summarize.isEnabled()));
  const labels = await ui.headerButtons.evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label") ?? ""));
  check("opening a video sends nothing", calls.length === 0 && calls.modelListRequests === 0);
  check("every icon button has a label", labels.length >= 5 && labels.every((l) => l.length > 3), labels.join(" | "));
  await page.waitForTimeout(2000);
  let t0 = Date.now();
  await summarize();
  check("summary arrives", true, `${((Date.now() - t0) / 1000).toFixed(1)} s`);
  check("timestamps are buttons", (await ui.summary.locator("button.ts").count()) === 3);
  check("Summarize shows as the active result", (await pressed(ui.summarize)) && !(await pressed(ui.verify)));
  check("Stop is hidden once done", !(await ui.root.locator('header button[data-action="stop"]').isVisible()));
  const theme = await ui.root.evaluate((h) => ({ theme: h.dataset.theme, fg: getComputedStyle(h.shadowRoot.querySelector(".card")).color }));
  check("panel follows YouTube's theme", theme.theme === (process.env.THEME === "light" ? "light" : "dark"), JSON.stringify(theme));

  const sent = calls[0]?.body;
  check("one API call", calls.length === 1);
  check("request: model, effort, fallbacks, streaming", sent.model === "claude-sonnet-5-5" && sent.output_config?.effort === "medium" && sent.fallbacks === "default" && sent.stream === true);
  check("request carries title and timestamped transcript", /<title>.+<\/title>/.test(sent.messages[0].content) && /\[0:0\d\] \S/.test(sent.messages[0].content));

  const long = (await cachedTranscripts(sw)).find((t) => t.videoId === VIDEO_LONG);
  check("whole transcript read", !!long && long.segments.length > 300 && long.segments.at(-1).t.startsWith("59:"), `${long?.segments.length} segments, last ${long?.segments.at(-1).t}`);
  // YouTube sometimes opens a sponsored panel (engagement-panel-ads) on its own; only the
  // panels we opened count.
  const openPanels = await page.evaluate(() =>
    [...document.querySelectorAll('ytd-engagement-panel-section-list-renderer[visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"]:not([target-id="engagement-panel-ads"])')].map(
      (p) => `${p.getAttribute("target-id") || "(no id)"}: ${(p.querySelector("#title-text, #header")?.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40)}`,
    ),
  );
  check("YouTube's transcript panel closed again", openPanels.length === 0, openPanels.join("; "));

  await ui.summary.locator("button.ts").nth(1).click();
  await page.waitForTimeout(500);
  const time = await page.evaluate(() => document.querySelector("video")?.currentTime ?? -1);
  check("clicking [0:43] seeks the video", Math.abs(time - 43) < 2, `${time.toFixed(1)} s`);

  // Verify claims: its own request, with web search, and the cited sources listed.
  await generate(ui.verify);
  const checkReq = calls[1]?.body;
  check("fact-check makes its own API call", calls.length === 2);
  check(
    "fact-check request: web search tool, fact-check system prompt",
    checkReq?.tools?.[0]?.type === "web_search_20260209" && /fact-check/i.test(JSON.stringify(checkReq.system)),
  );
  check("cited sources are listed as links", (await sourceLinks().count()) === 1 && (await sourceLinks().textContent()) === E2E_SOURCE.title);
  check("Verify claims shows as the active result", (await pressed(ui.verify)) && !(await pressed(ui.summarize)));
  check("fact-check card names model and web search", /Fact-check by Sonnet 5.5 · web search/.test(await ui.runCard.textContent()));
  const score = ui.root.locator(".score");
  const scoreText = await score.textContent();
  check(
    "accuracy card scores the claims",
    /50%\s*accurate/.test(scoreText) && /50% inaccurate/.test(scoreText) && /2 claims checked/.test(scoreText) && (await score.getAttribute("class")).includes("band-poor"),
    scoreText,
  );
  await ui.root.screenshot({ path: path.join(outDir, "fact-check.png") });

  // Regenerate the fact-check: a new request, and a fully accurate video shows green.
  await ui.regenerate.click();
  await page.waitForFunction(() => document.querySelector("#tldw-panel").shadowRoot.querySelector(".score.band-good"), null, { timeout: 60000 });
  await ui.copy.waitFor({ timeout: 60000 });
  check("Regenerate makes a new fact-check", calls.length === 3);
  const green = await score.evaluate((c) => getComputedStyle(c.querySelector(".score-word")).backgroundColor);
  check("100% accurate shows a green label", /100%\s*accurate/.test(await score.textContent()) && green === "rgb(91, 185, 116)", green);
  await ui.root.screenshot({ path: path.join(outDir, "fact-check-100.png") });

  await ui.summarize.click();
  await page.waitForTimeout(300);
  check("switching back to the summary is free", calls.length === 3 && /Key takeaways/.test(await ui.summary.textContent()) && (await pressed(ui.summarize)));

  // Copy transcript: the cached transcript, with the title and a link, no API call.
  await ui.copyTranscript.click();
  await page.waitForTimeout(500);
  const clip = await page.evaluate(() => navigator.clipboard.readText()).catch((e) => `error: ${e.message}`);
  check(
    "Copy transcript copies the timestamped transcript",
    clip.includes(`watch?v=${VIDEO_LONG}`) && /\n\[0:0\d\] \S/.test(clip) && /^\[5\d:\d\d\] \S/.test(clip.trim().split("\n").at(-1)),
    `${clip.length} chars, first line "${clip.split("\n")[0].slice(0, 40)}", last block ${/^\[[\d:]+\]/.exec(clip.trim().split("\n").at(-1))?.[0]}`,
  );
  check("copying the transcript costs nothing", calls.length === 3);

  // 2. Reload: both results cached, no API call.
  await page.reload({ waitUntil: "domcontentloaded" });
  await ui.copy.waitFor({ timeout: 30000 });
  check("reload shows the cached summary", (await ui.runCard.textContent()).includes("Cached") && calls.length === 3);
  check("run card offers Re-run", await ui.regenerate.isVisible());
  await ui.verify.click();
  await page.waitForTimeout(300);
  check("reload keeps the cached fact-check", calls.length === 3 && (await sourceLinks().count()) === 1);

  // Switch model on the run card and run the summary again with it.
  await ui.summarize.click();
  await page.waitForTimeout(300);
  check("run card names the summary's model", /Summary by Sonnet 5\.5/.test(await ui.runCard.textContent()));
  const choices = await ui.modelSelect.evaluate((s) => [...s.options].map((o) => o.textContent));
  check("model menu lists the newest of each line, from the API", choices.join(",") === "Haiku 5.5,Sonnet 5.5,Opus 5.5,Fable 5.2", choices.join(", "));
  await ui.modelSelect.selectOption("claude-opus-5-5");
  await page.waitForTimeout(300);
  check("picking a model alone costs nothing", calls.length === 3);
  await ui.regenerate.click();
  await page.waitForFunction(() => /Summary by Opus 5\.5/.test(document.querySelector("#tldw-panel").shadowRoot.querySelector(".runcard").textContent), null, { timeout: 60000 });
  const saved = await sw.evaluate(async () => (await chrome.storage.local.get("settings")).settings.anthropic.model);
  check("Re-run uses the chosen model and keeps it", calls.length === 4 && calls[3].body.model === "claude-opus-5-5" && saved === "claude-opus-5-5", saved);
  await page.evaluate(() => (window.__e2eDocument = true));

  // 3. In-page navigation to a video without captions.
  check("in-page navigation (no reload)", await spaNavigate(page, VIDEO_NO_CAPTIONS));
  t0 = Date.now();
  await ui.summarize.click();
  await page.waitForFunction(() => /No transcript/.test(document.querySelector("#tldw-panel").shadowRoot.querySelector(".status").textContent), null, { timeout: 60000 });
  check("no-captions video says so, without an API call", calls.length === 4, `${((Date.now() - t0) / 1000).toFixed(1)} s`);

  // 4. In-page navigation to another captioned video, then summarize it.
  await spaNavigate(page, VIDEO_SHORT);
  check("new video shows the intro", /Summarize for the key takeaways/.test(await ui.summary.textContent()) && !(await pressed(ui.verify)));
  check("intro offers the model menu, on the model last used", (await ui.modelSelect.inputValue()) === "claude-opus-5-5");
  await summarize();
  const short = (await cachedTranscripts(sw)).find((t) => t.videoId === VIDEO_SHORT);
  check("second transcript is that video's", !!short && short.segments.at(-1).t.startsWith("15:"), `last ${short?.segments.at(-1).t}`);
  check("second request names the right video", calls.at(-1).body.messages[0].content.includes("Stanford"));
  await ui.root.screenshot({ path: path.join(outDir, "panel.png") });

  // 5. Back to the first video in-page: cached.
  await spaNavigate(page, VIDEO_LONG);
  await ui.copy.waitFor({ timeout: 20000 });
  check("going back shows the cached summary", (await ui.runCard.textContent()).includes("Cached") && calls.length === 5);

  // 6. Settings page.
  const opt = await ctx.newPage();
  await opt.goto(sw.url().replace("background.js", "options.html"));
  await opt.waitForTimeout(800);
  const stats = await opt.locator("#cacheStats").textContent();
  check("settings page shows cache stats", stats.startsWith("2 summaries, 1 fact-check and 2 transcripts"), stats);
  await opt.screenshot({ path: path.join(outDir, "options.png"), fullPage: true });
} catch (e) {
  failures++;
  log("FAIL  unexpected error:", e.message, "| panel status:", await ui.status.textContent().catch(() => "?"));
} finally {
  await ctx.close();
}

log(failures ? `${failures} check(s) failed` : "all checks passed");
process.exit(failures ? 1 : 0);
