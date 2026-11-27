# TL;DW for YouTube

**Too long; didn't watch.** A Brave / Chrome extension that gives you the takeaways of any
YouTube video in a minute. Click **Summarize** next to the video and Claude writes them to
your own prompt. Every point links to its moment in the video.

![The TL;DW panel next to a YouTube video](docs/store/panel-dark.png)

- **On request only.** Nothing is read or sent until you click Summarize or Verify claims.
- **Written to your prompt.** The default adapts to the kind of video: for a stock video you
  get the tickers, theses, price targets and risks; for a tutorial, the steps; for a story,
  what happened and the lessons. Change it to anything.
- **Verify claims.** A fact-check of what the video says: each claim that matters rated
  Accurate, Misleading, False, Unsupported or Can't verify, with the reason and the sources
  Claude found on the web. A card on top scores the video ("68% accurate"), green only when
  every claim holds up. Web search can be turned off to save money.
- **Copy transcript.** The whole timestamped transcript to your clipboard, free.
- **Cached.** Reopening a video you've summarized or fact-checked shows it instantly, for free.
- **Clickable timestamps.** `[12:34]` in a summary jumps the video there.
- **Your key, your browser.** No account, no server, no tracking. The API key stays in your
  browser and goes only to Anthropic ([privacy policy](PRIVACY.md)).

## Install

**Chrome Web Store:** coming soon. That will be the one-click install, for Chrome, Brave and
Edge.

**From a release (no build tools needed):**

1. Download `tldw-for-youtube-X.Y.Z.zip` from the
   [latest release](https://github.com/maxenko/tldw-for-youtube/releases/latest) and unzip it
   into a folder you'll keep.
2. Open `brave://extensions` (or `chrome://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and choose the unzipped folder.

The settings page opens by itself. Paste an Anthropic API key and press **Test**.

### Getting an API key

1. Go to [platform.claude.com/settings/keys](https://platform.claude.com/settings/keys) and
   sign in or create an account. (A Claude.ai chat subscription doesn't include API usage.)
2. When asked where your code runs, choose **Somewhere else — use an API key**.
3. Add a few dollars of credit under **Settings → Billing**.

A summary of a one-hour video costs about $0.04 with Claude Sonnet 5.5 (the default), about
twice that with Opus 5.5, under a cent with Haiku 5.5.

## Use

Open any YouTube video. The **TL;DW** card sits at the top of the right-hand column, above the
recommendations (in a narrow window or theater mode, it's below the video). Its buttons
(hover one to see what it does):

| Button | What it does | Cost |
|---|---|---|
| Summarize (page icon) | The key takeaways, written to your summary prompt | One request |
| Verify claims (checklist icon) | A fact-check of the video's claims, with sources | One request plus up to 8 web searches; several times a summary |
| Copy transcript (copy icon) | Copies the timestamped transcript | Free |
| Settings (gear) | API key, model, effort, both prompts, web search on or off | |

Once a video has a summary and a fact-check, their buttons switch between them for free.
Each result starts with a card naming the model that wrote it; pick another model there and
click **Re-run** to write it again with that one (which also becomes your default). The
model list comes from Anthropic with your key, so new models appear on their own. Videos
without captions can't be summarized; the panel says so.

## How it works

```
youtube.com tab                                    extension
┌──────────────────────────────────────────┐       ┌────────────────────────────┐
│ bridge.js  (page's JS world)             │       │ background.js (service     │
│   opens the transcript panel, reads the  │       │ worker)                    │
│   segments, closes the panel again       │       │   cache (storage.local)    │
│        ▲ window.postMessage              │       │   provider → Claude API    │
│ content.js (isolated world)              │◄─────►│   (streaming)              │
│   the TL;DW panel (shadow DOM)           │ port  └────────────────────────────┘
└──────────────────────────────────────────┘
```

YouTube serves transcripts only to requests carrying a BotGuard token that its own page
JavaScript creates, so no plain HTTP request can fetch one. The extension instead has your
open tab show its transcript panel (as clicking **Show transcript** would), reads the
segments, and closes the panel again. The transcript is joined into ~30-second `[m:ss]`
blocks and sent, with your prompt, to Claude.

| Path | What's there |
|---|---|
| `src/page/bridge.ts` | Transcript reading, in the page's JavaScript world |
| `src/content/` | The panel, in-page navigation, timestamp seeking |
| `src/background/` | Shared in-flight jobs (two tabs, one request), the cache with LRU eviction |
| `src/providers/` | The LLM seam: Anthropic today |
| `src/shared/` | Settings, prompt, Markdown renderer, transcript formatting |

### Adding another LLM (OpenAI, a local Ollama / LM Studio server, …)

1. Implement `Provider` (`src/providers/types.ts`): `summarize()` streams text through
   `onText`, and errors map onto `ProviderError` codes.
2. Register it in `src/providers/index.ts`, and add its settings to `src/shared/settings.ts`
   (and `normalizeSettings`).
3. Add its fields to `static/options.html` / `src/options/index.ts`, and its API host to
   `host_permissions` in `static/manifest.json` (e.g. `http://localhost:11434/*` for Ollama).

## Development

Node 22 or later.

```
npm install
npm run build        # dist/ (load it unpacked); npm run watch rebuilds on change
```

| Command | What it does |
|---|---|
| `npm run check` | Typecheck, unit tests, build |
| `npm run e2e` | Loads `dist/` into Chromium against **live YouTube** with Claude mocked (no key, no cost): summarize, caching, a video without captions, in-page navigation, timestamp seeking, theme |
| `npm run package` | Builds and zips `release/tldw-for-youtube-X.Y.Z.zip` |
| `npm run screenshots` | Regenerates the store images in `docs/store/` |

`npm run e2e` and `npm run screenshots` need a Chromium that still accepts
`--load-extension` (branded Chrome 137+ doesn't): run `npx playwright-core install chromium`
once, or set `CHROMIUM` to a `chrome.exe` from Chrome for Testing.

### Versioning and releases

Every change that ships bumps the version: `npm version patch` for fixes and tweaks
(0.1.0 → 0.1.1), `npm version minor` for new features (0.1.1 → 0.2.0). Then
`git push --follow-tags`: the release workflow builds, tests, and attaches the zip to a GitHub
release. Store submission steps and listing copy are in [docs/STORE.md](docs/STORE.md).

## License

[MIT](LICENSE). TL;DW is an independent project, not affiliated with or endorsed by YouTube,
Google or Anthropic.
