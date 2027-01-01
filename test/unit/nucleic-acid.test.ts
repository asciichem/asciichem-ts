// Unit coverage for nucleic-acid nodes (grammar v0.14.0,
// asciichem-ruby#353) — the TypeScript mirror of the reference
// nucleic-acid spec: parsing, kind inference, alphabet validation,
// canonical Text round-trip, the v1 wire contract, renderers, CML
// round-trip, linter diagnostics, and the identity posture.
import { beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import "../../src/index.js";
import { parseText } from "../../src/parser.js";
import { fromModelJSON } from "../../src/wire/from-wire.js";
import { ParseError } from "../../src/errors.js";
import {
  Formula,
  Molecule,
  NucleicAcid,
  NucleicBase,
  type NucleicKind,
} from "../../src/model.js";
import { runLinter } from "../../src/linter.js";
import { identityFor } from "../../src/inchi.js";
import { writeSmiles } from "../../src/smiles.js";
import { initCml, parseCmlToFormula } from "../../src/cml.js";
import { initJats } from "../../src/formatter/jats.js";
import { renderMathml } from "../../src/formatter/mathml.js";
import { modelSchemaDir, wireValidator } from "../conformance/schemas.js";

beforeAll(async () => {
  await initCml();
  await initJats();
});

const parse = (source: string): Formula => parseText(source);
const nucleic = (source: string): NucleicAcid => parseText(source).nodes[0] as NucleicAcid;

const schemasHaveNucleic = existsSync(
  join(modelSchemaDir(), "schemas", "v1", "nucleic-acid.yaml"),
);

describe("nucleic acids (grammar v0.14.0)", () => {
  describe("parsing", () => {
    it("parses a DNA sequence with name, direction, and caps", () => {
      const node = nucleic("nucleic[DNA](direction=5->3){A-G-C-T}");
      expect(node).toBeInstanceOf(NucleicAcid);
      expect(node.name).toBe("DNA");
      expect(node.kind).toBe("DNA");
      expect(node.direction).toBe("5->3");
      expect(node.bases.map((b) => b.code)).toEqual(["A", "G", "C", "T"]);
      expect(node.bases.map((b) => b.modification)).toEqual([
        undefined,
        undefined,
        undefined,
        undefined,
      ]);
    });

    it("defaults direction to 5->3", () => {
      const node = nucleic("nucleic{A-G-C-T}");
      expect(node.direction).toBe("5->3");
      expect(node.name).toBeUndefined();
      expect(node.nCap).toBeUndefined();
      expect(node.cCap).toBeUndefined();
      expect(node.kind).toBe("DNA");
    });

    it("parses an RNA sequence with caps", () => {
      const node = nucleic("nucleic[RNA](direction=5->3,N=OH,C=OH){A-U-G-C}");
      expect(node.kind).toBe("RNA");
      expect(node.nCap).toBe("OH");
      expect(node.cCap).toBe("OH");
    });

    it("parses base modifications and keeps the authored modifier", () => {
      const node = nucleic("nucleic[siRNA](direction=5->3){A-U-G-C(m6A)-A}");
      expect(node.kind).toBe("RNA");
      expect(node.bases.map((b) => b.code)).toEqual(["A", "U", "G", "C", "A"]);
      expect(node.bases[3].modification).toBe("m6A");
      expect(node.bases[3]).toBeInstanceOf(NucleicBase);
      expect(node.bases[3].code).toBe("C");
    });

    it("trims whitespace inside a modification", () => {
      const node = nucleic("nucleic(direction=5->3){A-C( m6A )-G}");
      expect(node.bases[1].modification).toBe("m6A");
    });

    it("accepts direction 3->5 and keeps base order authored", () => {
      const node = nucleic("nucleic(direction=3->5){A-U-G}");
      expect(node.direction).toBe("3->5");
      expect(node.bases.map((b) => b.code)).toEqual(["A", "U", "G"]);
      expect(node.fiveToThreeBases().map((b) => b.code)).toEqual(["G", "U", "A"]);
    });

    it("normalises whitespace around separators", () => {
      const node = nucleic("nucleic(direction=5->3){ A - G - C - T }");
      expect(node.bases.map((b) => b.code)).toEqual(["A", "G", "C", "T"]);
    });
  });

  describe("kind inference", () => {
    it("infers RNA from a name containing RNA (case-insensitively)", () => {
      expect(nucleic("nucleic[siRNA](direction=5->3){A-U-G}").kind).toBe("RNA");
      expect(nucleic("nucleic[mRNA]{A-G-C}").kind).toBe("RNA");
      expect(nucleic("nucleic[rna]{A-G-C}").kind).toBe("RNA");
    });

    it("infers DNA from a name containing DNA (case-insensitively)", () => {
      expect(nucleic("nucleic[DNA](direction=5->3){A-G-C}").kind).toBe("DNA");
      expect(nucleic("nucleic[antisense-DNA]{A-G-C}").kind).toBe("DNA");
      expect(nucleic("nucleic[dna]{A-G-C}").kind).toBe("DNA");
    });

    it("infers DNA from a T base and RNA from a U base", () => {
      expect(nucleic("nucleic{A-G-C-T}").kind).toBe("DNA");
      expect(nucleic("nucleic{A-G-C-U}").kind).toBe("RNA");
    });

    it("defaults to DNA when the bases are ambiguous", () => {
      expect(nucleic("nucleic{A-G-C}").kind).toBe("DNA");
    });

    it("lets the name override base inference", () => {
      expect(nucleic("nucleic[RNA]{A-G-C}").kind).toBe("RNA");
      expect(nucleic("nucleic[DNA]{A-G-C}").kind).toBe("DNA");
    });
  });

  describe("validation", () => {
    it("rejects T in an RNA sequence as a mixed alphabet", () => {
      expect(() => parse("nucleic[RNA](direction=5->3){A-U-G-T}")).toThrow(
        /mixed alphabets.*RNA accepts A, C, G, U/,
      );
    });

    it("rejects U in a DNA sequence as a mixed alphabet", () => {
      expect(() => parse("nucleic[DNA](direction=5->3){A-G-C-U}")).toThrow(
        /mixed alphabets.*DNA accepts A, C, G, T/,
      );
    });

    it("rejects mixed T and U in an unnamed sequence", () => {
      expect(() => parse("nucleic{A-G-C-T-U}")).toThrow(/mixed alphabets/);
    });

    it("rejects an unknown base token", () => {
      expect(() => parse("nucleic(direction=5->3){A-X-G}")).toThrow(
        /invalid nucleic acid base token "X"/,
      );
    });

    it("rejects lowercase bases", () => {
      expect(() => parse("nucleic(direction=5->3){a-g-c-t}")).toThrow(
        /invalid nucleic acid base token "a"/,
      );
    });

    it("rejects an empty modification", () => {
      expect(() => parse("nucleic(direction=5->3){A-C()-G}")).toThrow(
        /invalid nucleic acid base token "C\(\)"/,
      );
    });

    it("rejects an unknown direction", () => {
      expect(() => parse("nucleic(direction=N->C){A-G-C-T}")).toThrow(
        /nucleic direction "N->C" is not supported/,
      );
    });

    it("rejects an unknown parameter key", () => {
      expect(() => parse("nucleic(direction=5->3,foo=bar){A-G-C-T}")).toThrow(
        /nucleic parameter "foo" is not supported/,
      );
    });

    it("rejects a missing body", () => {
      expect(() => parse("nucleic[DNA](direction=5->3)")).toThrow(/nucleic body is required/);
    });

    it("rejects an empty body", () => {
      expect(() => parse("nucleic[DNA](direction=5->3){}")).toThrow(/nucleic body is required/);
    });

    it("rejects empty base tokens", () => {
      expect(() => parse("nucleic(direction=5->3){A--G}")).toThrow(/empty base token/);
      expect(() => parse("nucleic(direction=5->3){A-G-}")).toThrow(/empty base token/);
    });
  });

  describe("canonical Text round-trip", () => {
    const sources = [
      "nucleic[DNA](direction=5->3){A-G-C-T}",
      "nucleic[RNA](direction=5->3,N=OH,C=OH){A-U-G-C}",
      "nucleic[siRNA](direction=5->3){A-U-G-C(m6A)-A}",
      "nucleic(direction=3->5){A-U-G}",
    ];
    for (const source of sources) {
      it(`round-trips ${JSON.stringify(source)}`, () => {
        expect(parse(source).toText()).toBe(source);
      });
    }

    it("always emits the direction parameter", () => {
      expect(parse("nucleic{A-G-C-T}").toText()).toBe("nucleic(direction=5->3){A-G-C-T}");
    });

    it("normalises authored parameter order to direction, N, C", () => {
      expect(parse("nucleic(C=OH,N=OH,direction=5->3){A-U}").toText()).toBe(
        "nucleic(direction=5->3,N=OH,C=OH){A-U}",
      );
    });

    it("normalises whitespace in the sequence and modification", () => {
      expect(parse("nucleic(direction=5->3){ A - C( m6A ) }").toText()).toBe(
        "nucleic(direction=5->3){A-C(m6A)}",
      );
    });
  });

  describe("model and wire contract", () => {
    it("exposes children as empty and labels diagnostics by name", () => {
      const node = nucleic("nucleic[DNA](direction=5->3){A-G-C-T}");
      expect(node.children()).toEqual([]);
      expect(node.diagnosticLabel()).toBe("NucleicAcid(DNA)");
      expect(nucleic("nucleic{A-G}").diagnosticLabel()).toBe("NucleicAcid(unnamed)");
    });

    it("emits the v1 nucleic-acid wire shape", () => {
      const json = parse(
        "nucleic[siRNA](direction=3->5,N=OH,C=OH){A-U-G-C(m6A)}",
      ).toModelJSON() as { nodes: Record<string, unknown>[] };
      const node = json.nodes[0];
      expect(node).toMatchObject({
        type: "nucleic-acid",
        name: "siRNA",
        kind: "RNA",
        direction: "3->5",
        N: "OH",
        C: "OH",
      });
      expect(node.bases).toEqual([
        { code: "A" },
        { code: "U" },
        { code: "G" },
        { code: "C", modification: "m6A" },
      ]);
    });

    it("omits absent optional fields", () => {
      const json = parse("nucleic{A-G-C-T}").toModelJSON() as {
        nodes: Record<string, unknown>[];
      };
      const node = json.nodes[0];
      expect(Object.keys(node)).toEqual(["type", "kind", "direction", "bases"]);
      expect(node.kind).toBe("DNA");
    });

    it("round-trips losslessly through model JSON", () => {
      const sources = [
        "nucleic[DNA](direction=5->3){A-G-C-T}",
        "nucleic[RNA](direction=5->3,N=OH,C=OH){A-U-G-C}",
        "nucleic[siRNA](direction=3->5){A-U-G-C(m6A)-A}",
      ];
      for (const source of sources) {
        const wire = parse(source).toModelJSON();
        const restored = fromModelJSON(wire);
        expect(restored.toText()).toBe(source);
        expect(JSON.parse(JSON.stringify(parseText(restored.toText()).toModelJSON()))).toEqual(
          JSON.parse(JSON.stringify(wire)),
        );
      }
    });

    it.skipIf(!schemasHaveNucleic)("validates emitted model JSON against the v1 schemas", () => {
      const validate = wireValidator();
      const sources = [
        "nucleic[DNA](direction=5->3){A-G-C-T}",
        "nucleic[siRNA](direction=3->5,N=OH,C=OH){A-U-G-C(m6A)}",
      ];
      for (const source of sources) {
        expect(validate(parse(source).toModelJSON()), source).toBe(true);
      }
    });
  });

  describe("renderers", () => {
    const source = "nucleic[siRNA](direction=5->3,N=OH,C=OH){A-U-G-C(m6A)}";

    it("renders MathML sequence typography with caps and modifications", () => {
      const xml = renderMathml(parse(source));
      expect(xml).toContain('<mi mathvariant="normal">nucleic</mi>');
      expect(xml).toContain("<mtext>siRNA</mtext>");
      expect(xml).toContain("<mtext>OH</mtext>");
      expect(xml).toContain("<mtext>A</mtext>");
      expect(xml).toContain("<mtext>C(m6A)</mtext>");
    });

    it("typesets bases in 5'->3' order even when the spelling is 3->5", () => {
      const xml = renderMathml(parse("nucleic(direction=3->5){A-U-G}"));
      expect(xml.indexOf("G")).toBeLessThan(xml.indexOf("A"));
    });

    it("renders HTML sequence typography with caps", () => {
      const html = parse(source).toHtml();
      expect(html).toContain('class="asciichem-nucleic-acid"');
      expect(html).toContain("OH-A-U-G-C(m6A)-OH");
    });

    it("renders LaTeX sequence typography with caps", () => {
      const tex = parse(source).toLatex();
      expect(tex).toContain("\\text{nucleic}");
      expect(tex).toContain("[siRNA]");
      expect(tex).toContain("OH-A-U-G-\\text{C(m6A)}-OH");
    });

    it("renders linear SVG sequence letter rows", () => {
      const svg = parse(source).toSvg();
      expect(svg).toContain("<svg");
      expect(svg).toContain("OH-A-U-G-C(m6A)-OH");
    });

    it("renders structural SVG via the linear fallback", () => {
      const svg = parse(source).toStructuralSvg();
      expect(svg).toContain("<svg");
      expect(svg).toContain("OH-A-U-G-C(m6A)-OH");
    });

    it("renders JATS without raising", () => {
      expect(() => parse(source).toJats()).not.toThrow();
    });
  });

  describe("CML round-trip", () => {
    const sources = [
      "nucleic[DNA](direction=5->3){A-G-C-T}",
      "nucleic[RNA](direction=5->3,N=OH,C=OH){A-U-G-C}",
      "nucleic[siRNA](direction=3->5){A-U-G-C(m6A)-A}",
    ];
    for (const source of sources) {
      it(`round-trips ${JSON.stringify(source)} via the aci: extension channel`, () => {
        expect(parseCmlToFormula(parse(source).toCml()).toText()).toBe(source);
      });
    }

    it("rides the aci:nucleic-acid channel", () => {
      const xml = parse("nucleic[DNA](direction=5->3){A-G-C-T}").toCml();
      expect(xml).toContain("<aci:nucleic-acid");
    });
  });

  describe("linter", () => {
    it("passes a well-formed nucleic acid", () => {
      const diagnostics = runLinter(parse("nucleic[DNA](direction=5->3){A-G-C-T}"));
      expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    });

    it("reports a base not allowed by the kind on a directly constructed model", () => {
      const node = new NucleicAcid("bad", "RNA", "5->3", undefined, undefined, [
        new NucleicBase("T"),
      ]);
      const formula = new Formula([node]);
      const errors = runLinter(formula).filter((d) => d.severity === "error");
      expect(errors.map((d) => d.message)).toContain(
        "nucleic-acid bad does not accept base T (mixed alphabets: RNA accepts A, C, G, U)",
      );
    });

    it("reports an unknown kind and invalid base on a directly constructed model", () => {
      const node = new NucleicAcid(
        "odd",
        "PNA" as unknown as NucleicKind,
        "5->3",
        undefined,
        undefined,
        [new NucleicBase("A")],
      );
      const formula = new Formula([node]);
      const errors = runLinter(formula).filter((d) => d.severity === "error");
      expect(errors.map((d) => d.message)).toContain(
        'nucleic-acid odd has unknown kind "PNA" (allowed: DNA, RNA)',
      );
    });

    it("does not crash other checks on a nucleic-acid node", () => {
      expect(() => runLinter(parse("nucleic[DNA](direction=5->3){A-G-C-T}"))).not.toThrow();
    });
  });

  describe("identity posture", () => {
    it("returns a sequence-level identity with the canonical HELM", () => {
      const node = nucleic("nucleic[DNA](direction=5->3){A-G-C-T}");
      const identity = identityFor(node);
      expect(identity.sequenceSha256).toBe(
        "8a92727d75b48ddb09eafc7a7e8e0834f7c175367c80a5cf9ac5a95d7ef43c08",
      );
      expect(identity.helm).toBe("DNA1{d(A)P.d(G)P.d(C)P.d(T)P}$$$$V2.0");
      expect(identity.inchi).toBeUndefined();
    });

    it("expands unmodified bases and derives InChI with expand true", () => {
      const node = nucleic("nucleic[DNA]{A-G}");
      let seen = "";
      const engine = {
        identity: (molecule: Molecule) => {
          seen = writeSmiles(molecule);
          return { inchi: "InChI=test", inchikey: "KEY-TEST" };
        },
      };
      const identity = identityFor(node, engine, true);
      expect(seen).toContain("P(O)(=O)");
      expect(identity.inchi).toBe("InChI=test");
      expect(identity.inchikey).toBe("KEY-TEST");
      expect(identity.sequenceSha256).toMatch(/^[0-9a-f]{64}$/);
    });

    it("rejects expansion of a modified base", () => {
      const node = nucleic("nucleic[DNA]{A-G}");
      node.bases[0].modification = "m6A";
      const engine = { identity: () => ({ inchi: "unused" }) };
      expect(() => identityFor(node, engine, true)).toThrow(/modified base/);
    });
  });
});
