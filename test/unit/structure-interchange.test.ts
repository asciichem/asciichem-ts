// Unit coverage for the structure-interchange feature set (#348):
// reaction atom maps, reaction SMILES, SMARTS, multi-record SDF, and
// XYZ coordinate records — the runtime surface around the shared
// corpus structure-interchange family. Real model instances
// throughout; CML rides the leptris engine after initCml().
import { beforeAll, describe, expect, it } from "vitest";
import "../../src/index.js";
import {
  Atom,
  Formula,
  Molecule,
  ParseError,
  Reaction,
  ReactionConditions,
  fromModelJSON,
  initCml,
  parse,
  parseCmlToFormula,
  parseReactionSmiles,
  parseSdf,
  parseSmarts,
  parseSmiles,
  parseXyz,
  writeReactionSmiles,
  writeSdf,
  writeSmiles,
  writeXyz,
} from "../../src/index.js";
import { runCli } from "../../src/cli.js";

beforeAll(async () => {
  await initCml();
});

describe("atom maps (#348)", () => {
  describe("canonical text", () => {
    it("parses @map(n) onto Atom.atomMap and round-trips", () => {
      const atom = (parse("C@map(1)").nodes[0] as Molecule).nodes[0] as Atom;
      expect(atom.atomMap).toBe("1");
      expect(parse("C@map(1)").toText()).toBe("C@map(1)");
    });

    it("carries a map alongside charge and isotope", () => {
      const formula = parse("^14C@map(7)");
      const atom = (formula.nodes[0] as Molecule).nodes[0] as Atom;
      expect(atom.isotope).toBe("14");
      expect(atom.atomMap).toBe("7");
      expect(formula.toText()).toBe("^14C@map(7)");
      const charged = parse("Fe^3+@map(12)");
      expect(((charged.nodes[0] as Molecule).nodes[0] as Atom).atomMap).toBe("12");
    });

    it("rejects an empty or non-numeric map", () => {
      expect(() => parse("C@map()")).toThrow(ParseError);
      expect(() => parse("C@map(x)")).toThrow(ParseError);
    });
  });

  describe("wire form", () => {
    it("emits atomMap and restores it from model JSON", () => {
      const formula = parse("C@map(1)-O");
      const json = JSON.parse(JSON.stringify(formula.toModelJSON())) as {
        nodes: [{ nodes: [{ atomMap?: string }] }];
      };
      expect(json.nodes[0].nodes[0].atomMap).toBe("1");
      expect(fromModelJSON(formula.toModelJSON()).toText()).toBe("C@map(1)-O");
    });
  });

  describe("CML", () => {
    it("carries the map through aci:atomMap", () => {
      const formula = parse("C@map(1)-O");
      const xml = formula.toCml();
      expect(xml).toContain('aci:atomMap="1"');
      expect(parseCmlToFormula(xml).toText()).toBe("C@map(1)-O");
    });

    it("round-trips a charged mapped atom", () => {
      const formula = parse("Fe^3+@map(12)");
      expect(formula.toCml()).toContain('aci:atomMap="12"');
      expect(parseCmlToFormula(formula.toCml()).toText()).toBe("Fe^3+@map(12)");
    });
  });

  describe("SMILES", () => {
    it("parses the bracket map :n onto Atom.atomMap", () => {
      const molecule = parseSmiles("[C:1]O").nodes[0] as Molecule;
      const atom = molecule.nodes[0] as Atom;
      expect(atom.atomMap).toBe("1");
      expect(typeof atom.atomMap).toBe("string");
    });

    it("writes the map back as :n with brackets", () => {
      expect(writeSmiles(parseSmiles("[C:1]O"))).toBe("[C:1]O");
      expect(writeSmiles(parseSmiles("[13CH4:9]"))).toBe("[13CH4:9]");
    });

    it("round-trips a mapped atom through the canonical text", () => {
      const molecule = parseSmiles("[C:1]O").nodes[0] as Molecule;
      expect(molecule.toText()).toBe("C@map(1)-O");
      expect(writeSmiles(parse(molecule.toText()))).toBe("[C:1]O");
    });

    it("rejects a colon without a map number", () => {
      expect(() => parseSmiles("[C:]")).toThrow(/atom-map number/);
    });
  });
});

