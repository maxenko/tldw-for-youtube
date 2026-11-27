import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown } from "../src/shared/markdown";
import { buildUserMessage, checkSystemPrompt, sourcesMarkdown } from "../src/shared/prompt";
import { DEFAULT_CHECK_PROMPT, DEFAULT_PROMPT, normalizeSettings } from "../src/shared/settings";
import { hashString, secondsToStamp, stampToSeconds, toTimestampedText } from "../src/shared/transcript";
import { accuracyBand, percentages, verdictStats } from "../src/shared/verdicts";
import { panelChoices, shortLabel, sortModels, type ModelOption } from "../src/shared/models";

describe("models", () => {
  const m = (id: string, line: string | null, createdAt: number): ModelOption => ({
    id,
    label: `Claude ${id}`,
    line,
    createdAt,
    webSearch: true,
    effort: true,
  });
  const list = [m("sonnet-old", "sonnet", 1), m("opus-new", "opus", 5), m("sonnet-new", "sonnet", 9), m("haiku", "haiku", 3), m("odd", null, 7)];

  it("offers the newest of each line, cheapest first", () => {
    expect(panelChoices(list, "sonnet-new").map((x) => x.id)).toEqual(["haiku", "sonnet-new", "opus-new"]);
  });
  it("keeps the current model in the menu even when it isn't the newest", () => {
    expect(panelChoices(list, "sonnet-old").map((x) => x.id)).toEqual(["haiku", "sonnet-new", "opus-new", "sonnet-old"]);
    expect(panelChoices(list, "custom-id").at(-1)?.label).toBe("custom-id");
  });
  it("sorts the full list by line, newest first, unknown lines last", () => {
    expect(sortModels(list).map((x) => x.id)).toEqual(["haiku", "sonnet-new", "sonnet-old", "opus-new", "odd"]);
  });
  it("shortens display names", () => {
    expect(shortLabel("Claude Sonnet 5.5")).toBe("Sonnet 5.5");
  });
});

describe("verdict stats", () => {
  const report = [
    "Mostly reliable, with one big error.",
    "",
    "- **Accurate**: revenue grew 40% [1:10]",
    "- **Accurate:** the launch date [2:00]",
    "1. **False** — the market share figure [3:00]",
    "- **Misleading**: growth will continue [4:00]",
    "  - **Accurate** nested detail is still a claim line",
    "- **Can’t verify**: private numbers [5:00]",
    "- **Sponsored** segment, not a verdict",
    "Plain **Accurate** in a paragraph is not counted",
  ].join("\n");

  it("counts bold verdicts that lead list items, in any wording the prompt allows", () => {
    const s = verdictStats(report);
    expect(s.counts).toEqual({ accurate: 3, misleading: 1, false: 1, unsupported: 0, unverifiable: 1 });
    expect(s.total).toBe(6);
    expect(s.judged).toBe(5);
    expect(s.accuracy).toBe(60);
  });
  it("has no score when nothing could be judged", () => {
    expect(verdictStats("- **Can't verify**: x").accuracy).toBeNull();
    expect(verdictStats("no claims here").total).toBe(0);
  });
  it("splits percentages to exactly 100", () => {
    const p = percentages({ accurate: 1, misleading: 1, false: 1, unsupported: 0, unverifiable: 0 }, 3);
    expect(p.accurate + p.misleading + p.false).toBe(100);
    expect(Object.values(p).every((n) => n === 0 || n === 33 || n === 34)).toBe(true);
  });
  it("is green only at 100%", () => {
    expect(accuracyBand(100)).toBe("good");
    expect(accuracyBand(99)).toBe("mixed");
    expect(accuracyBand(70)).toBe("mixed");
    expect(accuracyBand(69)).toBe("poor");
    expect(accuracyBand(null)).toBe("none");
  });
});

describe("timestamps", () => {
  it("parses m:ss and h:mm:ss", () => {
    expect(stampToSeconds("0:05")).toBe(5);
    expect(stampToSeconds("12:34")).toBe(754);
    expect(stampToSeconds("1:02:03")).toBe(3723);
  });
  it("rejects garbage", () => {
    expect(stampToSeconds("")).toBeNull();
    expect(stampToSeconds("5")).toBeNull();
    expect(stampToSeconds("a:bc")).toBeNull();
    expect(stampToSeconds("1:2:3:4")).toBeNull();
  });
  it("formats back", () => {
    expect(secondsToStamp(5)).toBe("0:05");
    expect(secondsToStamp(754)).toBe("12:34");
    expect(secondsToStamp(3723)).toBe("1:02:03");
  });
});

describe("toTimestampedText", () => {
  it("groups segments into ~30 s blocks led by their start stamp", () => {
    const text = toTimestampedText([
      { t: "0:00", text: "hello" },
      { t: "0:10", text: "there" },
      { t: "0:31", text: "next  block" },
      { t: "1:05", text: "third" },
      { t: "1:06", text: "" },
    ]);
    expect(text).toBe("[0:00] hello there\n[0:31] next block\n[1:05] third");
  });
  it("copes with missing stamps", () => {
    expect(toTimestampedText([{ t: "", text: "a" }, { t: "", text: "b" }])).toBe("[0:00] a b");
  });
});

