# Privacy policy: TL;DW for YouTube

_Last updated: 27 November 2026_

TL;DW for YouTube ("the extension") summarizes and fact-checks YouTube videos from their
transcripts using an AI model you choose, with your own API key. It has no server of its own
and collects nothing for its developer.

## What the extension handles, and where it goes

| Data | Where it is stored | Where it is sent |
|---|---|---|
| Your API key (e.g. Anthropic) | In your browser only (`chrome.storage.local`, not synced) | Only to the provider it belongs to (`api.anthropic.com`), to authenticate your requests, including fetching the list of models it can use |
| Your settings (model, prompts, web search on or off) | In your browser only | The relevant prompt is sent to the provider with each summary or fact-check you request |
| Video transcript, title and channel name | Cached in your browser | Sent to the provider **only when you click Summarize or Verify claims** on that video |
| Generated summaries and fact-checks | Cached in your browser | Nowhere |
| Copied transcripts | Your clipboard, when you click Copy transcript | Nowhere |

- Nothing is sent anywhere until you click **Summarize** or **Verify claims**. Browsing
  YouTube with the extension installed sends nothing, and **Copy transcript** sends nothing.
- The extension reads only YouTube watch pages, and only to show its panel and, when you
  ask, to read that video's transcript.
- There is no analytics, telemetry, advertising or tracking, and no data is sold or shared
  with anyone other than the AI provider you configured.
- The developer never receives your key, your transcripts, your summaries or your
  fact-checks.

## The AI provider

When you request a summary or a fact-check, the transcript, video title, channel name and
your prompt are sent to the provider you configured, under your own account. How that
provider handles the data is governed by its terms and privacy policy; for Anthropic see
<https://www.anthropic.com/legal/privacy> and the commercial terms that apply to API keys.

**Web search.** When web search is on for fact-checks (the default; it can be turned off in
settings), the model may search the web about claims made in the video. Those searches are
run by Anthropic as part of your API request, under Anthropic's terms; the extension itself
contacts no search engine.

## Deleting your data

Open the extension's settings and click **Clear cached summaries, fact-checks and
transcripts**, delete the API key field and save, or uninstall the extension, which removes
everything it stored.

## Contact

Questions or concerns: open an issue at <https://github.com/maxenko/tldw-for-youtube/issues>.
