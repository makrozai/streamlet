/**
 * Minimal HTML scanner for the widget compiler (no dependencies).
 *
 * Finds `{{...}}` candidates in element text, attribute values and raw-text
 * regions (`<script>`/`<style>` content), plus `data-swc-anim` attributes,
 * without restructuring the design's DOM: elements that need a stable identity
 * get a generated `data-swc-key` attribute injected, or their existing
 * `data-swc-key` value is reused. The scanner is forgiving of minor
 * malformations the way browsers are (unterminated tags, stray `<`).
 */

const TOKEN_RE = /\{\{([^{}]*)\}\}/g;
const VOID_ELEMENTS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);
const RAW_TEXT_ELEMENTS = new Set(["script", "style"]);
const ESCAPABLE_RAW_TEXT_ELEMENTS = new Set(["textarea", "title"]);

/** Where a `{{swc:...}}` candidate was found. */
export type HtmlTokenSite =
  | { kind: "text"; key: string }
  | { kind: "attribute"; key: string; attribute: string }
  | /** Raw content of an inline `<script>`/`<style>` in the design HTML. */
    { kind: "raw"; file: string };

export interface HtmlTokenCandidate {
  /** Inner text of the `{{ ... }}` candidate, trimmed. */
  inner: string;
  site: HtmlTokenSite;
}

export interface HtmlAnimCandidate {
  /** Trimmed `data-swc-anim` attribute value. */
  value: string;
  key: string;
}

/** One `data-mk-text="<slotKey>"` element and its inner text span (T17b). */
export interface HtmlTextSlot {
  /** Trimmed `data-mk-text` value. */
  key: string;
  /** Offset where the element's inner content starts (just after the open `>`). */
  contentStart: number;
  /** Offset where the element's inner content ends (at the matching close `<`). */
  contentEnd: number;
  /** The element's current inner text (tags stripped, trimmed). */
  text: string;
}

export interface HtmlScan {
  /** Insertions into the original HTML (ascending, stable at equal offsets). */
  insertions: Array<{ at: number; text: string }>;
  /** `{{swc:...}}` candidates in document order. */
  tokens: HtmlTokenCandidate[];
  /** `data-swc-anim` attributes in document order. */
  anims: HtmlAnimCandidate[];
}

interface Frame {
  tagName: string;
  key: string | null;
  ownKey: boolean;
  needsKey: boolean;
  /** Offset at which the generated `data-swc-key` attribute is inserted. */
  keyAt: number;
}

type PendingSite =
  | { kind: "text"; frame: Frame | null }
  | { kind: "attribute"; frame: Frame; attribute: string }
  | { kind: "raw"; file: string };

interface Attr {
  name: string;
  value: string;
}

interface ReadTag {
  name: string;
  isEndTag: boolean;
  selfClosing: boolean;
  attrs: Attr[];
  /** Offset of the `>` character. */
  gtPos: number;
}

function readTag(html: string, lt: number): ReadTag | null {
  const head = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)/.exec(html.slice(lt, lt + 64));
  if (!head) return null;
  const isEndTag = head[1] === "/";
  const name = (head[2] ?? "").toLowerCase();
  const afterName = lt + head[0].length;

  let quote: string | null = null;
  let i = afterName;
  for (; i < html.length; i++) {
    const ch = html.charAt(i);
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ">") break;
  }
  if (i >= html.length) return null; // unterminated tag

  const gtPos = i;
  const inner = html.slice(afterName, gtPos);
  const selfClosing = !isEndTag && /\/\s*$/.test(inner);

  const attrs: Attr[] = [];
  const attrRe =
    /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'`=<>]+))?/g;
  for (const m of inner.matchAll(attrRe)) {
    const rawValue = m[2];
    let value = "";
    if (rawValue !== undefined) {
      const quoted = rawValue.startsWith('"') || rawValue.startsWith("'");
      value = quoted ? rawValue.slice(1, -1) : rawValue;
    }
    attrs.push({ name: (m[1] ?? "").toLowerCase(), value });
  }

  return { name, isEndTag, selfClosing, attrs, gtPos };
}

