# Publishing to the Chrome Web Store

The Chrome Web Store is also where Brave installs extensions from, so one listing covers
Chrome, Brave, Edge (which can install Chrome Web Store extensions) and other Chromium
browsers. Everything the submission form asks for is below, ready to paste.

## One-time setup

1. Sign in at <https://chrome.google.com/webstore/devconsole> with the Google account that
   should own the listing, and pay the one-time $5 developer registration fee.
2. Under **Account**, verify a contact email (required before publishing).

## Each release

1. Bump the version (see CLAUDE.md), push the tag, and download
   `tldw-for-youtube-X.Y.Z.zip` from the GitHub release (or run `npm run package` and use
   `release/tldw-for-youtube-X.Y.Z.zip`).
2. Developer console → the item → **Package** → **Upload new package** → choose the zip.
3. **Submit for review.** Reviews usually take a few days; host permissions on youtube.com
   tend to get a manual review.

The first submission also needs the listing below.

---

## Store listing

**Name** (from the manifest): TL;DW for YouTube

**Summary** (132 characters max, from the manifest):
Too long; didn't watch. Summarize any YouTube video from its transcript with Claude, using your own prompt and API key.

**Category:** Productivity. **Language:** English.

**Description:**

```
TL;DW (too long; didn't watch) gives you the takeaways of any YouTube video, in a minute.

Open a video, click Summarize in the TL;DW panel, and read the takeaways in a minute instead of watching for an hour. Each point links to its moment in the video: click the timestamp and the video jumps there.

• Summaries on request only. Nothing is read or sent until you click Summarize.
• Written to your prompt. The default adapts to the video: for a stock video it lists the tickers, theses, price targets and risks; for a tutorial, the steps; for a story, what happened and the lessons. Change it to anything you like.
• Cached. Reopening a video you've summarized shows the summary instantly, at no cost.
• Uses Claude by Anthropic with your own API key: you choose the model (Opus, Sonnet, Haiku) and pay Anthropic directly, typically a few cents per hour of video, under a cent with Haiku.
• Private by design. No account, no server, no tracking. Your key stays in your browser and goes only to Anthropic.
• Follows YouTube's light and dark themes.

You need an Anthropic API key: create one at platform.claude.com, choosing "Somewhere else — use an API key", and add a few dollars of credit. Videos without captions can't be summarized.

Open source: https://github.com/maxenko/tldw-for-youtube

TL;DW is an independent project, not affiliated with or endorsed by YouTube, Google or Anthropic.
```

**Graphics** (in `docs/store/`, regenerate with `npm run screenshots`):

| Field | File |
|---|---|
| Store icon (128×128) | `static/icons/128.png` |
| Screenshots (1280×800) | `panel-dark.png`, `panel-light.png`, `settings.png` |
| Small promo tile (440×280) | `promo-small.png` |

**Links:** Homepage `https://github.com/maxenko/tldw-for-youtube`; Support
`https://github.com/maxenko/tldw-for-youtube/issues`.

---

## Privacy practices tab

**Single purpose:**
Summarizes the YouTube video the user is watching, on request, by sending its transcript to the AI provider the user configured with their own API key.

**Permission justifications:**

| Permission | Justification |
|---|---|
| `storage` | Stores the user's settings (API key, model, prompt) and caches transcripts and summaries locally, so reopening a summarized video needs no new request. |
| `unlimitedStorage` | The cache keeps up to 300 transcripts and 2000 summaries; long transcripts can exceed the default 10 MB local storage quota. The data never leaves the device. |
| Host `https://www.youtube.com/*` | Shows the summary panel on YouTube watch pages and, when the user clicks Summarize, reads that video's transcript from the page. |
| Host `https://api.anthropic.com/*` | Sends the transcript and the user's prompt to Anthropic's API, with the user's own API key, to generate the summary the user asked for. |

**Remote code:** No, I am not using remote code. (All JavaScript ships in the package; the
extension makes plain API requests and executes nothing it downloads.)

**Data usage:** tick these and only these:

- **Authentication information**: the user's API key, stored locally and sent only to the
  provider it belongs to.
- **Website content**: the transcript, title and channel of a video the user asks to
  summarize, sent to the user's AI provider.

Then certify all three statements: data is not sold to third parties; not used or
transferred for purposes unrelated to the single purpose; not used or transferred to
determine creditworthiness or for lending.

**Privacy policy URL:**
`https://github.com/maxenko/tldw-for-youtube/blob/main/PRIVACY.md`
