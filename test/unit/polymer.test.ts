// Unit coverage for polymer nodes (grammar v0.14.0, asciichem-ruby#353)
// — the TypeScript mirror of the reference polymer spec: parsing,
// parameter/body validation, canonical Text round-trip, the v1 wire
// contract, renderers, CML round-trip, linter diagnostics, and the
// identity posture.
import { beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import "../../src/index.js";
import { parseText } from "../../src/parser.js";
import { fromModelJSON } from "../../src/wire/from-wire.js";
import { ParseError } from "../../src/errors.js";
import { Formula, Molecule, Polymer } from "../../src/model.js";
import { runLinter } from "../../src/linter.js";
import { identityFor, inchiEngine, setInchiEngine } from "../../src/inchi.js";
import { writeSmiles } from "../../src/smiles.js";
import { initCml, parseCmlToFormula } from "../../src/cml.js";
import { initJats } from "../../src/formatter/jats.js";
import { renderMathml } from "../../src/formatter/mathml.js";
import { runCli, type CliIo } from "../../src/cli.js";
import { modelSchemaDir, wireValidator } from "../conformance/schemas.js";

beforeAll(async () => {
  await initCml();
  await initJats();
});

const parse = (source: string): Formula => parseText(source);
const polymer = (source: string): Polymer => parseText(source).nodes[0] as Polymer;

const schemasHavePolymer = existsSync(join(modelSchemaDir(), "schemas", "v1", "polymer.yaml"));

describe("polymers (grammar v0.14.0)", () => {
  describe("parsing", () => {
    it("parses a single repeat-unit polymer with params", () => {
      const node = polymer("polymer[PE](n=1000,head=H,tail=H){CH_2-CH_2}");
      expect(node).toBeInstanceOf(Polymer);
      expect(node.name).toBe("PE");
      expect(node.params).toEqual({ n: "1000", head: "H", tail: "H" });
      expect(Object.keys(node.params)).toEqual(["n", "head", "tail"]);
      expect(node.blocks).toHaveLength(1);
      const block = node.blocks[0];
      expect(block.name).toBeUndefined();
      expect(block.count).toBeUndefined();
      expect(block.nodes.map((n) => n.toText())).toEqual(
        parse("CH_2-CH_2").nodes.map((n) => n.toText()),
      );
    });

    it("parses a polymer without a name or params", () => {
      const node = polymer("polymer{CH_2-CH_2}");
      expect(node.name).toBeUndefined();
      expect(node.params).toEqual({});
      expect(node.blocks).toHaveLength(1);
    });

    it("keeps authored params order and does not synthesize defaults", () => {
      const node = polymer("polymer[PEG](tail=OH,n=45){CH_2-CH_2-O}");
      expect(Object.keys(node.params)).toEqual(["tail", "n"]);
      expect(node.params).toEqual({ tail: "OH", n: "45" });
    });

    it("accepts every authorable parameter key", () => {
      const src =
        "polymer[P](n=10,head=H,tail=OH,dispersity=1.1,tacticity=atactic,type=block,ratio=1:1){CH_2-CH_2}";
      expect(polymer(src).params).toEqual({
        n: "10",
        head: "H",
        tail: "OH",
        dispersity: "1.1",
        tacticity: "atactic",
        type: "block",
        ratio: "1:1",
      });
    });

    it("parses block copolymers split on the adduct connective at brace depth 0", () => {
      const src =
        "polymer[PS-b-PMMA](n=2){block[PS](n=100){CH_2-CH(C_6H_5)} . block[PMMA](n=200){CH_2-C(CH_3)(CO_2CH_3)}}";
      const node = polymer(src);
      expect(node.blocks).toHaveLength(2);
      expect(node.blocks.map((b) => b.name)).toEqual(["PS", "PMMA"]);
      expect(node.blocks.map((b) => b.count)).toEqual(["100", "200"]);
      expect(node.blocks[0].nodes.map((n) => n.toText())).toEqual(
        parse("CH_2-CH(C_6H_5)").nodes.map((n) => n.toText()),
      );
    });

    it("parses a multiline block-copolymer body", () => {
      const src =
        "polymer[PS-b-PMMA](n=2){\n  block[PS](n=100){CH_2-CH_2} . block[PMMA](n=200){CH_2-CH_3}\n}";
      const node = polymer(src);
      expect(node.blocks.map((b) => b.name)).toEqual(["PS", "PMMA"]);
    });

    it("parses a block list inside nested repeat-unit braces without splitting them", () => {
      const src = "polymer[A](n=2){block[A1](n=5){(CH_2)_2} . block[A2](n=6){CH(Cl)}}";
      const node = polymer(src);
      expect(node.blocks.map((b) => b.name)).toEqual(["A1", "A2"]);
      expect(node.blocks[0].nodes.map((n) => n.toText())).toEqual(
        parse("(CH_2)_2").nodes.map((n) => n.toText()),
      );
    });

    it("parses a single named block without splitting", () => {
      const node = polymer("polymer[PE](n=3){block[PS](n=100){CH_2-CH_2}}");
      expect(node.blocks).toHaveLength(1);
      expect(node.blocks[0].name).toBe("PS");
      expect(node.blocks[0].count).toBe("100");
    });

    it("keeps an authored block count for the linter to judge", () => {
      const node = polymer("polymer[PE](n=3){block[PS](n=x){CH_2-CH_2}}");
      expect(node.blocks[0].count).toBe("x");
    });
  });

  describe("parameter and body validation", () => {
    it("rejects an unknown outer parameter key", () => {
      expect(() => parse("polymer[PE](n=10,foo=bar){CH_2-CH_2}")).toThrow(
        /polymer parameter "foo" is not supported/,
      );
    });

    it("rejects a malformed parameter (missing =)", () => {
      expect(() => parse("polymer[PE](n){CH_2-CH_2}")).toThrow(
        /polymer parameter "n" must be written as key=value/,
      );
    });

    it("rejects an empty parameter value", () => {
      expect(() => parse("polymer[PE](head=){CH_2-CH_2}")).toThrow(
        /polymer parameter "head" has an empty value/,
      );
    });

    it("rejects a missing body", () => {
      expect(() => parse("polymer[PE](n=10)")).toThrow(/polymer body is required/);
    });

    it("rejects an empty body", () => {
      expect(() => parse("polymer[PE](n=10){}")).toThrow(/polymer body is required/);
    });

    it("rejects an invalid repeat-unit fragment", () => {
      expect(() => parse("polymer[PE](n=10){H_(}")).toThrow(ParseError);
    });

    it("rejects a malformed block", () => {
      expect(() => parse("polymer[PE](n=2){blockX{CH_2}}")).toThrow(/malformed polymer block/);
    });

    it("rejects an unknown block parameter key", () => {
      expect(() => parse("polymer[PE](n=2){block[PS](m=1){CH_2}}")).toThrow(
        /polymer block parameter "m" is not supported/,
      );
    });

    it("rejects an empty block in the block list", () => {
      expect(() =>
        parse("polymer[PE](n=2){block[PS](n=1){CH_2} .  . block[PT](n=1){CH_3}}"),
      ).toThrow(/empty block/);
    });

    it("rejects a malformed block body", () => {
      expect(() => parse("polymer[PE](n=2){block[PS](n=1){H_(}}")).toThrow(ParseError);
    });
  });

  describe("canonical Text round-trip", () => {
    const sources = [
      "polymer[PE](n=1000,head=H,tail=H){CH_2-CH_2}",
      "polymer[PEG](n=45,head=CH_3,tail=OH){CH_2-CH_2-O}",
      "polymer[PVC](n=800){CH_2-CH(Cl)}",
      "polymer[PS-b-PMMA](n=2){block[PS](n=100){CH_2-CH(C_6H_5)} . block[PMMA](n=200){CH_2-C(CH_3)(CO_2CH_3)}}",
      "polymer[PE](n=3){block[PS](n=100){CH_2-CH_2}}",
      "polymer[PE]{CH_2-CH_2}",
    ];
    for (const source of sources) {
      it(`round-trips ${JSON.stringify(source)}`, () => {
        expect(parse(source).toText()).toBe(source);
      });
    }

    it("emits params in canonical order regardless of authored order", () => {
      expect(parse("polymer[PEG](tail=OH,n=45,head=CH_3){CH_2-CH_2-O}").toText()).toBe(
        "polymer[PEG](n=45,head=CH_3,tail=OH){CH_2-CH_2-O}",
      );
    });

    it("omits [name] and (params) when absent", () => {
      expect(parse("polymer[PE]{CH_2-CH_2}").toText()).toBe("polymer[PE]{CH_2-CH_2}");
      expect(parse("polymer(n=5){CH_2-CH_2}").toText()).toBe("polymer(n=5){CH_2-CH_2}");
      expect(parse("polymer{CH_2-CH_2}").toText()).toBe("polymer{CH_2-CH_2}");
    });

    it("normalises body whitespace", () => {
      expect(parse("polymer[PE](n=10){ CH_2-CH_2 }").toText()).toBe(
        "polymer[PE](n=10){CH_2-CH_2}",
      );
    });
  });

  describe("model and wire contract", () => {
    it("exposes children as empty so linters skip repeat units", () => {
      expect(polymer("polymer[PE](n=10){CH_2-CH_2}").children()).toEqual([]);
    });

    it("labels diagnostics with the polymer name", () => {
      expect(polymer("polymer[PE](n=10){CH_2-CH_2}").diagnosticLabel()).toBe("Polymer(PE)");
      expect(polymer("polymer(n=10){CH_2-CH_2}").diagnosticLabel()).toBe("Polymer(unnamed)");
    });

    it("emits the v1 polymer wire shape", () => {
      const json = parse("polymer[PE](n=1000,head=H,tail=H){CH_2-CH_2}").toModelJSON() as {
        nodes: [Record<string, unknown> & { blocks: { nodes: { type: string }[] }[] }];
      };
      const node = json.nodes[0];
      expect(node).toMatchObject({
        type: "polymer",
        name: "PE",
        params: { n: "1000", head: "H", tail: "H" },
      });
      expect(node.blocks).toHaveLength(1);
      expect(node.blocks[0]).not.toHaveProperty("name");
      expect(node.blocks[0]).not.toHaveProperty("count");
      expect(node.blocks[0].nodes[0].type).toBe("molecule");
    });

    it("omits params when none are authored", () => {
      const json = parse("polymer{CH_2-CH_2}").toModelJSON() as { nodes: Record<string, unknown>[] };
      const node = json.nodes[0];
      expect(node).not.toHaveProperty("params");
      expect(node).not.toHaveProperty("name");
    });

    it("emits block names and counts", () => {
      const json = parse(
        "polymer[PS-b-PMMA](n=2){block[PS](n=100){CH_2-CH_2} . block[PMMA](n=200){CH_2-CH_3}}",
      ).toModelJSON() as { nodes: { blocks: { name?: string; count?: string }[] }[] };
      const blocks = json.nodes[0].blocks;
      expect(blocks.map((block) => [block.name, block.count])).toEqual([
        ["PS", "100"],
        ["PMMA", "200"],
      ]);
    });

    it("round-trips losslessly through model JSON", () => {
      const sources = [
        "polymer[PE](n=1000,head=H,tail=H){CH_2-CH_2}",
        "polymer[PS-b-PMMA](n=2){block[PS](n=100){CH_2-CH(C_6H_5)} . block[PMMA](n=200){CH_2-C(CH_3)(CO_2CH_3)}}",
        "polymer[PE]{CH_2-CH_2}",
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

    it.skipIf(!schemasHavePolymer)("validates emitted model JSON against the v1 schemas", () => {
      const validate = wireValidator();
      const sources = [
        "polymer[PE](n=1000,head=H,tail=H){CH_2-CH_2}",
        "polymer[PS-b-PMMA](n=2){block[PS](n=100){CH_2-CH(C_6H_5)} . block[PMMA](n=200){CH_2-C(CH_3)(CO_2CH_3)}}",
        "polymer[PE]{CH_2-CH_2}",
      ];
      for (const source of sources) {
        expect(validate(parse(source).toModelJSON()), source).toBe(true);
      }
    });
  });

  describe("renderers", () => {
    const source = "polymer[PE](n=1000,head=H,tail=H){CH_2-CH_2}";

    it("renders MathML repeat-unit bracket notation with a subscript", () => {
      const xml = renderMathml(parse(source));
      expect(xml).toContain('<mi mathvariant="normal">polymer</mi>');
      expect(xml).toContain("<mtext>PE</mtext>");
      expect(xml).toContain("<msub>");
      expect(xml).toContain("<mn>1000</mn>");
    });

    it("renders MathML blocks joined by the adduct connective", () => {
      const xml = renderMathml(
        parse(
          "polymer[PS-b-PMMA](n=2){block[PS](n=100){CH_2-CH_2} . block[PMMA](n=200){CH_2-CH_3}}",
        ),
      );
      expect(xml).toContain("·");
      expect(xml).toContain("<mn>100</mn>");
      expect(xml).toContain("<mn>200</mn>");
    });

    it("typesets unknown n as an identifier subscript", () => {
      const xml = renderMathml(parse("polymer[PE](n=unknown){CH_2-CH_2}"));
      expect(xml).toContain("<msub>");
      expect(xml).toContain('<mi mathvariant="normal">unknown</mi>');
    });

    it("renders HTML bracket notation with a subscript", () => {
      const html = parse(source).toHtml();
      expect(html).toContain('class="asciichem-polymer"');
      expect(html).toContain("[CH<sub>2</sub>-CH<sub>2</sub>]<sub>1000</sub>");
    });

    it("renders HTML blocks joined by the middot connective", () => {
      const html = parse("polymer[P](n=2){block[A](n=10){CH_2} . block[B](n=20){CH_3}}").toHtml();
      expect(html).toContain("&middot;");
      expect(html).toContain("<sub>10</sub>");
      expect(html).toContain("<sub>20</sub>");
    });

    it("renders LaTeX bracket notation with a subscript", () => {
      const tex = parse(source).toLatex();
      expect(tex).toContain("\\text{polymer}");
      expect(tex).toContain("[PE]");
      expect(tex).toContain("[CH2-CH2]_{1000}");
    });

    it("renders LaTeX blocks with the cdot connective", () => {
      const tex = parse("polymer[P](n=2){block[A](n=10){CH_2} . block[B](n=20){CH_3}}").toLatex();
      expect(tex).toContain("\\cdot ");
      expect(tex).toContain("_{10}");
      expect(tex).toContain("_{20}");
    });

    it("renders linear SVG repeat-unit glyph text", () => {
      const svg = parse(source).toSvg();
      expect(svg).toContain("<svg");
      expect(svg).toContain("[CH_2-CH_2]_1000");
    });

    it("renders structural SVG via the linear fallback", () => {
      const svg = parse(source).toStructuralSvg();
      expect(svg).toContain("<svg");
      expect(svg).toContain("[CH_2-CH_2]_1000");
    });

    it("renders JATS without raising", () => {
      expect(() => parse(source).toJats()).not.toThrow();
    });

    it("produces deterministic output across runs", () => {
      const src =
        "polymer[PS-b-PMMA](n=2){block[PS](n=100){CH_2-CH_2} . block[PMMA](n=200){CH_2-CH_3}}";
      const outputs = () => [
        renderMathml(parse(src)),
        parse(src).toHtml(),
        parse(src).toLatex(),
        parse(src).toSvg(),
        parse(src).toCml(),
        JSON.stringify(parse(src).toModelJSON()),
      ];
      expect(outputs()).toEqual(outputs());
    });
  });

  describe("CML round-trip", () => {
    const sources = [
      "polymer[PE](n=1000,head=H,tail=H){CH_2-CH_2}",
      "polymer[PVC](n=800){CH_2-CH(Cl)}",
      "polymer[PS-b-PMMA](n=2){block[PS](n=100){CH_2-CH(C_6H_5)} . block[PMMA](n=200){CH_2-C(CH_3)(CO_2CH_3)}}",
      "polymer[PE]{CH_2-CH_2}",
    ];
    for (const source of sources) {
      it(`round-trips ${JSON.stringify(source)} via the aci: extension channel`, () => {
        expect(parseCmlToFormula(parse(source).toCml()).toText()).toBe(source);
      });
    }

    it("rides the aci:polymer channel (no native polymer wire)", () => {
      const xml = parse("polymer[PE](n=10){CH_2-CH_2}").toCml();
      expect(xml).toContain("<aci:polymer");
      expect(xml).toContain('xmlns:aci="https://asciichem.org/cml-ext"');
    });
  });

  describe("linter", () => {
    const errors = (source: string) =>
      runLinter(parse(source)).filter((diagnostic) => diagnostic.severity === "error");

    it("passes a polymer with a positive integer n", () => {
      expect(errors("polymer[PE](n=1000){CH_2-CH_2}")).toEqual([]);
    });

    it("passes n=unknown", () => {
      expect(errors("polymer[PE](n=unknown){CH_2-CH_2}")).toEqual([]);
    });

    it("reports a missing n", () => {
      expect(errors("polymer[PE]{CH_2-CH_2}").map((d) => d.message)).toContain(
        "polymer PE needs a degree of polymerization (n=positive integer or unknown)",
      );
    });

    it("reports zero as an invalid degree of polymerization", () => {
      expect(errors("polymer[PE](n=0){CH_2-CH_2}").map((d) => d.message)).toContain(
        'polymer PE has invalid degree of polymerization "0" (n=positive integer or unknown)',
      );
    });

    it("reports a leading-zero degree of polymerization", () => {
      expect(errors("polymer[PE](n=007){CH_2-CH_2}").map((d) => d.message)).toContain(
        'polymer PE has invalid degree of polymerization "007" (n=positive integer or unknown)',
      );
    });

    it("reports a non-numeric degree of polymerization", () => {
      expect(errors("polymer[PE](n=many){CH_2-CH_2}").map((d) => d.message)).toContain(
        'polymer PE has invalid degree of polymerization "many" (n=positive integer or unknown)',
      );
    });

    it("reports an invalid block count", () => {
      const src = "polymer[PE](n=2){block[PS](n=x){CH_2-CH_2}}";
      expect(errors(src).map((d) => d.message)).toContain(
        'polymer PE has invalid block count "x" (positive integer or unknown)',
      );
    });

    it("accepts a block count of unknown and a plain uncounted block", () => {
      expect(errors("polymer[PE](n=2){block[PS](n=unknown){CH_2-CH_2}}")).toEqual([]);
      expect(errors("polymer[PE](n=2){block[PS]{CH_2-CH_2}}")).toEqual([]);
    });

    it("names an unnamed polymer in the diagnostic", () => {
      expect(errors("polymer{CH_2-CH_2}")[0].node?.diagnosticLabel()).toBe("Polymer(unnamed)");
    });

    it("does not run element or valence checks inside repeat units", () => {
      // `Xx` inside a repeat unit is not walked: children are empty.
      expect(runLinter(parse("polymer[PE](n=10){Xx-Xx}"))).toEqual([]);
    });
  });

  describe("identity posture", () => {
    it("returns a sequence-level identity for a polymer", () => {
      const node = polymer("polymer[PE](n=unknown){CH_2-CH_2}");
      const identity = identityFor(node);
      expect(identity.sequenceSha256).toBe(
        "56312405673e596cdba7d70c0883d459089bb4bfa6dbc48b921dd9395582efaa",
      );
      expect(identity.helm).toBeNull();
      expect(identity.inchi).toBeUndefined();
    });

    it("returns the sequence digest of the canonical text", () => {
      const node = polymer("polymer[PE](n=10){CH_2-CH_2}");
      const identity = identityFor(node);
      expect(identity.sequenceSha256).toBe(
        "61d136f2323796a6ce9e88803f48b2a42ad792f8e429feac91a7027300f885c6",
      );
      expect(identity.helm).toBeNull();
    });

    it("returns a sequence-level identity even when no engine is configured", () => {
      const previous = inchiEngine();
      setInchiEngine(undefined);
      try {
        const identity = identityFor(polymer("polymer[PE](n=10){CH_2-CH_2}"));
        expect(identity.sequenceSha256).toMatch(/^[0-9a-f]{64}$/);
      } finally {
        setInchiEngine(previous);
      }
    });

    it("expands a fixed-n single-block polymer with expand true", () => {
      const node = polymer("polymer[PE](n=2,head=H,tail=H){CH_2-CH_2}");
      let seen = "";
      const engine = {
        identity: (molecule: Molecule) => {
          seen = writeSmiles(molecule);
          return { inchi: "InChI=test", inchikey: "KEY-TEST" };
        },
      };
      const identity = identityFor(node, engine, true);
      expect(seen).toBe("CCCC");
      expect(identity.inchi).toBe("InChI=test");
      expect(identity.inchikey).toBe("KEY-TEST");
      expect(identity.sequenceSha256).toMatch(/^[0-9a-f]{64}$/);
    });

    it("rejects expansion of an unknown or block polymer", () => {
      const engine = { identity: () => ({ inchi: "unused" }) };
      expect(() =>
        identityFor(polymer("polymer[PE](n=unknown){CH_2-CH_2}"), engine, true),
      ).toThrow(/cannot expand polymer: degree of polymerization/);

      const block =
        "polymer[PS-b-PMMA](n=2){block[PS](n=1){CH_2-CH_2} . block[PMMA](n=1){CH_2-CH_2}}";
      expect(() => identityFor(polymer(block), engine, true)).toThrow(
        /only a single plain repeat-unit block/,
      );
    });

    it("prints a sequence identity for polymers, peptides, and nucleic acids", async () => {
      const cases: [string, string][] = [
        [
          "peptide(direction=N->C){Ala-Gly}",
          "sequence-sha256: 52fd2646260d209599bc94ac74603595599a3ce08b3a925f7a3efc190a3ea7ed\n" +
            "helm: PEPTIDE1{A.G}$$$$V2.0\n",
        ],
        [
          "nucleic[DNA](direction=5->3){A-G-C-T}",
          "sequence-sha256: 8a92727d75b48ddb09eafc7a7e8e0834f7c175367c80a5cf9ac5a95d7ef43c08\n" +
            "helm: DNA1{d(A)P.d(G)P.d(C)P.d(T)P}$$$$V2.0\n",
        ],
        [
          "polymer[PE](n=10){CH_2-CH_2}",
          "sequence-sha256: 61d136f2323796a6ce9e88803f48b2a42ad792f8e429feac91a7027300f885c6\n",
        ],
      ];
      for (const [source, expected] of cases) {
        let out = "";
        let err = "";
        const io: CliIo = {
          out: (text) => {
            out += text;
          },
          err: (text) => {
            err += text;
          },
        };
        const code = await runCli(["identity", "-i", source], io);
        expect(code, source).toBe(0);
        expect(out, source).toBe(expected);
        expect(err, source).toBe("");
      }
    });
  });
});
