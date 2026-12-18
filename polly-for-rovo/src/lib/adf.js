// Atlassian Document Format helpers. Pure code.

/** Plain text from an ADF document (a Jira comment or description). Strings pass straight through. */
export function adfToText(node) {
  if (node == null) return "";
  if (typeof node === "string") return node;
  const out = [];
  const walk = (n, depth) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach((c) => walk(c, depth));
    switch (n.type) {
      case "text":
        out.push(n.text ?? "");
        return;
      case "hardBreak":
        out.push("\n");
        return;
      case "mention":
        out.push(n.attrs?.text ?? "@someone");
        return;
      case "emoji":
        out.push(n.attrs?.text ?? n.attrs?.shortName ?? "");
        return;
      case "inlineCard":
      case "blockCard":
        out.push(n.attrs?.url ?? "");
        return;
      case "listItem":
        out.push("\n- ");
        walk(n.content, depth + 1);
        return;
      case "paragraph":
      case "heading":
      case "codeBlock":
      case "blockquote":
        if (out.length && !String(out[out.length - 1]).endsWith("\n")) out.push("\n");
        walk(n.content, depth);
        out.push("\n");
        return;
      default:
        walk(n.content, depth);
    }
  };
  walk(node, 0);
  return out
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A simple ADF document: each string is a paragraph; `{h: "..."}` is a heading; `{b: "..."}` a bold paragraph. */
export function adfDoc(blocks) {
  const content = blocks
    .filter((b) => b != null && b !== "")
    .map((b) => {
      if (typeof b === "string") return { type: "paragraph", content: b ? [{ type: "text", text: b }] : [] };
      if (b.h) return { type: "heading", attrs: { level: b.level ?? 3 }, content: [{ type: "text", text: b.h }] };
      if (b.b) return { type: "paragraph", content: [{ type: "text", text: b.b, marks: [{ type: "strong" }] }] };
      if (b.link) return { type: "paragraph", content: [{ type: "text", text: b.text ?? b.link, marks: [{ type: "link", attrs: { href: b.link } }] }] };
      return null;
    })
    .filter(Boolean);
  return { type: "doc", version: 1, content };
}
