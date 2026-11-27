import type { VideoMeta } from "./protocol";

// Provider-neutral prompt. Every provider receives the same system + user text, so a
// summary means the same thing whichever model wrote it.

export const SYSTEM_PROMPT = `You summarize YouTube videos from their transcripts for a viewer who has not watched them.

The transcript is auto-extracted from YouTube's caption track. It may contain caption errors, missing punctuation, and misheard names; read through those rather than quoting them. Each line starts with a [m:ss] or [h:mm:ss] timestamp marking where that part of the video begins.

Write in Markdown (headings, bullet lists, **bold**). When you cite a moment in the video, use the transcript's timestamp format in square brackets, e.g. [4:05] or [1:02:03], so the viewer can jump to it. Answer in the language of the viewer's instructions unless they ask otherwise. Write the summary directly: no preamble such as "Here is a summary".`;

const CHECK_BASE = `You fact-check YouTube videos from their transcripts for a viewer who wants to know which claims to trust.

The transcript is auto-extracted from YouTube's caption track. It may contain caption errors, missing punctuation, and misheard names; judge what the speaker meant, not the caption's typos. Each line starts with a [m:ss] or [h:mm:ss] timestamp marking where that part of the video begins.

List each claim you check as its own bullet point that starts with its verdict in bold, using exactly one of these labels: **Accurate**, **Misleading**, **False**, **Unsupported**, **Can't verify**. The viewer's screen counts these labels to score the video, so use them for checked claims only, whatever else the viewer's instructions ask for.

Be fair: a claim that holds up is worth saying so, and an honest prediction is not false just because it is uncertain. Judge each claim against the best evidence, not against the speaker's reputation.

Write in Markdown (headings, bullet lists, **bold**). When you cite a moment in the video, use the transcript's timestamp format in square brackets, e.g. [4:05] or [1:02:03], so the viewer can jump to it. Answer in the language of the viewer's instructions unless they ask otherwise. Write the fact-check directly: no preamble, and don't narrate your research.`;

const CHECK_WITH_SEARCH = `

You can search the web. Check claims that depend on specific or recent facts (figures, dates, prices, quotes, studies, events) against reliable sources: primary sources, official data, and reputable outlets over blogs and forums. Do your research before you write, and keep searches to the claims that matter most.`;

const CHECK_WITHOUT_SEARCH = `

You cannot search the web, so you are working from your own knowledge, which has a cutoff date. Mark claims about events after that cutoff, or that you cannot confirm, as "Can't verify" rather than guessing.`;

/** System prompt for a fact-check, with or without web search. */
export function checkSystemPrompt(webSearch: boolean): string {
  return CHECK_BASE + (webSearch ? CHECK_WITH_SEARCH : CHECK_WITHOUT_SEARCH);
}

export interface Source {
  url: string;
  title: string | null;
}

/**
 * A "Sources" section listing the web pages a fact-check cited, each once, as Markdown
 * links. Empty when there are none.
 */
export function sourcesMarkdown(sources: Source[]): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const s of sources) {
    if (!/^https?:\/\//.test(s.url) || seen.has(s.url)) continue;
    seen.add(s.url);
    let label = (s.title ?? "").replace(/[\[\]]/g, "").replace(/\s+/g, " ").trim();
    if (!label) label = new URL(s.url).hostname;
    lines.push(`- [${label}](${s.url.replace(/\)/g, "%29")})`);
  }
  return lines.length ? `\n\n### Sources\n${lines.join("\n")}\n` : "";
}

export function buildUserMessage(meta: VideoMeta, transcriptText: string, instructions: string): string {
  return `<video>
<title>${meta.title}</title>
<channel>${meta.channel}</channel>
<transcript>
${transcriptText}
</transcript>
</video>

<instructions>
${instructions.trim()}
</instructions>`;
}
