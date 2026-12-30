// The <asciichem-formula> custom element: live chemistry in any page.
//
//   <asciichem-formula>H_2O</asciichem-formula>
//   <asciichem-formula mode="structural-svg" lang="smiles">CCO</asciichem-formula>
//
// The element parses in the browser through the parsanol wasm engine:
// the PARG artifact is fetched from `artifact-url` (default: the
// package's dist/parg/asciichem.json beside this module) and verified
// by parsanol's checksummed fromURL. Rendering happens in a Shadow DOM;
// parse failures render a readable error instead of throwing.
//
// SSR-safe: importing this module in Node touches no DOM API, and
// `defineAsciiChemElement()` is a no-op without `customElements`.
import { initBrowserEngine } from "./parg/engine.js";
import { parseText } from "./parser.js";
import { parseSmiles } from "./smiles.js";
import { parseMolfile } from "./molfile.js";
import { ParseError } from "./errors.js";
import { Formula } from "./model.js";
import { renderMathml } from "./formatter/mathml.js";
// Formatter registration (the side-effect imports index.ts performs).
import "./formatter/text.js";
import "./formatter/svg.js";
import "./formatter/structural-svg.js";
import "./formatter/html.js";
import "./formatter/latex.js";

export const ELEMENT_MODES = [
  "svg",
  "structural-svg",
  "mathml",
  "html",
  "latex",
  "text",
] as const;
export type ElementMode = (typeof ELEMENT_MODES)[number];

export const ELEMENT_LANGS = ["asciichem", "smiles", "molfile"] as const;
export type ElementLang = (typeof ELEMENT_LANGS)[number];

export const DEFAULT_TAG_NAME = "asciichem-formula";

export interface ElementRenderOptions {
  mode?: string;
  lang?: string;
}

/** Parse `source` under one of the element's input grammars. */
export function parseElementSource(source: string, lang: string = "asciichem"): Formula {
  switch (lang) {
    case "asciichem":
      return parseText(source);
    case "smiles":
      return parseSmiles(source);
    case "molfile":
      return new Formula([parseMolfile(source)]);
    default:
      throw new ParseError(
        `unknown lang "${lang}" (expected ${ELEMENT_LANGS.join(", ")})`,
      );
  }
}

/** Render `source` into the output fragment for `mode`. Pure: the
 * parse engine must already be initialized (Node: lazily on first use;
 * browser: `initBrowserEngine`). */
export function formatElementSource(
  source: string,
  options: ElementRenderOptions = {},
): string {
  const mode = options.mode ?? "svg";
  const lang = options.lang ?? "asciichem";
  const formula = parseElementSource(source, lang);
  switch (mode) {
    case "svg":
      return formula.toSvg();
    case "structural-svg":
      return formula.toStructuralSvg();
    case "mathml":
      return renderMathml(formula);
    case "html":
      return formula.toHtml();
    case "latex":
      return formula.toLatex();
    case "text":
      return formula.toText();
    default:
      throw new ParseError(
        `unknown mode "${mode}" (expected ${ELEMENT_MODES.join(", ")})`,
      );
  }
}

// One browser engine per page: the artifact URL is the key (a second
// element with a different URL re-initializes).
let enginePromise: Promise<void> | null = null;
let engineUrl = "";

function ensureEngine(artifactUrl: string): Promise<void> {
  if (enginePromise === null || engineUrl !== artifactUrl) {
    engineUrl = artifactUrl;
    enginePromise = initBrowserEngine({ artifactUrl }).catch((error: unknown) => {
      enginePromise = null;
      throw error;
    });
  }
  return enginePromise;
}

function defaultArtifactUrl(): string {
  return new URL("./parg/asciichem.json", import.meta.url).href;
}

const STYLE = `
:host { display: inline-block; }
.asciichem-output svg { display: block; max-width: 100%; height: auto; }
.asciichem-text { font-family: monospace; margin: 0; white-space: pre-wrap; }
.asciichem-error { color: #b00020; font-family: monospace; margin: 0; white-space: pre-wrap; }
`;

// The base class is resolved at module load: in a browser (or a DOM
// test) it is HTMLElement; in Node/SSR it is an inert stand-in so the
// module can be imported without a DOM.
const ElementBase: typeof HTMLElement =
  typeof HTMLElement === "undefined"
    ? (class {} as unknown as typeof HTMLElement)
    : HTMLElement;

