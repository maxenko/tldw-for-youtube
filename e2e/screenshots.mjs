// Chrome Web Store / README images (1280x800) made from the real extension on live YouTube.
// The panel is captured at 2x and placed on a branded background with a caption: the test
// browser can't decode YouTube's video, so a full-page shot would show an empty player.
// The summary is e2e/screenshot-summary.md, streamed through the mocked API; it was written
// from the video's actual transcript, so the screenshot shows what the extension produces.
//   npm run screenshots                 -> docs/store/*.png
//   node e2e/screenshots.mjs --dump     prints the video's transcript (to rewrite the summary)
import fs from "node:fs";
import path from "node:path";
import { cachedTranscripts, launch, log, mockClaude, openVideo, panel, setSettings } from "./lib.mjs";

const VIDEO = "UF8uR6Z6KLc"; // Steve Jobs' 2005 Stanford commencement address
const outDir = path.resolve("docs/store");
const workDir = path.resolve("e2e/out");
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(workDir, { recursive: true });
const summaryMd = fs.readFileSync("e2e/screenshot-summary.md", "utf8");
const dump = process.argv.includes("--dump");

const SHOTS = {
  dark: { title: "The takeaways of any YouTube video, in a minute", sub: "Click Summarize and Claude writes them to your own prompt: tickers and targets for a stock video, steps for a tutorial." },
  light: { title: "Every point links to its moment", sub: "Click a timestamp to jump the video there. Summaries are cached, so going back is free." },
};

/** Places a panel capture on a 1280x800 branded card with a caption. */
async function compose(ctx, panelPng, { title, sub }, theme, file) {
  const img = `data:image/png;base64,${fs.readFileSync(panelPng).toString("base64")}`;
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  const bg = theme === "dark" ? "linear-gradient(135deg,#2a1b6e 0%,#120c2e 100%)" : "linear-gradient(135deg,#efeaff 0%,#d9cffd 100%)";
  const fg = theme === "dark" ? "#fff" : "#1b1240";
  await page.setContent(`<!doctype html><html><body style="margin:0;width:1280px;height:800px;background:${bg};font-family:Roboto,Arial,sans-serif;color:${fg};display:flex;align-items:center;gap:64px;padding:0 72px;box-sizing:border-box;overflow:hidden">
    <div style="flex:1">
      <div style="font-size:20px;font-weight:600;letter-spacing:.04em;opacity:.75;margin-bottom:18px">TL;DW for YouTube</div>
      <div style="font-size:46px;font-weight:700;line-height:1.15;margin-bottom:22px">${title}</div>
      <div style="font-size:22px;line-height:1.45;opacity:.85">${sub}</div>
    </div>
    <img src="${img}" style="height:700px;border-radius:16px;box-shadow:0 24px 60px rgba(0,0,0,.35)">
  </body></html>`);
  await page.waitForTimeout(300);
  await page.screenshot({ path: file, scale: "css" });
  await page.close();
  log("wrote", path.relative(process.cwd(), file));
}

for (const theme of dump ? ["dark"] : ["dark", "light"]) {
  const { ctx, sw, page } = await launch({ outDir: workDir, width: 1280, height: 1000, theme, scale: 2 });
  await mockClaude(ctx, () => summaryMd);
  await setSettings(sw, { prompt: "" }); // empty = the default prompt
  await openVideo(page, VIDEO);
  const ui = panel(page);
  await page.waitForTimeout(2500);
  await ui.button.click();
  await ui.meta.locator("button").waitFor({ timeout: 120000 });

  if (dump) {
    const t = (await cachedTranscripts(sw)).find((x) => x.videoId === VIDEO);
    console.log(t.segments.map((s) => `[${s.t}] ${s.text}`).join("\n"));
    await ctx.close();
    break;
  }

  // Reload so the summary shows from its first line, as it does when reopened from cache.
  await page.reload({ waitUntil: "domcontentloaded" });
  await ui.meta.locator("button").waitFor({ timeout: 30000 });
  await page.mouse.move(0, 999);
  await page.waitForTimeout(800);
  const raw = path.join(workDir, `panel-${theme}-raw.png`);
  await ui.root.screenshot({ path: raw, omitBackground: true });
  await compose(ctx, raw, SHOTS[theme], theme, path.join(outDir, `panel-${theme}.png`));

  if (theme === "dark") {
    const opt = await ctx.newPage();
    await opt.setViewportSize({ width: 1280, height: 800 });
    await opt.goto(sw.url().replace("background.js", "options.html"));
    await opt.waitForTimeout(800);
    await opt.screenshot({ path: path.join(outDir, "settings.png"), scale: "css" });
    log("wrote docs/store/settings.png");

    // The store's small promo tile (440x280).
    const icon = `data:image/png;base64,${fs.readFileSync("static/icons/128.png").toString("base64")}`;
    await opt.setViewportSize({ width: 440, height: 280 });
    await opt.setContent(`<!doctype html><html><body style="margin:0;width:440px;height:280px;background:linear-gradient(135deg,#2a1b6e,#120c2e);font-family:Roboto,Arial,sans-serif;color:#fff;display:flex;align-items:center;gap:20px;padding:0 34px;box-sizing:border-box">
      <img src="${icon}" style="width:112px;height:112px">
      <div><div style="font-size:40px;font-weight:700">TL;DW</div><div style="font-size:16px;opacity:.85;margin-top:4px">Summaries of YouTube videos,<br>on request, with Claude</div></div>
    </body></html>`);
    await opt.screenshot({ path: path.join(outDir, "promo-small.png"), scale: "css" });
    log("wrote docs/store/promo-small.png");
  }
  await ctx.close();
}
