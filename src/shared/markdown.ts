import { stampToSeconds } from "./transcript";

// A deliberately small Markdown subset, parsed to a tree and rendered with
// createElement/textContent only. youtube.com enforces Trusted Types, so innerHTML would
// throw there anyway, and building nodes means model output can never inject markup.
// Re-parsed on every streamed chunk, so it must tolerate half-written input.

export type Inline =
  | { type: "text"; text: string }
  | { type: "strong" | "em"; children: Inline[] }
  | { type: "code"; text: string }
  | { type: "time"; label: string; seconds: number }
  | { type: "link"; href: string; children: Inline[] };

export type Block =
  | { type: "heading"; level: number; children: Inline[] }
  | { type: "para"; children: Inline[] }
  | { type: "list"; ordered: boolean; items: { depth: number; children: Inline[] }[] }
  | { type: "quote"; children: Inline[] }
  | { type: "rule" };

const TIME = /\[(\d{1,2}(?::\d{2}){1,2})(?:\s*[-–]\s*\d{1,2}(?::\d{2}){1,2})?\]/;

/** Only absolute http(s) links: never javascript: or relative URLs into youtube.com. */
const LINK = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/;

export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let rest = src;
  const pushText = (t: string) => {
    if (!t) return;
    const prev = out[out.length - 1];
    if (prev && prev.type === "text") prev.text += t;
    else out.push({ type: "text", text: t });
  };
  while (rest) {
    const candidates: { at: number; kind: string; m: RegExpExecArray }[] = [];
    const tryRe = (kind: string, re: RegExp) => {
      const m = re.exec(rest);
      if (m) candidates.push({ at: m.index, kind, m });
    };
    tryRe("code", /`([^`]+)`/);
    tryRe("strong", /\*\*(.+?)\*\*|__(.+?)__/);
    tryRe("em", /(?<![*\w])\*(?!\s)([^*]+?)\*(?!\*)|(?<![_\w])_(?!\s)([^_]+?)_(?![_\w])/);
    // Links before timestamps, so a tie at the same position goes to the link.
    tryRe("link", LINK);
    tryRe("time", TIME);
    if (!candidates.length) {
      pushText(rest);
      break;
    }
    candidates.sort((a, b) => a.at - b.at);
    const { at, kind, m } = candidates[0];
    pushText(rest.slice(0, at));
    const inner = m[1] ?? m[2] ?? "";
    if (kind === "code") out.push({ type: "code", text: inner });
    else if (kind === "strong" || kind === "em") out.push({ type: kind, children: parseInline(inner) });
    else if (kind === "link") out.push({ type: "link", href: m[2], children: parseInline(m[1]) });
    else {
      const seconds = stampToSeconds(m[1]);
      if (seconds === null) pushText(m[0]);
      else out.push({ type: "time", label: m[0].slice(1, -1), seconds });
    }
    rest = rest.slice(at + m[0].length);
  }
  return out;
}

export function parseMarkdown(src: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) blocks.push({ type: "para", children: parseInline(para.join(" ")) });
    para = [];
  };
  for (const raw of src.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.replace(/\s+$/, "");
    if (!line.trim()) {
      flushPara();
      continue;
    }
    const heading = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line);
    const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(line);
    const numbered = /^(\s*)\d+[.)]\s+(.*)$/.exec(line);
    const quote = /^\s*>\s?(.*)$/.exec(line);
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flushPara();
      blocks.push({ type: "rule" });
    } else if (heading) {
      flushPara();
      blocks.push({ type: "heading", level: heading[1].length, children: parseInline(heading[2].replace(/#+$/, "").trim()) });
    } else if (bullet || numbered) {
      flushPara();
      const m = (bullet ?? numbered)!;
      const ordered = !bullet;
      const depth = Math.min(3, Math.floor(m[1].replace(/\t/g, "  ").length / 2));
      const prev = blocks[blocks.length - 1];
      const item = { depth, children: parseInline(m[2]) };
      if (prev && prev.type === "list" && (prev.ordered === ordered || depth > 0)) prev.items.push(item);
      else blocks.push({ type: "list", ordered, items: [item] });
    } else if (quote) {
      flushPara();
      blocks.push({ type: "quote", children: parseInline(quote[1]) });
    } else {
      // A continuation line of a list item joins that item rather than starting a paragraph.
      const prev = blocks[blocks.length - 1];
      if (!para.length && prev && prev.type === "list" && /^\s+/.test(raw)) {
        prev.items[prev.items.length - 1].children.push({ type: "text", text: " " }, ...parseInline(line.trim()));
      } else {
        para.push(line.trim());
      }
    }
  }
  flushPara();
  return blocks;
}

export function renderInline(nodes: Inline[], onTime: (seconds: number) => void, doc: Document = document): Node[] {
  return nodes.map((n) => {
    switch (n.type) {
      case "text":
        return doc.createTextNode(n.text);
      case "code": {
        const el = doc.createElement("code");
        el.textContent = n.text;
        return el;
      }
      case "strong":
      case "em": {
        const el = doc.createElement(n.type);
        el.append(...renderInline(n.children, onTime, doc));
        return el;
      }
      case "link": {
        const el = doc.createElement("a");
        el.href = n.href;
        el.target = "_blank";
        el.rel = "noopener noreferrer";
        el.title = n.href;
        el.append(...renderInline(n.children, onTime, doc));
        return el;
      }
      case "time": {
        const el = doc.createElement("button");
        el.className = "ts";
        el.type = "button";
        el.textContent = n.label;
        el.title = `Jump to ${n.label}`;
        el.addEventListener("click", () => onTime(n.seconds));
        return el;
      }
    }
  });
}

export function renderMarkdown(src: string, onTime: (seconds: number) => void, doc: Document = document): DocumentFragment {
  const frag = doc.createDocumentFragment();
  for (const b of parseMarkdown(src)) {
    if (b.type === "rule") {
      frag.append(doc.createElement("hr"));
    } else if (b.type === "heading") {
      const el = doc.createElement(`h${Math.min(6, b.level + 2)}`); // keep below YouTube's own headings
      el.append(...renderInline(b.children, onTime, doc));
      frag.append(el);
    } else if (b.type === "para" || b.type === "quote") {
      const el = doc.createElement(b.type === "para" ? "p" : "blockquote");
      el.append(...renderInline(b.children, onTime, doc));
      frag.append(el);
    } else {
      const list = doc.createElement(b.ordered ? "ol" : "ul");
      for (const item of b.items) {
        const li = doc.createElement("li");
        if (item.depth) li.style.marginLeft = `${item.depth * 1.2}em`;
        li.append(...renderInline(item.children, onTime, doc));
        list.append(li);
      }
      frag.append(list);
    }
  }
  return frag;
}