export class AsciiChemFormulaElement extends ElementBase {
  static get observedAttributes(): string[] {
    return ["mode", "lang", "artifact-url", "aria-label"];
  }

  private shadow: ShadowRoot | null = null;
  private out: HTMLElement | null = null;
  private observer: MutationObserver | null = null;
  private renderSeq = 0;

  constructor() {
    super();
    if (typeof this.attachShadow === "function") {
      try {
        this.shadow = this.attachShadow({ mode: "open" });
      } catch {
        this.shadow = null;
      }
    }
  }

  connectedCallback(): void {
    this.ensureShell();
    this.observeContent();
    void this.renderElement();
  }

  disconnectedCallback(): void {
    this.observer?.disconnect();
    this.observer = null;
  }

  attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
    if (this.out && this.isConnected) {
      if (name === "aria-label" && value !== null) this.setAttribute("role", "img");
      void this.renderElement();
    }
  }

  private ensureShell(): void {
    if (!this.shadow || this.out) return;
    const doc = this.ownerDocument ?? document;
    const style = doc.createElement("style");
    style.textContent = STYLE;
    const out = doc.createElement("div");
    out.className = "asciichem-output";
    this.shadow.append(style, out);
    this.out = out;
  }

  private observeContent(): void {
    if (this.observer || typeof MutationObserver === "undefined") return;
    this.observer = new MutationObserver(() => {
      void this.renderElement();
    });
    this.observer.observe(this, { childList: true, characterData: true, subtree: true });
  }

  async renderElement(): Promise<void> {
    const seq = ++this.renderSeq;
    this.ensureShell();
    const out = this.out;
    if (!out) return;
    const source = (this.textContent ?? "").trim();
    if (source === "") {
      out.replaceChildren();
      return;
    }
    const mode = this.getAttribute("mode") ?? "svg";
    const lang = this.getAttribute("lang") ?? "asciichem";
    const artifactUrl = this.getAttribute("artifact-url") ?? defaultArtifactUrl();
    try {
      await ensureEngine(artifactUrl);
      if (seq !== this.renderSeq) return;
      const rendered = formatElementSource(source, { mode, lang });
      this.paint(rendered, mode);
    } catch (error: unknown) {
      if (seq !== this.renderSeq) return;
      this.paintError(source, error);
      return;
    }
    if (this.dispatchEvent && typeof CustomEvent !== "undefined") {
      this.dispatchEvent(new CustomEvent("rendered", { detail: { mode, lang }, bubbles: true, composed: true }));
    }
  }

  private paint(rendered: string, mode: string): void {
    const out = this.out;
    if (!out) return;
    if (mode === "text" || mode === "latex") {
      const doc = this.ownerDocument ?? document;
      const pre = doc.createElement("pre");
      pre.className = "asciichem-text";
      pre.textContent = rendered;
      out.replaceChildren(pre);
      return;
    }
    out.innerHTML = rendered;
  }

  private paintError(source: string, error: unknown): void {
    const out = this.out;
    if (!out) return;
    const doc = this.ownerDocument ?? document;
    const pre = doc.createElement("pre");
    pre.className = "asciichem-error";
    pre.setAttribute("role", "alert");
    const message = error instanceof Error ? error.message : String(error);
    pre.textContent = `${source}\n${message}`;
    out.replaceChildren(pre);
  }
}

/** Register the element (default tag `asciichem-formula`). Idempotent:
 * an already-registered tag is left alone and its constructor returned.
 * Returns undefined when the environment has no custom-element registry
 * (Node/SSR). */
export function defineAsciiChemElement(
  tagName: string = DEFAULT_TAG_NAME,
): typeof AsciiChemFormulaElement | undefined {
  if (typeof customElements === "undefined" || typeof HTMLElement === "undefined") {
    return undefined;
  }
  const existing = customElements.get(tagName);
  if (existing) return existing as typeof AsciiChemFormulaElement;
  customElements.define(tagName, AsciiChemFormulaElement);
  return AsciiChemFormulaElement;
}

// Auto-register when a DOM is present.
if (
  typeof customElements !== "undefined" &&
  typeof HTMLElement !== "undefined" &&
  !customElements.get(DEFAULT_TAG_NAME)
) {
  customElements.define(DEFAULT_TAG_NAME, AsciiChemFormulaElement);
}
