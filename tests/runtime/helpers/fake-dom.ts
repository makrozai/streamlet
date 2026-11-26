/**
 * Dependency-free structural DOM fakes for the runtime bridge tests.
 *
 * The fakes implement exactly the members bridge-core's DomNodeLike uses
 * (nodeType / nodeValue / childNodes / getAttribute / setAttribute /
 * classList / offsetWidth) and record observable side effects:
 * - text writes are counted (idempotent re-apply evidence);
 * - class list operations and offsetWidth reads share one timeline so the
 *   animation restart mechanic (remove class → forced reflow → add class)
 *   can be asserted in order.
 */

export type Timeline = string[];

export class FakeTextNode {
  readonly nodeType = 3;
  parentElement: FakeElement | null = null;
  /** Number of nodeValue writes (idempotency assertions). */
  writes = 0;
  #value: string;

  constructor(value: string) {
    this.#value = value;
  }

  get nodeValue(): string {
    return this.#value;
  }

  set nodeValue(value: string) {
    this.writes += 1;
    this.#value = value;
  }
}

export class FakeElement {
  readonly nodeType = 1;
  readonly tagName: string;
  readonly childNodes: Array<FakeElement | FakeTextNode> = [];
  parentElement: FakeElement | null = null;
  /** Attribute name → setAttribute write count. */
  readonly attrWrites = new Map<string, number>();
  readonly classes = new Set<string>();
  readonly timeline: Timeline;

  #attrs = new Map<string, string>();

  readonly classList = {
    add: (name: string): void => {
      this.classes.add(name);
      this.timeline.push(`add:${name}`);
    },
    remove: (name: string): void => {
      this.classes.delete(name);
      this.timeline.push(`remove:${name}`);
    },
  };

  constructor(tagName: string, timeline: Timeline = []) {
    this.tagName = tagName.toLowerCase();
    this.timeline = timeline;
  }

  getAttribute(name: string): string | null {
    return this.#attrs.get(name) ?? null;
  }

  /** Attribute names currently set (DOM fakes cannot enumerate otherwise). */
  attributeNames(): string[] {
    return [...this.#attrs.keys()];
  }

  setAttribute(name: string, value: string): void {
    this.attrWrites.set(name, (this.attrWrites.get(name) ?? 0) + 1);
    this.#attrs.set(name, value);
  }

  /** Reading offsetWidth is the forced-reflow mechanic; recorded on the timeline. */
  get offsetWidth(): number {
    this.timeline.push("reflow");
    return 100;
  }

  append(...nodes: Array<FakeElement | FakeTextNode>): this {
    for (const node of nodes) {
      node.parentElement = this;
      this.childNodes.push(node);
    }
    return this;
  }
}

/** Document-like root satisfying bridge-core's DomRootLike. */
export class FakeDocument {
  readonly nodeType = 9;
  readonly childNodes: FakeElement[];
  readonly timeline: Timeline = [];

  constructor(root: FakeElement) {
    root.timeline.length = 0;
    this.childNodes = [root];
    // Share one timeline across every element of this document.
    this.#adopt(root);
  }

  #adopt(element: FakeElement): void {
    (element as { timeline: Timeline }).timeline = this.timeline;
    for (const child of element.childNodes) {
      if (child instanceof FakeElement) this.#adopt(child);
    }
  }
}

export function el(
  tagName: string,
  attrs?: Record<string, string>,
  children?: Array<FakeElement | FakeTextNode>,
): FakeElement {
  const element = new FakeElement(tagName);
  for (const [name, value] of Object.entries(attrs ?? {})) {
    element.setAttribute(name, value);
  }
  if (children) element.append(...children);
  return element;
}

export function text(value: string): FakeTextNode {
  return new FakeTextNode(value);
}

/** Narrows a child node to its text-node fake (test-side assertion). */
export function asTextNode(node: FakeElement | FakeTextNode | undefined): FakeTextNode {
  if (!(node instanceof FakeTextNode)) throw new Error("expected a text node");
  return node;
}
