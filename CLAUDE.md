# TL;DW for YouTube: project rules (binding for any agent working here)

A Manifest V3 browser extension (Brave / Chrome) that summarizes YouTube videos from their
transcripts with Claude. TypeScript, bundled with esbuild; no framework. See README.md for the
architecture.

## Owner decisions (do not reverse without asking)

- **Summaries run only when the user clicks Summarize.** Never summarize automatically per
  video: it spends the user's money on videos they only glance at.
- **Results are cached** (per video and prompt; transcripts per video). Opening a summarized
  video again must not call the API.
- **No headless or background browser.** The extension reads the transcript from the user's
  own open tab; YouTube only serves transcripts to its own page JavaScript (BotGuard).
- **Provider seam.** Anthropic is the only provider today; others (OpenAI, local Ollama / LM
  Studio) come later through `src/providers/` (see README, "Adding another LLM").
- Name: **TL;DW for YouTube**. YouTube's brand rules allow "… for YouTube", not "YouTube …".

## Versioning: bump on every change that ships

The version lives only in `package.json`; the build copies it into the manifest. Stay on 0.x.

| Change | Bump | Example | Command |
|---|---|---|---|
| Fix, tweak, copy or style change (anything that isn't a new feature) | patch | 0.1.0 → 0.1.1 | `npm version patch` |
| New feature | minor | 0.1.1 → 0.2.0 | `npm version minor` |

`npm version` commits the bump and creates the `vX.Y.Z` tag; `git push --follow-tags` then
triggers `.github/workflows/release.yml`, which builds, tests and attaches the store zip to a
GitHub release. Add a line to CHANGELOG.md in the same change. Every Chrome Web Store upload
needs a higher version than the last one, which this rule guarantees.

## Before committing

- `npm run check` (typecheck, unit tests, build) must pass.
- After touching `src/page/bridge.ts`, `src/content/` or the manifest, run `npm run e2e`
  (live YouTube, Claude mocked; needs a Chromium that accepts `--load-extension`, see
  `e2e/lib.mjs`).
- If the panel's look changed, regenerate the store images with `npm run screenshots`.

## Things learned the hard way

- `ytd-app.resolveCommand` disappeared from YouTube in 2026-11; the "Show transcript" click
  path in `bridge.ts` is what runs now. The transcript then opens in an "In this video" panel
  that has no `target-id`; close panels by the set that was open before, not by id.
- YouTube renamed its CSS variables (`--yt-spec-*` → `--yt-sys-color-*`). The panel carries
  its own palette and reads only the `dark` attribute on `<html>`. Don't borrow YouTube's
  variables again.
- youtube.com enforces Trusted Types: never assign `innerHTML` in content scripts. The
  Markdown renderer builds DOM nodes.
- While the unpacked extension is loaded, the browser holds `dist/` open, so the build
  empties it rather than deleting it.
- Branded Chrome 137+ ignores `--load-extension`; the e2e uses Playwright's Chromium.