describe("reaction SMILES and SMARTS (#348)", () => {
  describe("parseReactionSmiles", () => {
    it("parses reactants>agents>products into a forward Reaction", () => {
      const reaction = parseReactionSmiles("CCO>O>C=O");
      expect(reaction).toBeInstanceOf(Reaction);
      expect(reaction.arrow).toBe("forward");
      expect(reaction.reactants.map((term) => term.toText())).toEqual(["C-C-O"]);
      expect(reaction.products.map((term) => term.toText())).toEqual(["C=O"]);
      expect(reaction.conditions?.above).toBe("O");
    });

    it("parses an empty agents section (A>>B)", () => {
      const reaction = parseReactionSmiles("CCO>>C=O");
      expect(reaction.conditions?.above).toBeUndefined();
      expect(reaction.reactants).toHaveLength(1);
      expect(reaction.products).toHaveLength(1);
    });

    it("keeps dot-disconnected components as separate species", () => {
      expect(parseReactionSmiles("CCO.O>>C=O").reactants).toHaveLength(2);
    });

    it("preserves atom maps through the reaction", () => {
      const reaction = parseReactionSmiles("[CH3:1][OH:2]>>[CH3:1]O");
      const reactantAtoms = (reaction.reactants[0] as Molecule).nodes.filter(
        (node): node is Atom => node instanceof Atom,
      );
      const productAtoms = (reaction.products[0] as Molecule).nodes.filter(
        (node): node is Atom => node instanceof Atom,
      );
      expect(reactantAtoms.map((atom) => atom.atomMap)).toEqual(["1", "2"]);
      expect(productAtoms[0].atomMap).toBe("1");
      expect(reactantAtoms[0].toText()).toBe("C@map(1)");
    });

    it("rejects a single arrow, empty reactants, and empty products", () => {
      expect(() => parseReactionSmiles("CCO>C=O")).toThrow(/two '>'/);
      expect(() => parseReactionSmiles(">O>C=O")).toThrow(/at least one reactant/);
      expect(() => parseReactionSmiles("CCO>O>")).toThrow(/at least one reactant/);
    });
  });

  describe("writeReactionSmiles", () => {
    it("round-trips reaction SMILES with atom maps", () => {
      const source = "[CH3:1][OH:2]>>[CH3:1]O";
      expect(writeReactionSmiles(parseReactionSmiles(source))).toBe(source);
    });

    it("writes agents from the above-arrow condition", () => {
      expect(writeReactionSmiles(parse("C-C-O ->[O] C=O"))).toBe("CCO>O>C=O");
    });

    it("writes a reaction parsed from text through a Formula wrapper", () => {
      const reaction = parseReactionSmiles("CCO>O>C=O");
      expect(writeReactionSmiles(new Formula([reaction]))).toBe("CCO>O>C=O");
    });

    it("raises for arrows, below conditions, coefficients, and phase marks without a reaction SMILES form", () => {
      expect(() => writeReactionSmiles(parse("C-C-O <=> C=O"))).toThrow(/equilibrium arrows/);
      expect(() => writeReactionSmiles(parse("C-C-O ->[][heat] C=O"))).toThrow(/below the arrow/);
      expect(() => writeReactionSmiles(parse("2H_2 + O_2 -> 2H_2O"))).toThrow(
        /stoichiometric coefficient/,
      );
      expect(() => writeReactionSmiles(parse("Cu(s) -> Cu^2+"))).toThrow(
        /phase, or state mark/,
      );
    });

    it("raises when the agent condition is not a set of molecules", () => {
      const reaction = new Reaction(
        [parseSmiles("CCO").nodes[0] as Molecule],
        [parseSmiles("C=O").nodes[0] as Molecule],
        "forward",
        new ReactionConditions("heat"),
      );
      expect(() => writeReactionSmiles(reaction)).toThrow(/agent condition/);
    });
  });

  describe("parseSmarts", () => {
    it("accepts the SMILES-compatible subset", () => {
      expect(parseSmarts("CC(=O)O").toText()).toBe(parseSmiles("CC(=O)O").toText());
      expect(parseSmarts("[C:1]O").toText()).toBe("C@map(1)-O");
    });

    it("rejects query features explicitly instead of misreading them as SMILES", () => {
      for (const query of [
        "*CC",
        "[#6]C",
        "[NX3]",
        "[!C]",
        "[C,N]",
        "[C&N]",
        "CC~C",
        "[$(C)]",
        "[R]",
        "[h]",
      ]) {
        expect(() => parseSmarts(query), query).toThrow(ParseError);
        expect(() => parseSmarts(query), query).toThrow(/SMARTS/);
      }
    });

    it("rejects query features in parseSmiles too", () => {
      for (const query of ["*CC", "[#6]C", "[NX3]", "CC~C", "[R]", "[h]"]) {
        expect(() => parseSmiles(query), query).toThrow(/SMARTS/);
      }
    });
  });
});

