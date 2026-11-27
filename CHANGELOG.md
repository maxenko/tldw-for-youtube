# Changelog

Versioning: a patch bump (0.1.0 → 0.1.1) for every fix or tweak, a minor bump
(0.1.0 → 0.2.0) for every new feature. See CLAUDE.md.

## 0.2.0 (2026-11-27)

- **Verify claims:** fact-checks the video's claims (Accurate, Misleading, False,
  Unsupported, Can't verify), with web search and a list of cited sources. Its own editable
  prompt; web search can be turned off in settings. Cached per video like summaries.
- An accuracy card above each fact-check: the share of claims that hold up (e.g. "68%
  accurate, 32% inaccurate"), a bar and counts per verdict. Green only when every claim
  checked is accurate, amber from 70%, red below.
- **Copy transcript:** copies the video's timestamped transcript, with its title and link.
- The panel's actions are now a row of icon buttons, each labelled for screen readers and
  with a tooltip. Regenerate moved under the result, next to Copy.
- Links in results open in a new tab.

## 0.1.1 (2026-11-26)

- Space below the TL;DW panel so it no longer sits flush against the content under it.
- Marketing copy and store images no longer mention "Cliffs Notes".

## 0.1.0 (2026-11-26)

First public release.

- TL;DW panel on YouTube watch pages: summarize the video on request, streamed as it is written.
- Reads the transcript from the open tab (no background browser), including long videos.
- Summaries cached per video and prompt, transcripts per video; reopening is free.
- Clickable `[m:ss]` timestamps that jump the video.
- Settings: Anthropic API key with a test button, model (Opus 5.5, Sonnet 5.5, Haiku 5.5,
  Fable 5.2 or any id), effort, an editable prompt with a genre-aware default.
- Light and dark themes that follow YouTube's.
