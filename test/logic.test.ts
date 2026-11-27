import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown } from "../src/shared/markdown";
import { buildUserMessage } from "../src/shared/prompt";
import { DEFAULT_PROMPT, normalizeSettings } from "../src/shared/settings";
import { hashString, secondsToStamp, stampToSeconds, toTimestampedText } from "../src/shared/transcript";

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
    expect(s.anthropic.model).toBe("claude-opus-5-5");
    expect(s.anthropic.effort).toBe("medium");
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
