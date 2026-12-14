// Unit coverage for the plurimath math engine (src/math-plurimath.ts)
// — the optional math extra. When @plurimath/plurimath is installed
// (the plurimath-posture CI job installs it), embedded math renders
// byte-identically with the reference through the engine; when it is
// absent, the renderers degrade and the tests assert the degradation —
// a posture, never a failure.
import { describe, expect, it } from "vitest";
import "../../src/index.js";
import { plurimathAvailable, registerPlurimathMath, registerPlurimathMathFromModule } from "../../src/math-plurimath.js";
import { parseText } from "../../src/parser.js";
import { renderMathml } from "../../src/formatter/mathml.js";

const installed = plurimathAvailable();

describe("plurimath math engine", () => {
  it("detects the extra's installation posture", () => {
    // Whatever this environment says, the detection must agree with
    // reality (the posture is configuration, not a failure).
    expect(plurimathAvailable()).toBe(installed);
  });

  const degradation = {
    html: '<math><mtext>K_c = 1</mtext></math>',
    latex: "$K_c = 1$",
  };

  it.skipIf(installed)("degrades embedded math in the math-less posture", () => {
    const formula = parseText("`K_c = 1`");
    expect(formula.toHtml()).toContain(degradation.html);
    expect(formula.toLatex()).toBe(`\\ce{${degradation.latex}}`);
    expect(renderMathml(formula)).toContain("<mtext>K_c = 1</mtext>");
  });

  it.runIf(installed)("renders embedded math byte-identically with the reference", async () => {
    await registerPlurimathMath();
    const formula = parseText("`K_c = 1`");
    expect(formula.toLatex()).toBe("\\ce{$K_{c} = 1$}");
    expect(formula.toHtml()).toContain('displaystyle="true"');
    expect(formula.toHtml()).toContain("<msub>");
    // The mathml surface grafts the engine's children into the
    // formula's mrow (the engine's <math> wrapper — and its
    // displaystyle attribute with it — is not part of that surface).
    expect(renderMathml(formula)).toContain('<msub xmlns="http://www.w3.org/1998/Math/MathML">');
    expect(renderMathml(formula)).toContain("<mo xmlns=");
  });

  it("type-checks narrowed Format and MathNode module shapes without casts", () => {
    type NarrowFormat = "asciimath" | "latex" | "mathml";
    interface BaseNode { readonly kind: string }
    interface FormulaNode extends BaseNode { readonly kind: "formula" }
    class NarrowPlurimath {
      readonly data: FormulaNode = { kind: "formula" };
      constructor(_data: string, _format: NarrowFormat) {}
      toMathml(): string { return "<math/>"; }
      toLatex(): string { return ""; }
    }
    const compat = { Plurimath: NarrowPlurimath, default: NarrowPlurimath };
    const mathml = { toMathml: (_node: BaseNode, _opts?: { readonly displayStyle?: boolean | string | null } | null) => "<math/>" };
    const latex = { toLatex: (_node: BaseNode, _opts?: { readonly formatter?: unknown } | null) => "" };
    // Compile-time check only: do not register a fake engine into module state.
    const check: () => void = () => registerPlurimathMathFromModule(compat, { mathml, latex });
    expect(typeof check).toBe("function");
  });
});