describe("SDF multi-record interchange (#348)", () => {
  const ethanol = parseSmiles("CCO");
  const benzene = parseSmiles("c1ccccc1");

  it("writes one molblock record per structure, each ended by $$$$", () => {
    const sdf = writeSdf([ethanol, benzene]);
    expect(sdf.match(/^\$\$\$\$$/gm)?.length).toBe(2);
    expect(sdf.startsWith("\n  AsciiChem\n")).toBe(true);
    expect(sdf.endsWith("M  END\n$$$$\n")).toBe(true);
    expect(sdf).toContain("V2000");
  });

  it("accepts a single molecule, a formula, and a formula array", () => {
    expect(writeSdf(ethanol).match(/^\$\$\$\$$/gm)?.length).toBe(1);
    const expected = writeSdf(ethanol);
    expect(writeSdf(parseSmiles("CCO"))).toBe(expected);
    const formula = new Formula([ethanol.nodes[0]]);
    expect(writeSdf(formula)).toBe(expected);
    expect(writeSdf([formula])).toBe(expected);
  });

  it("raises for input with no SDF form", () => {
    expect(() => writeSdf([])).toThrow(/at least one/);
    expect(() => writeSdf(parse("H_2O -> H_2O"))).toThrow(/molecules only|no SDF form/);
  });

  it("parses every record into a Formula holding one Molecule", () => {
    const sdf = writeSdf([ethanol, benzene]);
    const formulas = parseSdf(sdf);
    expect(formulas).toHaveLength(2);
    expect(formulas.every((formula) => formula instanceof Formula)).toBe(true);
    expect(formulas.map((formula) => formula.nodes[0] instanceof Molecule)).toEqual([true, true]);
    expect(
      formulas.map((formula) =>
        (formula.nodes[0] as Molecule).nodes
          .filter((node): node is Atom => node instanceof Atom)
          .map((atom) => atom.element),
      ),
    ).toEqual([
      ["C", "C", "O"],
      ["C", "C", "C", "C", "C", "C"],
    ]);
  });

  it("round-trips the canonical SDF bytes", () => {
    const sdf = writeSdf([ethanol, benzene]);
    expect(writeSdf(parseSdf(sdf))).toBe(sdf);
  });

  it("parses a final record without a trailing delimiter and skips blank records", () => {
    const block = writeSdf(ethanol).replace(/\$\$\$$\n$/, "");
    const formulas = parseSdf(`${block}$$$$\n\n$$$$\n`);
    expect(formulas).toHaveLength(1);
  });

  it("raises for a malformed record", () => {
    expect(() => parseSdf("not a molfile\n")).toThrow(ParseError);
  });
});

describe("XYZ coordinate interchange (#348)", () => {
  const water =
    "3\nwater\nO 0.0 0.0 0.1173\nH 0.0 0.7572 -0.4692\nH 0.0 -0.7572 -0.4692\n";
  const canonicalWater =
    "3\n\nO 0.000000 0.000000 0.117300\nH 0.000000 0.757200 -0.469200\n" +
    "H 0.000000 -0.757200 -0.469200\n";

  describe("parseXyz", () => {
    it("parses atoms with x2/y2/z2 coordinates and no bonds", () => {
      const formulas = parseXyz(water);
      expect(formulas).toHaveLength(1);
      const molecule = formulas[0].nodes[0] as Molecule;
      expect(molecule.nodes.every((node) => node instanceof Atom)).toBe(true);
      const atoms = molecule.nodes as Atom[];
      expect(atoms.map((atom) => atom.element)).toEqual(["O", "H", "H"]);
      expect(atoms.map((atom) => [atom.x2, atom.y2, atom.z2])).toEqual([
        [0, 0, 0.1173],
        [0, 0.7572, -0.4692],
        [0, -0.7572, -0.4692],
      ]);
    });

    it("parses multiple concatenated records", () => {
      const source = `${water}1\nmethane\nC 0.0 0.0 0.0\n`;
      const formulas = parseXyz(source);
      expect(formulas).toHaveLength(2);
      const lastAtoms = (formulas[1].nodes[0] as Molecule).nodes as Atom[];
      expect(lastAtoms.map((atom) => atom.element)).toEqual(["C"]);
    });

    it("raises on malformed records", () => {
      expect(() => parseXyz("x\ncomment\n")).toThrow(/atom count/);
      expect(() => parseXyz("2\nno atoms\n")).toThrow(/comment line|expected 2 atom lines/);
      expect(() => parseXyz("1\ncomment\nC 0.0 0.0\n")).toThrow(/expected 'Element x y z'/);
      expect(() => parseXyz("1\ncomment\nC a b c\n")).toThrow(/not a number/);
      expect(() => parseXyz("1\ncomment\n9 0 0 0\n")).toThrow(/invalid element/);
      expect(() => parseXyz("1\n")).toThrow(/comment line/);
    });
  });

  describe("writeXyz", () => {
    it("writes the canonical record with a blank comment line and six decimals", () => {
      expect(writeXyz(parseXyz(water))).toBe(canonicalWater);
    });

    it("round-trips canonical XYZ bytes", () => {
      expect(writeXyz(parseXyz(canonicalWater))).toBe(canonicalWater);
    });

    it("emits the caller's comment line", () => {
      const out = writeXyz(parseXyz(water), "water");
      expect(out.split("\n")[1]).toBe("water");
    });

    it("accepts a molecule, a formula, or an array of either", () => {
      const formula = parseXyz(water)[0];
      const molecule = formula.nodes[0];
      expect(writeXyz(molecule)).toBe(canonicalWater);
      expect(writeXyz(formula)).toBe(canonicalWater);
      expect(writeXyz([molecule, molecule]).match(/^3$/gm)?.length).toBe(2);
    });

    it("writes the origin for atoms without coordinates", () => {
      const molecule = parseSmiles("CCO").nodes[0];
      const out = writeXyz(molecule);
      expect(out.split("\n")[0]).toBe("3");
      expect(out).toContain("C 0.000000 0.000000 0.000000\n");
    });

    it("raises for input with no XYZ form", () => {
      expect(() => writeXyz([])).toThrow(/at least one/);
      expect(() => writeXyz(parse("H_2O -> H_2O"))).toThrow(
        /single molecule|no XYZ form/,
      );
    });
  });
});

