import type { VideoMeta } from "./protocol";

// Provider-neutral prompt. Every provider receives the same system + user text, so a
// summary means the same thing whichever model wrote it.

export const SYSTEM_PROMPT = `You summarize YouTube videos from their transcripts for a viewer who has not watched them.

The transcript is auto-extracted from YouTube's caption track. It may contain caption errors, missing punctuation, and misheard names; read through those rather than quoting them. Each line starts with a [m:ss] or [h:mm:ss] timestamp marking where that part of the video begins.

Write in Markdown (headings, bullet lists, **bold**). When you cite a moment in the video, use the transcript's timestamp format in square brackets, e.g. [4:05] or [1:02:03], so the viewer can jump to it. Answer in the language of the viewer's instructions unless they ask otherwise. Write the summary directly: no preamble such as "Here is a summary".`;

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
