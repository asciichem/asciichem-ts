// Unit coverage for peptide nodes (grammar v0.14.0, asciichem-ruby#353)
// — the TypeScript mirror of the reference peptide spec: parsing,
// residue/modification validation, canonical Text round-trip, the v1
// wire contract, renderers, CML round-trip, linter diagnostics, and the
// identity posture.
import { beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import "../../src/index.js";
import { parseText } from "../../src/parser.js";
import { fromModelJSON } from "../../src/wire/from-wire.js";
import { ParseError } from "../../src/errors.js";
import { Formula, Molecule, Peptide, PeptideResidue } from "../../src/model.js";
import { runLinter } from "../../src/linter.js";
import { identityFor, rejectNotInchiAble } from "../../src/inchi.js";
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
const peptide = (source: string): Peptide => parseText(source).nodes[0] as Peptide;

const schemasHavePeptide = existsSync(join(modelSchemaDir(), "schemas", "v1", "peptide.yaml"));

describe("peptides (grammar v0.14.0)", () => {
  describe("parsing", () => {
    it("parses a peptide sequence with name, direction, and caps", () => {
      const node = peptide("peptide[glucagon](direction=N->C,N=H,C=OH){His-Ser-Gln-Gly}");
      expect(node).toBeInstanceOf(Peptide);
      expect(node.name).toBe("glucagon");
      expect(node.direction).toBe("N->C");
      expect(node.nCap).toBe("H");
      expect(node.cCap).toBe("OH");
      expect(node.residues.map((r) => r.code)).toEqual(["His", "Ser", "Gln", "Gly"]);
      expect(node.residues.map((r) => r.modification)).toEqual([
        undefined,
        undefined,
        undefined,
        undefined,
      ]);
    });

    it("defaults direction to N->C", () => {
      const node = peptide("peptide{His-Ser}");
      expect(node.direction).toBe("N->C");
      expect(node.name).toBeUndefined();
      expect(node.nCap).toBeUndefined();
      expect(node.cCap).toBeUndefined();
    });

    it("accepts direction C->N and keeps residue order authored", () => {
      const node = peptide("peptide(direction=C->N){Ala-Gly}");
      expect(node.direction).toBe("C->N");
      expect(node.residues.map((r) => r.code)).toEqual(["Ala", "Gly"]);
      expect(node.nToCResidues().map((r) => r.code)).toEqual(["Gly", "Ala"]);
    });

    it("parses D-residues as prefix modifications", () => {
      const node = peptide("peptide[d-Ala-d-Ala](direction=N->C){D-Ala-D-Ala}");
      expect(node.residues.map((r) => r.code)).toEqual(["Ala", "Ala"]);
      expect(node.residues.map((r) => r.modification)).toEqual(["D", "D"]);
      expect(node.residues[0]).toBeInstanceOf(PeptideResidue);
      expect(node.residues[0].code).toBe("Ala");
      expect(node.residues[0].modification).toBe("D");
    });

    it("parses N-terminal acetylation and C-terminal amidation", () => {
      const node = peptide("peptide(direction=N->C){Ac-Ala-Gly-Ala-NH2}");
      expect(node.residues.map((r) => r.code)).toEqual(["Ala", "Gly", "Ala"]);
      expect(node.residues.map((r) => r.modification)).toEqual(["Ac", undefined, "NH2"]);
    });

    it("parses every supported prefix and suffix modification", () => {
      const src =
        "peptide(direction=N->C){D-Ala-L-Ala-Ac-Ala-Boc-Ala-Fmoc-Ala-Ala-OH-Ala-NH2}";
      const node = peptide(src);
      expect(node.residues.map((r) => r.modification)).toEqual([
        "D",
        "L",
        "Ac",
        "Boc",
        "Fmoc",
        "OH",
        "NH2",
      ]);
      expect(node.residues.every((r) => r.code === "Ala")).toBe(true);
    });

    it("accepts the 20 standard residues plus Sec and Pyl", () => {
      const codes = [
        "Ala", "Arg", "Asn", "Asp", "Cys", "Gln", "Glu", "Gly", "His", "Ile",
        "Leu", "Lys", "Met", "Phe", "Pro", "Ser", "Thr", "Trp", "Tyr", "Val",
        "Sec", "Pyl",
      ];
      const node = peptide(`peptide(direction=N->C){${codes.join("-")}}`);
      expect(node.residues.map((r) => r.code)).toEqual(codes);
    });

    it("normalises whitespace around separators", () => {
      const node = peptide("peptide(direction=N->C){ His - Ser - Gln }");
      expect(node.residues.map((r) => r.code)).toEqual(["His", "Ser", "Gln"]);
    });

    it("accepts one-letter residue codes and maps them to three-letter codes", () => {
      const node = peptide("peptide(direction=N->C){H-S-Q-G}");
      expect(node.residues.map((r) => r.code)).toEqual(["His", "Ser", "Gln", "Gly"]);
      expect(node.residues.map((r) => r.modification)).toEqual([
        undefined,
        undefined,
        undefined,
        undefined,
      ]);
    });

    it("maps all 22 one-letter codes including Sec (U) and Pyl (O)", () => {
      const source = "peptide{A-R-N-D-C-Q-E-G-H-I-L-K-M-F-P-S-T-W-Y-V-U-O}";
      const expected = [
        "Ala", "Arg", "Asn", "Asp", "Cys", "Gln", "Glu", "Gly", "His", "Ile",
        "Leu", "Lys", "Met", "Phe", "Pro", "Ser", "Thr", "Trp", "Tyr", "Val",
        "Sec", "Pyl",
      ];
      const node = peptide(source);
      expect(node.residues.map((r) => r.code)).toEqual(expected);
    });

    it("supports prefix and suffix modifiers on one-letter residues", () => {
      const node = peptide("peptide(direction=N->C){D-Ala-Ac-G-S-NH2-A-U}");
      expect(node.residues.map((r) => r.code)).toEqual(["Ala", "Gly", "Ser", "Ala", "Sec"]);
      expect(node.residues.map((r) => r.modification)).toEqual([
        "D",
        "Ac",
        "NH2",
        undefined,
        undefined,
      ]);
    });

    it("resolves D/L as residues before one-letter tokens and modifiers before three-letter tokens", () => {
      // D-Ala is the D modification (three-letter residue follows).
      let node = peptide("peptide(direction=N->C){D-Ala-G}");
      expect(node.residues.map((r) => [r.code, r.modification])).toEqual([
        ["Ala", "D"],
        ["Gly", undefined],
      ]);

      // D-A-G is Asp-Ala-Gly (one-letter tokens follow).
      node = peptide("peptide(direction=N->C){D-A-G}");
      expect(node.residues.map((r) => r.code)).toEqual(["Asp", "Ala", "Gly"]);

      node = peptide("peptide(direction=N->C){A-D}");
      expect(node.residues.map((r) => r.code)).toEqual(["Ala", "Asp"]);

      node = peptide("peptide(direction=N->C){L}");
      expect(node.residues.map((r) => r.code)).toEqual(["Leu"]);
    });

    it("canonicalises one-letter residue input to three-letter text", () => {
      expect(parse("peptide{A-G}").toText()).toBe("peptide(direction=N->C){Ala-Gly}");
    });
  });

  describe("validation", () => {
    it("rejects an unknown residue token naming the token", () => {
      expect(() => parse("peptide(direction=N->C){His-Xyz-Gln}")).toThrow(
        /unknown peptide residue "Xyz"/,
      );
    });

    it("rejects lowercase residue codes", () => {
      expect(() => parse("peptide(direction=N->C){his}")).toThrow(
        /unknown peptide residue "his"/,
      );
    });

    it("rejects an unknown direction", () => {
      expect(() => parse("peptide(direction=5->3){Ala}")).toThrow(
        /peptide direction "5->3" is not supported/,
      );
    });

    it("rejects an unknown parameter key", () => {
      expect(() => parse("peptide(direction=N->C,foo=bar){Ala}")).toThrow(
        /peptide parameter "foo" is not supported/,
      );
    });

    it("rejects a missing body", () => {
      expect(() => parse("peptide(direction=N->C)")).toThrow(/peptide body is required/);
    });

    it("rejects an empty body", () => {
      expect(() => parse("peptide(direction=N->C){}")).toThrow(/peptide body is required/);
    });

    it("rejects empty residue tokens", () => {
      expect(() => parse("peptide(direction=N->C){Ala--Gly}")).toThrow(/empty residue token/);
      expect(() => parse("peptide(direction=N->C){Ala-}")).toThrow(/empty residue token/);
    });

    it("rejects a suffix modifier with no preceding residue", () => {
      expect(() => parse("peptide(direction=N->C){NH2-Ala}")).toThrow(
        /suffix modifier "NH2" has no preceding residue/,
      );
    });

    it("rejects a prefix modifier with no residue", () => {
      expect(() => parse("peptide(direction=N->C){Ala-Ac}")).toThrow(
        /modifier "Ac" has no residue/,
      );
    });

    it("names one-letter codes in the unknown-residue error", () => {
      expect(() => parse("peptide(direction=N->C){A-B-G}")).toThrow(
        /unknown peptide residue "B".*one-letter code such as A, G, S/,
      );
    });

    it("rejects stacking two prefix modifiers on one residue", () => {
      expect(() => parse("peptide(direction=N->C){D-Ac-Ala}")).toThrow(
        /modifier "D" has no residue before "Ac"/,
      );
    });

    it("rejects combining a prefix and a suffix on one residue", () => {
      expect(() => parse("peptide(direction=N->C){D-Ala-NH2}")).toThrow(
        /already carries modification "D".*"NH2"/,
      );
    });
  });

  describe("canonical Text round-trip", () => {
    const sources = [
      "peptide[glucagon](direction=N->C){His-Ser-Gln-Gly}",
      "peptide[d-Ala-d-Ala](direction=N->C,N=H,C=OH){D-Ala-D-Ala}",
      "peptide(direction=N->C){Ac-Ala-Gly-Ala-NH2}",
      "peptide(direction=C->N){Ala-Gly}",
      "peptide[P](direction=N->C,N=Ac,C=NH2){L-Ala-Boc-Gly-Ala-OH}",
    ];
    for (const source of sources) {
      it(`round-trips ${JSON.stringify(source)}`, () => {
        expect(parse(source).toText()).toBe(source);
      });
    }

    it("normalises authored parameter order to direction, N, C", () => {
      expect(parse("peptide(C=OH,N=H,direction=N->C){Ala}").toText()).toBe(
        "peptide(direction=N->C,N=H,C=OH){Ala}",
      );
    });

    it("normalises whitespace in the sequence", () => {
      expect(parse("peptide(direction=N->C){ His - Ser }").toText()).toBe(
        "peptide(direction=N->C){His-Ser}",
      );
    });
  });

  describe("model and wire contract", () => {
    it("exposes children as empty and labels diagnostics by name", () => {
      const node = peptide("peptide[glucagon](direction=N->C){His-Ser}");
      expect(node.children()).toEqual([]);
      expect(node.diagnosticLabel()).toBe("Peptide(glucagon)");
      expect(peptide("peptide{Ala}").diagnosticLabel()).toBe("Peptide(unnamed)");
    });

    it("emits the v1 peptide wire shape", () => {
      const json = parse(
        "peptide[glucagon](direction=N->C,N=H,C=OH){D-Ala-Gly-NH2}",
      ).toModelJSON() as { nodes: Record<string, unknown>[] };
      const node = json.nodes[0];
      expect(node).toMatchObject({
        type: "peptide",
        name: "glucagon",
        direction: "N->C",
        N: "H",
        C: "OH",
      });
      expect(node.residues).toEqual([
        { code: "Ala", modification: "D" },
        { code: "Gly", modification: "NH2" },
      ]);
    });

    it("omits absent optional fields", () => {
      const json = parse("peptide{His-Ser}").toModelJSON() as {
        nodes: Record<string, unknown>[];
      };
      const node = json.nodes[0];
      expect(Object.keys(node)).toEqual(["type", "direction", "residues"]);
      expect(node.residues).toEqual([{ code: "His" }, { code: "Ser" }]);
    });

    it("round-trips losslessly through model JSON", () => {
      const sources = [
        "peptide[glucagon](direction=N->C){His-Ser-Gln-Gly}",
        "peptide[d-Ala-d-Ala](direction=N->C,N=H,C=OH){D-Ala-D-Ala}",
        "peptide(direction=C->N){Ac-Ala-Gly-NH2}",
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

    it.skipIf(!schemasHavePeptide)("validates emitted model JSON against the v1 schemas", () => {
      const validate = wireValidator();
      const sources = [
        "peptide[glucagon](direction=N->C){His-Ser-Gln}",
        "peptide[d-Ala-d-Ala](direction=C->N,N=H,C=OH){D-Ala-Gly-NH2}",
      ];
      for (const source of sources) {
        expect(validate(parse(source).toModelJSON()), source).toBe(true);
      }
    });
  });

  describe("renderers", () => {
    const source = "peptide[glucagon](direction=N->C,N=H,C=OH){D-Ala-Gly-NH2}";

    it("renders MathML sequence typography with caps and modifications", () => {
      const xml = renderMathml(parse(source));
      expect(xml).toContain('<mi mathvariant="normal">peptide</mi>');
      expect(xml).toContain("<mtext>glucagon</mtext>");
      expect(xml).toContain("<mtext>H</mtext>");
      expect(xml).toContain("<mtext>D-Ala</mtext>");
      expect(xml).toContain("<mtext>Gly-NH2</mtext>");
      expect(xml).toContain("<mtext>OH</mtext>");
    });

    it("typesets residues in N->C order even when the spelling is C->N", () => {
      const xml = renderMathml(parse("peptide(direction=C->N){Ala-Gly}"));
      expect(xml.indexOf("Gly")).toBeLessThan(xml.indexOf("Ala"));
    });

    it("renders HTML sequence typography with caps", () => {
      const html = parse(source).toHtml();
      expect(html).toContain('class="asciichem-peptide"');
      expect(html).toContain("H-D-Ala-Gly-NH2-OH");
    });

    it("renders LaTeX sequence typography with caps", () => {
      const tex = parse(source).toLatex();
      expect(tex).toContain("\\text{peptide}");
      expect(tex).toContain("[glucagon]");
      expect(tex).toContain("H-D-Ala-Gly-NH2-OH");
    });

    it("renders linear SVG sequence letter rows", () => {
      const svg = parse(source).toSvg();
      expect(svg).toContain("<svg");
      expect(svg).toContain("H-D-Ala-Gly-NH2-OH");
    });

    it("renders structural SVG via the linear fallback", () => {
      const svg = parse(source).toStructuralSvg();
      expect(svg).toContain("<svg");
      expect(svg).toContain("H-D-Ala-Gly-NH2-OH");
    });

    it("renders JATS without raising", () => {
      expect(() => parse(source).toJats()).not.toThrow();
    });
  });

  describe("CML round-trip", () => {
    const sources = [
      "peptide[glucagon](direction=N->C){His-Ser-Gln-Gly}",
      "peptide[d-Ala-d-Ala](direction=N->C,N=H,C=OH){D-Ala-D-Ala}",
      "peptide(direction=C->N){Ac-Ala-Gly-NH2}",
    ];
    for (const source of sources) {
      it(`round-trips ${JSON.stringify(source)} via the aci: extension channel`, () => {
        expect(parseCmlToFormula(parse(source).toCml()).toText()).toBe(source);
      });
    }

    it("rides the aci:peptide channel", () => {
      const xml = parse("peptide(direction=N->C){Ala}").toCml();
      expect(xml).toContain("<aci:peptide");
    });
  });

  describe("linter", () => {
    it("passes a well-formed peptide", () => {
      const diagnostics = runLinter(parse("peptide(direction=N->C){D-Ala-Gly-NH2}"));
      expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    });

    it("reports an unknown residue code on a directly constructed model", () => {
      const node = new Peptide("bad", "N->C", undefined, undefined, [
        new PeptideResidue("Xyz"),
      ]);
      const formula = new Formula([node]);
      const errors = runLinter(formula).filter((d) => d.severity === "error");
      expect(errors.map((d) => d.message)).toContain(
        'peptide bad has unknown residue code "Xyz" (allowed: ' +
          "Ala, Arg, Asn, Asp, Cys, Gln, Glu, Gly, His, Ile, Leu, Lys, Met, Phe, Pro, Ser, Thr, Trp, Tyr, Val, Sec, Pyl)",
      );
    });

    it("does not crash other checks on a peptide node", () => {
      expect(() => runLinter(parse("peptide(direction=N->C){Ala-Gly}"))).not.toThrow();
    });
  });

  describe("identity posture", () => {
    it("returns a sequence-level identity with the canonical HELM", () => {
      const node = peptide("peptide(direction=N->C){Ala-Gly}");
      const identity = identityFor(node);
      expect(identity.sequenceSha256).toBe(
        "52fd2646260d209599bc94ac74603595599a3ce08b3a925f7a3efc190a3ea7ed",
      );
      expect(identity.helm).toBe("PEPTIDE1{A.G}$$$$V2.0");
      expect(identity.inchi).toBeUndefined();
    });

    it("keeps the engine-level not InChI-able rejection", () => {
      const node = peptide("peptide(direction=N->C){Ala-Gly}");
      expect(() => rejectNotInchiAble(node)).toThrow(/not InChI-able: peptide/);
    });

    it("expands to a structure and derives InChI with expand true", () => {
      const node = peptide("peptide(direction=N->C){Ala-Gly}");
      let seen = "";
      const engine = {
        identity: (molecule: Molecule) => {
          seen = writeSmiles(molecule);
          return { inchi: "InChI=test", inchikey: "KEY-TEST" };
        },
      };
      const identity = identityFor(node, engine, true);
      expect(seen).toBe("N[C@@H](C)C(=O)NCC(=O)O");
      expect(identity.inchi).toBe("InChI=test");
      expect(identity.inchikey).toBe("KEY-TEST");
      expect(identity.helm).toBe("PEPTIDE1{A.G}$$$$V2.0");
    });
  });
});