describe("CLI structure interchange", () => {
  async function run(argv: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
    let stdout = "";
    let stderr = "";
    const code = await runCli(argv, {
      out: (text) => {
        stdout += text;
      },
      err: (text) => {
        stderr += text;
      },
    });
    return { code, stdout, stderr };
  }

  it("detects reaction SMILES from the smiles grammar and writes reaction SMILES", async () => {
    const result = await run([
      "convert",
      "-i",
      "[CH3:1]O>>[CH3:1]C=O",
      "--from",
      "smiles",
      "-t",
      "reaction-smiles",
    ]);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("[CH3:1]O>>[CH3:1]C=O\n");
  });

  it("ingests reaction SMILES explicitly and renders canonical text", async () => {
    const result = await run([
      "convert",
      "-i",
      "CCO>O>C=O",
      "--from",
      "reaction-smiles",
      "-t",
      "text",
    ]);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("C-C-O ->[O] C=O\n");
  });

  it("emits reaction SMILES from parsed AsciiChem text", async () => {
    const result = await run(["convert", "-i", "C-C-O ->[O] C=O", "-t", "reaction-smiles"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("CCO>O>C=O\n");
  });

  it("accepts the SMILES-compatible SMARTS subset and rejects query features", async () => {
    const ok = await run(["convert", "-i", "CC(=O)O", "--from", "smarts", "-t", "smiles"]);
    expect(ok.code).toBe(0);
    expect(ok.stdout).toBe("CC(=O)O\n");
    const bad = await run(["convert", "-i", "*CC", "--from", "smarts", "-t", "text"]);
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain("SMARTS");
  });

  it("ingests multi-record SDF and emits one line per record", async () => {
    const sdf = writeSdf([parseSmiles("CCO"), parseSmiles("c1ccccc1")]);
    const result = await run(["convert", "-i", sdf, "--from", "sdf", "-t", "smiles"]);
    expect(result.code).toBe(0);
    expect(result.stdout.trimEnd().split("\n")).toEqual(["CCO", "c1ccccc1"]);
  });

  it("ingests XYZ and re-emits canonical XYZ", async () => {
    const xyz = "1\nmethane\nC 1.0 2.0 3.0\n";
    const result = await run(["convert", "-i", xyz, "--from", "xyz", "-t", "xyz"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("1\n\nC 1.000000 2.000000 3.000000\n");
  });

  it("emits SDF and XYZ from structure grammars", async () => {
    const sdf = await run(["convert", "-i", "CCO", "--from", "smiles", "-t", "sdf"]);
    expect(sdf.code).toBe(0);
    expect(sdf.stdout).toContain("M  END\n$$$$\n");
    const xyz = await run(["convert", "-i", "CCO", "--from", "smiles", "-t", "xyz"]);
    expect(xyz.code).toBe(0);
    expect(xyz.stdout.split("\n")[0]).toBe("3");
  });

  it("emits multi-record renderings in sequence", async () => {
    const xyz = "1\na\nH 0 0 0\n1\nb\nO 1 0 0\n";
    const result = await run(["convert", "-i", xyz, "--from", "xyz", "-t", "text"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("H@(0,0,0)\nO@(1,0,0)\n");
  });
});