/** Key insertion offset: inside the tag, before `>` (or before a trailing `/`). */
function keyInsertionAt(html: string, tag: ReadTag, afterName: number): number {
  if (!tag.selfClosing) return tag.gtPos;
  const inner = html.slice(afterName, tag.gtPos);
  const slash = inner.lastIndexOf("/");
  return slash >= 0 ? afterName + slash : tag.gtPos;
}

function scanTokens(text: string, site: PendingSite, out: PendingToken[]): void {
  for (const m of text.matchAll(TOKEN_RE)) {
    const inner = (m[1] ?? "").trim();
    if (!inner.startsWith("swc:")) continue; // only our namespace binds
    out.push({ inner, site });
  }
}

interface PendingToken {
  inner: string;
  site: PendingSite;
}

export function scanHtml(html: string): HtmlScan {
  const frames: Frame[] = [];
  const stack: Frame[] = [];
  const pending: PendingToken[] = [];
  const anims: Array<{ value: string; frame: Frame }> = [];
  const insertions: Array<{ at: number; text: string }> = [];
  const lower = html.toLowerCase();

  const top = (): Frame | null => stack[stack.length - 1] ?? null;

  let pos = 0;
  while (pos < html.length) {
    const lt = html.indexOf("<", pos);
    if (lt < 0) {
      const before = pending.length;
      scanTokens(html.slice(pos), { kind: "text", frame: top() }, pending);
      if (pending.length > before) {
        const t = top();
        if (t) t.needsKey = true;
      }
      break;
    }
    if (lt > pos) {
      const text = html.slice(pos, lt);
      const before = pending.length;
      scanTokens(text, { kind: "text", frame: top() }, pending);
      if (pending.length > before) {
        const t = top();
        if (t) t.needsKey = true;
      }
    }

    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      pos = end < 0 ? html.length : end + 3;
      continue;
    }
    if (html.startsWith("<!", lt)) {
      const end = html.indexOf(">", lt);
      pos = end < 0 ? html.length : end + 1;
      continue;
    }

    const tag = readTag(html, lt);
    if (!tag) {
      scanTokens("<", { kind: "text", frame: top() }, pending);
      pos = lt + 1;
      continue;
    }

    if (tag.isEndTag) {
      for (let s = stack.length - 1; s >= 0; s--) {
        const frame = stack[s];
        if (frame && frame.tagName === tag.name) {
          stack.length = s;
          break;
        }
      }
      pos = tag.gtPos + 1;
      continue;
    }

    const frame: Frame = {
      tagName: tag.name,
      key: null,
      ownKey: false,
      needsKey: false,
      keyAt: keyInsertionAt(html, tag, lt + tag.name.length + 1),
    };
    frames.push(frame);

    for (const attr of tag.attrs) {
      const before = pending.length;
      scanTokens(
        attr.value,
        { kind: "attribute", frame, attribute: attr.name },
        pending,
      );
      if (pending.length > before) frame.needsKey = true;
      if (attr.name === "data-swc-key" && attr.value.trim().length > 0) {
        frame.key = attr.value.trim();
        frame.ownKey = true;
      }
      if (attr.name === "data-swc-anim") {
        anims.push({ value: attr.value.trim(), frame });
        frame.needsKey = true;
      }
    }

    const isVoid = VOID_ELEMENTS.has(tag.name);
    const isRaw = RAW_TEXT_ELEMENTS.has(tag.name);
    const isEscapableRaw = ESCAPABLE_RAW_TEXT_ELEMENTS.has(tag.name);

    if ((isRaw || isEscapableRaw) && !tag.selfClosing) {
      const closeIdx = lower.indexOf(`</${tag.name}`, tag.gtPos);
      const contentStart = tag.gtPos + 1;
      const contentEnd = closeIdx < 0 ? html.length : closeIdx;
      const content = html.slice(contentStart, contentEnd);
      const before = pending.length;
      if (isRaw) {
        scanTokens(content, { kind: "raw", file: "index.html" }, pending);
      } else {
        scanTokens(content, { kind: "text", frame }, pending);
      }
      if (pending.length > before) frame.needsKey = true;
      if (closeIdx < 0) {
        pos = html.length;
      } else {
        const closeGt = html.indexOf(">", closeIdx);
        pos = closeGt < 0 ? html.length : closeGt + 1;
      }
      continue;
    }

    if (!tag.selfClosing && !isVoid) stack.push(frame);
    pos = tag.gtPos + 1;
  }

  // Assign generated keys in open-tag document order and inject attributes.
  let n = 0;
  for (const frame of frames) {
    if (frame.ownKey || !frame.needsKey) continue;
    frame.key = `swc-el-${++n}`;
    insertions.push({ at: frame.keyAt, text: ` data-swc-key="${frame.key}"` });
  }

  // Text/attribute tokens without an open element get a document-level key.
  const tokens: HtmlTokenCandidate[] = pending.map((p) => {
    if (p.site.kind === "raw") {
      return { inner: p.inner, site: { kind: "raw", file: p.site.file } };
    }
    if (p.site.kind === "attribute") {
      return {
        inner: p.inner,
        site: {
          kind: "attribute",
          key: p.site.frame.key ?? "swc-doc",
          attribute: p.site.attribute,
        },
      };
    }
    return {
      inner: p.inner,
      site: { kind: "text", key: p.site.frame?.key ?? "swc-doc" },
    };
  });

  return {
    insertions,
    tokens,
    anims: anims.map((a) => ({ value: a.value, key: a.frame.key ?? "swc-doc" })),
  };
}

