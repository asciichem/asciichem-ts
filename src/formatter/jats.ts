// JATS-compatible inline output (asciichem-ruby#350) — the TypeScript
// mirror of the reference AsciiChem::Formatter::Jats. The whole
// rendering is one well-formed XML element serialized through leptris
// (the XML layer):
//
//   <alternatives xmlns:xlink="http://www.w3.org/1999/xlink">
//     <math xmlns="http://www.w3.org/1998/Math/MathML">...</math>
//     <inline-graphic xlink:href="data:image/svg+xml;base64,..."/>
//   </alternatives>
//
// - `<math>` is the existing MathML rendering (identical to
//   `toMathml`; embedded math arrives through Plurimath). Every byte
//   of XML parsing and serialization rides the leptris engine: the
//   MathML rendering parses back through `leptris.loadSync`, the
//   surrounding fragment is built with the construction API, and the
//   serializer emits the element without an XML declaration.
// - `<inline-graphic>` carries the deterministic SVG rendering
//   (identical to `toSvg`) as a base64 data URI for structures;
//   embedded-math-only nodes omit the graphic.
// - A reaction (or cascade) is block-level: the output root is
//   `<disp-formula>` wrapping the `<alternatives>`.
// - Plain text (a Text node, or a formula of Text nodes only)
//   renders as escaped text inside `<alternatives>`.
//
// The engine's wasm load is asynchronous, so the Sync face requires one
// `await initJats()` per process first (the leptris contract, the same
// shape as `initCml()`). The CLI dispatcher and the conformance runner
// own that warm-up; `toJats` / `renderJats` throw guidance when it has
// not happened.
import { AsciiChemError } from "../errors.js";
import {
  EmbeddedMath,
  Formula,
  Node,
  Reaction,
  ReactionCascade,
  Text,
  registerRenderer,
} from "../model.js";
import { renderMathml } from "./mathml.js";
import { SvgFormatter } from "./svg.js";
import * as leptris from "leptris";

const XLINK_NS = "http://www.w3.org/1999/xlink";
const SVG_DATA_URI = "data:image/svg+xml;base64,";

// One leptris warm-up per process: idempotent, the engine's init is
// one-shot (the same contract as initCml()).
let engineReady: Promise<void> | null = null;

export function initJats(): Promise<void> {
  engineReady ??= leptris.init().then(() => undefined);
  return engineReady;
}

function requireEngine(): void {
  if (engineReady === null) {
    throw new AsciiChemError(
      "leptris engine not initialised — await initJats() (or go through the CLI) before JATS output",
    );
  }
}

/** Renders a model node as a JATS-compatible XML fragment (no XML
 * declaration): the root is `<alternatives>`, or `<disp-formula>`
 * wrapping the `<alternatives>` for block-level reactions. */
export function renderJats(node: Node): string {
  requireEngine();
  const documentId = leptris.loadSync("<shell/>");
  try {
    if (isBlockReaction(node)) {
      const root = leptris.createElementSync(documentId, "disp-formula");
      leptris.appendChildSync(root, buildAlternatives(node, documentId));
      leptris.setRootSync(documentId, root);
    } else if (isTextOnly(node)) {
      const root = leptris.createElementSync(documentId, "alternatives");
      leptris.appendChildSync(root, leptris.createTextSync(documentId, textContent(node)));
      leptris.setRootSync(documentId, root);
    } else {
      leptris.setRootSync(documentId, buildAlternatives(node, documentId));
    }
    return leptris.serializeWithOptionsSync(documentId, { xmlDeclaration: false });
  } finally {
    leptris.closeSync(documentId);
  }
}

// A bare Reaction/ReactionCascade, or a Formula whose single node is
// one, is block-level.
function isBlockReaction(node: Node): boolean {
  if (node instanceof Reaction || node instanceof ReactionCascade) return true;
  if (!(node instanceof Formula) || node.nodes.length !== 1) return false;
  const first = node.nodes[0];
  return first instanceof Reaction || first instanceof ReactionCascade;
}

function isTextOnly(node: Node): boolean {
  if (node instanceof Text) return true;
  if (!(node instanceof Formula)) return false;
  return node.nodes.length > 0 && node.nodes.every((child) => child instanceof Text);
}

function isMathOrText(child: Node): boolean {
  return child instanceof EmbeddedMath || child instanceof Text;
}

function needsGraphic(node: Node): boolean {
  if (node instanceof EmbeddedMath) return false;
  if (node instanceof Formula) return !node.nodes.every(isMathOrText);
  return true;
}

function textContent(node: Node): string {
  if (node instanceof Text) return node.content;
  if (node instanceof Formula) {
    return node.nodes.map((child) => (child instanceof Text ? child.content : "")).join("");
  }
  return "";
}

function buildAlternatives(node: Node, documentId: number): number {
  const alternatives = leptris.createElementSync(documentId, "alternatives");
  const graphic = needsGraphic(node);
  if (graphic) leptris.setAttributeSync(alternatives, "xmlns:xlink", XLINK_NS);
  leptris.appendChildSync(alternatives, importMathml(node, documentId));
  if (graphic) {
    const element = leptris.createElementSync(documentId, "inline-graphic");
    const encoded = Buffer.from(new SvgFormatter().render(node), "utf8").toString("base64");
    leptris.setAttributeSync(element, "xlink:href", SVG_DATA_URI + encoded);
    leptris.appendChildSync(alternatives, element);
  }
  return alternatives;
}

// The MathML rendering (declaration and trailing whitespace stripped,
// identical to the reference's `to_mathml`) parsed through leptris and
// grafted into the output document. A non-Formula root renders through
// a formula wrapper so the embedded element is always the `<math>`
// root.
function importMathml(node: Node, documentId: number): number {
  const formula = node instanceof Formula ? node : new Formula([node]);
  const source = stripDeclaration(renderMathml(formula));
  const mathDocument = leptris.loadSync(source);
  try {
    return importElement(leptris.treeSync(mathDocument), documentId);
  } finally {
    leptris.closeSync(mathDocument);
  }
}

function stripDeclaration(mathml: string): string {
  return mathml.replace(/^<\?xml[^>]*\?>\s*/, "").trim();
}

type LeptNode = ReturnType<typeof leptris.treeSync>["children"][number];
type LeptElement = Extract<LeptNode, { kind: "element" }>;

// Rebuilds the parsed element tree into the output document (leptris
// nodes belong to their document; the write face re-creates them
// against the target document).
function importElement(element: LeptElement, documentId: number): number {
  const created = leptris.createElementSync(documentId, element.name);
  for (const [name, value] of element.attributes) {
    leptris.setAttributeSync(created, name, value);
  }
  for (const child of element.children) {
    if (child.kind === "element") {
      leptris.appendChildSync(created, importElement(child, documentId));
    } else if (child.kind === "text" || child.kind === "cdata") {
      leptris.appendChildSync(created, leptris.createTextSync(documentId, child.text));
    } else {
      throw new AsciiChemError(`unsupported MathML node <${child.kind}> cannot be embedded in JATS`);
    }
  }
  return created;
}

registerRenderer<string>("jats", renderJats);