describe("hashString", () => {
  it("is stable and distinguishes prompts", () => {
    expect(hashString("abc")).toBe(hashString("abc"));
    expect(hashString("abc")).not.toBe(hashString("abd"));
  });
});

describe("markdown", () => {
  it("turns timestamps into time nodes", () => {
    const nodes = parseInline("See [12:34] and [1:02:03].");
    expect(nodes).toEqual([
      { type: "text", text: "See " },
      { type: "time", label: "12:34", seconds: 754 },
      { type: "text", text: " and " },
      { type: "time", label: "1:02:03", seconds: 3723 },
      { type: "text", text: "." },
    ]);
  });
  it("takes the start of a range", () => {
    expect(parseInline("[4:05–6:10]")).toEqual([{ type: "time", label: "4:05–6:10", seconds: 245 }]);
  });
  it("handles bold, italic, code and nesting", () => {
    expect(parseInline("**bold [0:10]** *it* `x*y`")).toEqual([
      { type: "strong", children: [{ type: "text", text: "bold " }, { type: "time", label: "0:10", seconds: 10 }] },
      { type: "text", text: " " },
      { type: "em", children: [{ type: "text", text: "it" }] },
      { type: "text", text: " " },
      { type: "code", text: "x*y" },
    ]);
  });
  it("leaves half-streamed markup as text", () => {
    expect(parseInline("**unfinished")).toEqual([{ type: "text", text: "**unfinished" }]);
    expect(parseInline("[12:3")).toEqual([{ type: "text", text: "[12:3" }]);
  });
  it("does not treat snake_case as italics", () => {
    expect(parseInline("snake_case_name")).toEqual([{ type: "text", text: "snake_case_name" }]);
  });
  it("parses http(s) links, and nothing else as a link", () => {
    expect(parseInline("see [Reuters](https://reuters.com/a_b) [0:10]")).toEqual([
      { type: "text", text: "see " },
      { type: "link", href: "https://reuters.com/a_b", children: [{ type: "text", text: "Reuters" }] },
      { type: "text", text: " " },
      { type: "time", label: "0:10", seconds: 10 },
    ]);
    expect(parseInline("[x](javascript:alert(1))")).toEqual([{ type: "text", text: "[x](javascript:alert(1))" }]);
    expect(parseInline("[x](/watch?v=1)")).toEqual([{ type: "text", text: "[x](/watch?v=1)" }]);
  });
  it("parses blocks", () => {
    const blocks = parseMarkdown("## Summary\nOne line\nsame para\n\n- a\n  - b\n1. c\n\n---\n> q");
    expect(blocks.map((b) => b.type)).toEqual(["heading", "para", "list", "list", "rule", "quote"]);
    const list = blocks[2];
    expect(list.type === "list" && list.items.map((i) => i.depth)).toEqual([0, 1]);
  });
});

describe("settings", () => {
  it("fills defaults from nothing", () => {
    const s = normalizeSettings(undefined);
    expect(s.prompt).toBe(DEFAULT_PROMPT);
    expect(s.anthropic.model).toBe("claude-sonnet-5-5");
    expect(s.anthropic.effort).toBe("medium");
    expect(s.checkPrompt).toBe(DEFAULT_CHECK_PROMPT);
    expect(s.checkWebSearch).toBe(true);
  });
  it("keeps web search off once turned off", () => {
    expect(normalizeSettings({ checkWebSearch: false }).checkWebSearch).toBe(false);
    expect(normalizeSettings({ checkWebSearch: "no" }).checkWebSearch).toBe(true);
  });
  it("keeps valid values and fixes bad ones", () => {
    const s = normalizeSettings({ prompt: "  ", anthropic: { apiKey: " k ", model: "x", effort: "bogus" } });
    expect(s.prompt).toBe(DEFAULT_PROMPT);
    expect(s.anthropic).toEqual({ apiKey: "k", model: "x", effort: "medium" });
  });
});

describe("prompt", () => {
  it("puts the transcript before the instructions", () => {
    const msg = buildUserMessage({ videoId: "v", title: "T", channel: "C" }, "[0:00] hi", "Do it");
    expect(msg.indexOf("[0:00] hi")).toBeLessThan(msg.indexOf("Do it"));
    expect(msg).toContain("<title>T</title>");
  });
});

describe("fact-check", () => {
  it("tells the model whether it can search", () => {
    expect(checkSystemPrompt(true)).toContain("You can search the web");
    expect(checkSystemPrompt(false)).toContain("cannot search the web");
  });
  it("lists each cited page once, as links", () => {
    const md = sourcesMarkdown([
      { url: "https://a.org/x", title: "A [report]" },
      { url: "https://a.org/x", title: "A again" },
      { url: "https://b.org/(y)", title: null },
      { url: "ftp://c.org/z", title: "C" },
    ]);
    expect(md).toBe("\n\n### Sources\n- [A report](https://a.org/x)\n- [b.org](https://b.org/(y%29)\n");
    expect(sourcesMarkdown([])).toBe("");
    const blocks = parseMarkdown(md);
    expect(blocks.map((b) => b.type)).toEqual(["heading", "list"]);
  });
});