/**
 * Offset of the `<` that starts the close tag matching the open tag `name`
 * whose content begins at `from`, or -1 when the document never closes it
 * (malformed input: callers leave such elements untouched).
 */
function findCloseTag(html: string, lower: string, name: string, from: number): number {
  let depth = 1;
  let pos = from;
  while (pos < html.length) {
    const lt = html.indexOf("<", pos);
    if (lt < 0) return -1;
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      pos = end < 0 ? html.length : end + 3;
      continue;
    }
    const tag = readTag(html, lt);
    if (!tag) {
      pos = lt + 1;
      continue;
    }
    if (tag.name === name) {
      if (tag.isEndTag) {
        depth -= 1;
        if (depth === 0) return lt;
      } else if (!tag.selfClosing && !VOID_ELEMENTS.has(tag.name)) {
        depth += 1;
      }
    }
    if (RAW_TEXT_ELEMENTS.has(tag.name) && !tag.isEndTag && !tag.selfClosing) {
      // Raw text ends at its own close tag; skip the content wholesale.
      const closeIdx = lower.indexOf(`</${tag.name}`, tag.gtPos + 1);
      if (closeIdx < 0) return -1;
      const closeGt = html.indexOf(">", closeIdx);
      pos = closeGt < 0 ? html.length : closeGt + 1;
      continue;
    }
    pos = tag.gtPos + 1;
  }
  return -1;
}

/**
 * Finds the `data-mk-text="<slotKey>"` overridable text slots in document
 * order (T17b). Slots are text-leaf elements: an override replaces the whole
 * inner content. Elements the document never closes are skipped (the scanner
 * is forgiving and never restructures the design's DOM).
 */
export function scanTextSlots(html: string): HtmlTextSlot[] {
  const lower = html.toLowerCase();
  const slots: HtmlTextSlot[] = [];
  let pos = 0;
  while (pos < html.length) {
    const lt = html.indexOf("<", pos);
    if (lt < 0) break;
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      pos = end < 0 ? html.length : end + 3;
      continue;
    }
    const tag = readTag(html, lt);
    if (!tag) {
      pos = lt + 1;
      continue;
    }
    pos = tag.gtPos + 1;
    if (tag.isEndTag || tag.selfClosing) continue;
    if (VOID_ELEMENTS.has(tag.name) || RAW_TEXT_ELEMENTS.has(tag.name)) continue;
    const mark = tag.attrs.find((attr) => attr.name === "data-mk-text");
    const key = mark?.value.trim() ?? "";
    if (key === "") continue;

    const contentStart = tag.gtPos + 1;
    const contentEnd = findCloseTag(html, lower, tag.name, contentStart);
    if (contentEnd < 0) continue; // unclosed element: leave it alone
    const inner = html.slice(contentStart, contentEnd);
    slots.push({ key, contentStart, contentEnd, text: inner.replace(/<[^>]*>/g, "").trim() });
  }
  return slots;
}
