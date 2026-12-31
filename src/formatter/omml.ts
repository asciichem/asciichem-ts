// OMML (Office Math Markup Language) output for embedded math
// (asciichem-ruby#350). OMML is math: every byte comes from the
// Plurimath family's toOmml — this formatter only selects the
// embedded-math nodes and joins their documents. Non-math nodes throw
// FormatError (use MathML/Text/HTML for chemistry).
import { FormatError } from "../errors.js";
import { EmbeddedMath, Formula, Node, registerRenderer } from "../model.js";
import { ommlForSource } from "../math-plurimath.js";

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function embeddedMathOmml(em: EmbeddedMath): string {
  const omml = ommlForSource(em.source);
  if (omml !== null) return omml;
  // Math-less posture: the same degradation contract as the other math
  // formats (the source renders as plain text; corpus referenceRender
  // rows skip).
  return `<m:oMath><m:r><m:t>${escapeXml(em.source)}</m:t></m:r></m:oMath>`;
}

export function renderOmml(node: Node): string {
  if (node instanceof EmbeddedMath) return embeddedMathOmml(node);
  if (node instanceof Formula) {
    return node.nodes
      .map((child) => {
        if (child instanceof EmbeddedMath) return embeddedMathOmml(child);
        throw new FormatError("omml output needs embedded math (backtick-delimited AsciiMath)");
      })
      .join("\n");
  }
  throw new FormatError("omml output needs embedded math (backtick-delimited AsciiMath)");
}

registerRenderer<string>("omml", renderOmml);
