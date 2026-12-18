/**
 * The little bit of Markdown that models use in answers, as data. It is drawn
 * with React elements, so text from a page can never become HTML.
 * Keep this file free of runtime imports, so that the tests can load it.
 */
export type Inline = { kind: "text" | "bold" | "code"; text: string } | { kind: "step"; step: number };
export type Block =
  | { kind: "paragraph" | "heading"; inline: Inline[] }
  | { kind: "list"; ordered: boolean; items: Inline[][] }
  | { kind: "code"; text: string };

export function inline(text: string): Inline[] {
  const parts: Inline[] = [];
  let last = 0;
  for (const match of text.matchAll(/\*\*([^*]+)\*\*|`([^`]+)`|\[?\b(?:step|stap)\s+(\d{1,6})\b\]?/gi)) {
    if (match.index > last) parts.push({ kind: "text", text: text.slice(last, match.index) });
    if (match[1] !== undefined) parts.push({ kind: "bold", text: match[1] });
    else if (match[2] !== undefined) parts.push({ kind: "code", text: match[2] });
    else parts.push({ kind: "step", step: Number(match[3]) });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
  return parts;
}

export function blocks(text: string): Block[] {
  const found: Block[] = [];
  const lines = text.replace(/\r/g, "").split("\n");
  for (let i = 0; i < lines.length; ) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
    } else if (/^\s*```/.test(line)) {
      const code: string[] = [];
      for (i += 1; i < lines.length && !/^\s*```/.test(lines[i]); i += 1) code.push(lines[i]);
      i += 1;
      found.push({ kind: "code", text: code.join("\n") });
    } else if (/^\s*#{1,6}\s/.test(line)) {
      found.push({ kind: "heading", inline: inline(line.replace(/^\s*#+\s*/, "")) });
      i += 1;
    } else if (/^\s*([-*]|\d+[.)])\s/.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const items: Inline[][] = [];
      for (; i < lines.length && /^\s*([-*]|\d+[.)])\s/.test(lines[i]); i += 1) items.push(inline(lines[i].replace(/^\s*([-*]|\d+[.)])\s+/, "")));
      found.push({ kind: "list", ordered, items });
    } else {
      const paragraph: string[] = [];
      for (; i < lines.length && lines[i].trim() && !/^\s*(```|#{1,6}\s|([-*]|\d+[.)])\s)/.test(lines[i]); i += 1) paragraph.push(lines[i].trim());
      found.push({ kind: "paragraph", inline: inline(paragraph.join(" ")) });
    }
  }
  return found;
}
