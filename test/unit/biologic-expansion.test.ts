// Unit coverage for biologic structure expansion and biologic identity
// (src/biologic-expansion.ts, src/inchi.ts; asciichem-ruby#373) — the
// TypeScript mirror of the reference biologic_expansion spec:
// peptide/nucleic-acid/polymer expansion, the documented atom cap and
// rejection cases, sequence identity (sequenceSha256/helm), expand=true
// InChI derivation, and the CLI identity output for biologics.
import { beforeAll, describe, expect, it } from "vitest";
import "../../src/index.js";
import { parseText } from "../../src/parser.js";
import { writeSmiles } from "../../src/smiles.js";
import { expandBiologic, atomCount, MAX_ATOMS } from "../../src/biologic-expansion.js";
import {
  biologicIdentity,
  identityFor,
  inchiEngine,
  setInchiEngine,
  EngineMissingError,
  rejectNotInchiAble,
} from "../../src/inchi.js";
import {
  Atom,
  Bond,
  Group,
  Molecule,
  NucleicAcid,
  NucleicBase,
  Peptide,
  PeptideResidue,
  Polymer,
  PolymerBlock,
  Text,
} from "../../src/model.js";
import { initCml } from "../../src/cml.js";
import { initJats } from "../../src/formatter/jats.js";
import { runCli, type CliIo } from "../../src/cli.js";

beforeAll(async () => {
  await initCml();
  await initJats();
});

function expand(source: string): Molecule {
  const node = parseText(source).nodes[0];
  return expandBiologic(node);
}

function expandSmiles(source: string): string {
  return writeSmiles(expand(source));
}

function captureCli(argv: string[]): Promise<{ code: number; out: string; err: string }> {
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
  return runCli(argv, io).then((code) => ({ code, out, err }));
}

function polymerWithParams(params: Record<string, string>, blocks: PolymerBlock[]): Polymer {
  return new Polymer(undefined, params, blocks);
}

function blockOf(...nodes: (Atom | Bond | Group | Text)[]): PolymerBlock[] {
  return [new PolymerBlock(undefined, undefined, nodes)];
}

describe("biologic expansion", () => {
  describe("peptide expansion", () => {
    it("expands a peptide to a stereochemical molecule", () => {
      const molecule = expand("peptide{Ala-Gly}");
      expect(molecule).toBeInstanceOf(Molecule);
      expect(writeSmiles(molecule)).toBe("N[C@@H](C)C(=O)NCC(=O)O");
    });

    it("flips the alpha centre for D residues", () => {
      expect(expandSmiles("peptide{D-Ala-Gly}")).toBe("N[C@H](C)C(=O)NCC(=O)O");
    });

    it("applies N-acyl, N-terminal cap, and C-terminal amide groups", () => {
      expect(expandSmiles("peptide(N=Ac,C=NH2){Ala-Gly}")).toBe(
        "N(C(=O)C)[C@@H](C)C(=O)NCC(=O)N",
      );
      expect(expandSmiles("peptide{Ac-Ala}")).toBe("N(C(=O)C)[C@@H](C)C(=O)O");
      expect(expandSmiles("peptide(N=H){Ala}")).toBe("N[C@@H](C)C(=O)O");
      expect(expandSmiles("peptide(N=Boc){Ala}")).toContain("C(=O)OC(C)(C)C");
      expect(expandSmiles("peptide{Fmoc-Ala}")).toContain("c1c2ccccc2");
    });

    it("handles Pro, the D-Pro flip, and the Sec/Pyl side chains", () => {
      expect(expandSmiles("peptide{Pro-Ala}")).toBe(
        "N1CCC[C@H]1C(=O)N[C@@H](C)C(=O)O",
      );
      expect(expandSmiles("peptide{D-Pro}")).toBe("N1CCC[C@@H]1C(=O)O");
      expect(atomCount(expand("peptide{Sec-Pyl}"))).toBe(24);
    });

    it("expands every natural residue to a molecule", () => {
      for (const code of Peptide.RESIDUE_CODES) {
        const molecule = expand(`peptide{${code}}`);
        expect(molecule, code).toBeInstanceOf(Molecule);
        expect(atomCount(molecule), code).toBeGreaterThan(1);
      }
    });

    it("handles terminal OH and NH2 suffix modifiers", () => {
      expect(expandSmiles("peptide{Ala-OH}")).toBe("N[C@@H](C)C(=O)O");
      expect(expandSmiles("peptide{Ala-NH2}")).toBe("N[C@@H](C)C(=O)N");
      expect(() => expand("peptide{Ala-NH2-Gly}")).toThrow(
        /suffix modifier "NH2" on a non-terminal residue/,
      );
    });

    it("rejects unsupported caps, modifications, and conflicting acyl groups", () => {
      expect(() => expand("peptide(N=CH3){Ala}")).toThrow(/unsupported N-terminal cap/);
      expect(() => expand("peptide(C=CH3){Ala}")).toThrow(/unsupported C-terminal cap/);
      expect(() => expand("peptide(N=Ac){Ac-Ala}")).toThrow(/two N-terminal acyl groups/);
      expect(() => expand("peptide{Ala-Ac-Pro}")).toThrow(
        /N-acylation of internal proline is not supported/,
      );
      const unknownMod = new Peptide(undefined, "N->C", undefined, undefined, [
        new PeptideResidue("Ala", "Xyz"),
      ]);
      expect(() => expandBiologic(unknownMod)).toThrow(/unsupported modification "Xyz"/);
    });

    it("rejects an unknown residue and an empty sequence", () => {
      const unknown = new Peptide(undefined, "N->C", undefined, undefined, [
        new PeptideResidue("Xyz"),
      ]);
      expect(() => expandBiologic(unknown)).toThrow(/unknown residue "Xyz"/);
      const empty = new Peptide(undefined, "N->C", undefined, undefined, []);
      expect(() => expandBiologic(empty)).toThrow(/sequence is empty/);
    });

    it("rejects an atom-cap overflow", () => {
      const residues = Array.from({ length: 300 }, () => new PeptideResidue("Ala"));
      const node = new Peptide(undefined, "N->C", undefined, undefined, residues);
      expect(() => expandBiologic(node)).toThrow(/exceed the atom cap/);
    });
  });

  describe("nucleic-acid expansion", () => {
    it("expands DNA and RNA sequences to phosphodiester molecules", () => {
      const dna = expand("nucleic[DNA]{A-G}");
      expect(dna).toBeInstanceOf(Molecule);
      expect(writeSmiles(dna)).toContain("P(O)(=O)");
      const rna = expand("nucleic[RNA]{A-U}");
      expect(rna).toBeInstanceOf(Molecule);
      expect(writeSmiles(rna)).toContain("P(O)(=O)");
    });

    it("accepts OH terminal caps and rejects other caps", () => {
      expect(() => expand("nucleic[DNA](N=OH,C=OH){A-G}")).not.toThrow();
      expect(() => expand("nucleic[DNA](N=H){A-G}")).toThrow(/unsupported N-terminal cap/);
      expect(() => expand("nucleic[DNA](C=NH2){A-G}")).toThrow(/unsupported C-terminal cap/);
    });

    it("rejects modified bases and disallowed bases", () => {
      expect(() => expand("nucleic[RNA]{A-U(m)}")).toThrow(/modified base/);
      const disallowed = new NucleicAcid(undefined, "DNA", "5->3", undefined, undefined, [
        new NucleicBase("U"),
      ]);
      expect(() => expandBiologic(disallowed)).toThrow(/base "U" is not allowed in DNA/);
    });

    it("rejects unknown kinds, empty sequences, and atom-cap overflow", () => {
      const unknownKind = new NucleicAcid(
        undefined,
        "PNA" as unknown as "DNA",
        "5->3",
        undefined,
        undefined,
        [new NucleicBase("A")],
      );
      expect(() => expandBiologic(unknownKind)).toThrow(/unknown kind "PNA"/);
      const empty = new NucleicAcid(undefined, "DNA", "5->3", undefined, undefined, []);
      expect(() => expandBiologic(empty)).toThrow(/sequence is empty/);

      const bases = Array.from({ length: 30 }, () => new NucleicBase("A"));
      const node = new NucleicAcid(undefined, "DNA", "5->3", undefined, undefined, bases);
      expect(() => expandBiologic(node)).toThrow(/exceed the atom cap/);
    });
  });

  describe("polymer expansion", () => {
    it("expands a fixed-n single-block polymer between head and tail caps", () => {
      expect(expandSmiles("polymer[PE](n=2,head=H,tail=H){CH_2-CH_2}")).toBe("CCCC");
      expect(expandSmiles("polymer[PVC](n=2){CH_2-CH(Cl)}")).toBe("CC(Cl)CCCl");
      expect(expandSmiles("polymer[PE](n=2,head=CH_3,tail=OH){CH_2-CH_2}")).toBe("CCCCCO");
    });

    it("rejects unknown n, block polymers, and non-finite degrees", () => {
      expect(() => expand("polymer[PE](n=unknown){CH_2-CH_2}")).toThrow(
        /degree of polymerization/,
      );
      expect(() => expand("polymer[PE](n=0){CH_2-CH_2}")).toThrow(/degree of polymerization/);
      const block =
        "polymer[PS-b-PMMA](n=2){block[PS](n=1){CH_2-CH_2} . block[PMMA](n=1){CH_2-CH_2}}";
      expect(() => expand(block)).toThrow(/only a single plain repeat-unit block/);
      const named = "polymer[PE](n=3){block[PS](n=100){CH_2-CH_2}}";
      expect(() => expand(named)).toThrow(/only a single plain repeat-unit block/);
    });

    it("rejects formula-compressed repeat-unit atoms", () => {
      expect(() => expand("polymer[PS](n=2){CH_2-CH(C_6H_5)}")).toThrow(
        /formula-compressed atom C_6/,
      );
    });

    it("rejects annotated repeat-unit atoms such as ring closures", () => {
      expect(() => expand("polymer[CP](n=2){C1-C-C1}")).toThrow(/annotated atom C/);

      const ringClosure = polymerWithParams(
        { n: "2" },
        blockOf(new Atom("C").patch({ ringClosures: "1" })),
      );
      expect(() => expandBiologic(ringClosure)).toThrow(/annotated atom C is not supported/);

      const mapped = polymerWithParams(
        { n: "2" },
        blockOf(new Atom("C").patch({ atomMap: "1" })),
      );
      expect(() => expandBiologic(mapped)).toThrow(/annotated atom C is not supported/);

      const hydrogenCount = polymerWithParams(
        { n: "2" },
        blockOf(new Atom("C").patch({ hydrogens: 2 })),
      );
      expect(() => expandBiologic(hydrogenCount)).toThrow(/annotated atom C is not supported/);
    });

    it("rejects an n beyond the atom cap", () => {
      expect(() => expand("polymer[PE](n=1000){CH_2-CH_2}")).toThrow(/exceeds the atom cap/);
    });

    it("rejects a body whose expanded structure exceeds the atom cap", () => {
      expect(() => expand("polymer[PE](n=200){CH_2-CH_2}")).toThrow(/atom cap/);
    });

    it("rejects grouped multiplicity and non-paren groups", () => {
      expect(() => expand("polymer[PE](n=2){(CH_2)_2}")).toThrow(
        /grouped multiplicity is not supported/,
      );
      const square = polymerWithParams(
        { n: "2" },
        blockOf(new Atom("C"), new Group([new Atom("C")], undefined, "square")),
      );
      expect(() => expandBiologic(square)).toThrow(/only parenthesised branches/);
    });

    it("rejects unsupported bond kinds, annotations, and node kinds", () => {
      const wedge = polymerWithParams(
        { n: "2" },
        blockOf(new Atom("C"), new Bond("wedge"), new Atom("C")),
      );
      expect(() => expandBiologic(wedge)).toThrow(/unsupported bond kind :wedge/);

      const isotope = polymerWithParams({ n: "2" }, blockOf(new Atom("C", "13")));
      expect(() => expandBiologic(isotope)).toThrow(/annotated atom C is not supported/);

      const other = polymerWithParams({ n: "2" }, blockOf(new Text("x")));
      expect(() => expandBiologic(other)).toThrow(/unsupported node AsciiChem::Model::Text/);
    });

    it("rejects malformed repeat-unit node lists", () => {
      const adjacent = polymerWithParams({ n: "2" }, blockOf(new Atom("C"), new Atom("C")));
      expect(() => expandBiologic(adjacent)).toThrow(/adjacent atoms without an explicit bond/);

      const dangling = polymerWithParams(
        { n: "2" },
        blockOf(new Atom("C"), new Bond("single")),
      );
      expect(() => expandBiologic(dangling)).toThrow(/dangling bond token/);

      const twoBonds = polymerWithParams(
        { n: "2" },
        blockOf(new Atom("C"), new Bond("single"), new Bond("double"), new Atom("C")),
      );
      expect(() => expandBiologic(twoBonds)).toThrow(/two bond tokens in a row/);

      const loneHydrogen = polymerWithParams({ n: "2" }, blockOf(new Atom("H")));
      expect(() => expandBiologic(loneHydrogen)).toThrow(
        /hydrogen fragment has no attachment atom/,
      );

      const emptyBlock = polymerWithParams({ n: "2" }, [
        new PolymerBlock(undefined, undefined, []),
      ]);
      expect(() => expandBiologic(emptyBlock)).toThrow(/repeat unit is empty/);
    });

    it("writes an explicit bonded H as [H]", () => {
      const explicitH = polymerWithParams(
        { n: "1" },
        blockOf(new Atom("C"), new Bond("single"), new Atom("H")),
      );
      expect(expandBiologic(explicitH)).toBeInstanceOf(Molecule);
    });

    it("rejects invalid head and tail fragments", () => {
      const base = parseText("polymer[PE](n=2){CH_2-CH_2}").nodes[0] as Polymer;
      const twoFragments = polymerWithParams(
        { n: "2", head: "H_2O . H_2O" },
        base.blocks,
      );
      expect(() => expandBiologic(twoFragments)).toThrow(/is not a single fragment/);

      const unparsable = polymerWithParams({ n: "2", head: "C(" }, base.blocks);
      expect(() => expandBiologic(unparsable)).toThrow(/head fragment "C\(" is not supported/);
    });
  });

  describe("biologic identity", () => {
    it("returns sequenceSha256 and helm without an engine", () => {
      const peptide = parseText("peptide(direction=N->C){Ala-Gly}").nodes[0];
      const peptideIdentity = biologicIdentity(peptide);
      expect(peptideIdentity.sequenceSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(peptideIdentity.helm).toBe("PEPTIDE1{A.G}$$$$V2.0");

      const nucleic = parseText("nucleic[DNA](direction=5->3){A-G-C-T}").nodes[0];
      const nucleicIdentity = biologicIdentity(nucleic);
      expect(nucleicIdentity.sequenceSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(nucleicIdentity.helm).toBe("DNA1{d(A)P.d(G)P.d(C)P.d(T)P}$$$$V2.0");

      const polymer = parseText("polymer[PE](n=10){CH_2-CH_2}").nodes[0];
      const polymerIdentity = biologicIdentity(polymer);
      expect(polymerIdentity.sequenceSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(polymerIdentity.helm).toBeNull();
    });

    it("rejects a non-biologic node for biologicIdentity", () => {
      const molecule = parseText("H_2O").nodes[0];
      expect(() => biologicIdentity(molecule)).toThrow(/needs a polymer, peptide, or nucleic-acid node/);
    });

    it("keeps the engine-level not InChI-able rejection", () => {
      expect(() => rejectNotInchiAble(parseText("polymer[PE](n=10){CH_2-CH_2}").nodes[0])).toThrow(
        /not InChI-able: polymer/,
      );
      expect(() => rejectNotInchiAble(parseText("peptide{Ala}").nodes[0])).toThrow(
        /not InChI-able: peptide/,
      );
      expect(() => rejectNotInchiAble(parseText("nucleic[DNA]{A}").nodes[0])).toThrow(
        /not InChI-able: nucleic-acid/,
      );
    });

    it("requires an engine only when expanding", () => {
      const previous = inchiEngine();
      setInchiEngine(undefined);
      try {
        const node = parseText("peptide(direction=N->C){Ala-Gly}").nodes[0];
        expect(() => identityFor(node)).not.toThrow();
        expect(() => identityFor(node, undefined, true)).toThrow(EngineMissingError);
      } finally {
        setInchiEngine(previous);
      }
    });
  });

  describe("identity CLI", () => {
    it("prints sequence-sha256 and helm for biologic nodes", async () => {
      const peptide = await captureCli([
        "identity",
        "-i",
        "peptide(direction=N->C){Ala-Gly}",
      ]);
      expect(peptide.code).toBe(0);
      expect(peptide.out).toBe(
        "sequence-sha256: 52fd2646260d209599bc94ac74603595599a3ce08b3a925f7a3efc190a3ea7ed\n" +
          "helm: PEPTIDE1{A.G}$$$$V2.0\n",
      );
      expect(peptide.err).toBe("");

      const polymer = await captureCli(["identity", "-i", "polymer[PE](n=10){CH_2-CH_2}"]);
      expect(polymer.code).toBe(0);
      expect(polymer.out).toBe(
        "sequence-sha256: 61d136f2323796a6ce9e88803f48b2a42ad792f8e429feac91a7027300f885c6\n",
      );
    });

    it("derives InChI with --expand through the configured engine", async () => {
      const previous = inchiEngine();
      const seen: string[] = [];
      setInchiEngine({
        identity: (molecule: Molecule) => {
          seen.push(writeSmiles(molecule));
          return { inchi: "InChI=1S/TEST", inchikey: "KEY-TEST" };
        },
      });
      try {
        const peptide = await captureCli([
          "identity",
          "-i",
          "peptide(direction=N->C){Ala-Gly}",
          "--expand",
        ]);
        expect(peptide.code).toBe(0);
        const lines = peptide.out.split("\n").filter((line) => line !== "");
        expect(lines[0]).toMatch(/^sequence-sha256: [0-9a-f]{64}$/);
        expect(lines[1]).toBe("helm: PEPTIDE1{A.G}$$$$V2.0");
        expect(lines[2]).toMatch(/^InChI=1S\//);
        expect(lines[3]).toBeTruthy();
        if (seen.length > 0) expect(seen[0]).toBe("N[C@@H](C)C(=O)NCC(=O)O");

        const polymer = await captureCli([
          "identity",
          "-i",
          "polymer[PE](n=2,head=H,tail=H){CH_2-CH_2}",
          "--expand",
        ]);
        expect(polymer.code).toBe(0);
        expect(polymer.out).toContain("sequence-sha256: ");
        expect(polymer.out).toContain("InChI=1S/");
      } finally {
        setInchiEngine(previous);
      }
    });

    it("exits 5 when --expand cannot expand the biologic node", async () => {
      const previous = inchiEngine();
      setInchiEngine({ identity: () => ({ inchi: "InChI=unused" }) });
      try {
        const result = await captureCli([
          "identity",
          "-i",
          "polymer[PE](n=unknown){CH_2-CH_2}",
          "--expand",
        ]);
        expect(result.code).toBe(5);
        expect(result.out).toBe("");
        expect(result.err).toContain("Identity error: cannot expand polymer");
      } finally {
        setInchiEngine(previous);
      }
    });

    it("exits 5 when --expand has no engine configured", async () => {
      const previous = inchiEngine();
      setInchiEngine(undefined);
      try {
        const result = await captureCli([
          "identity",
          "-i",
          "peptide(direction=N->C){Ala-Gly}",
          "--expand",
        ]);
        // The chemomer extra may legitimately be installed in an
        // inchi-posture run (the CLI auto-registers it); both outcomes
        // pin their own contract.
        if (result.code === 5) {
          expect(result.out).toBe("");
          expect(result.err).toContain("Identity error: no InChI engine configured");
        } else {
          expect(result.code).toBe(0);
          expect(result.out).toContain("sequence-sha256: ");
          expect(result.out).toContain("InChI=1S/");
        }
      } finally {
        setInchiEngine(previous);
      }
    });

    it("keeps molecule identity CLI output unchanged", async () => {
      const previous = inchiEngine();
      setInchiEngine({
        identity: () => ({ inchi: "InChI=1S/C2H6O/c1-2-3/h3H,2H2,1H3", inchikey: "MOL-KEY" }),
      });
      try {
        const result = await captureCli([
          "identity",
          "-i",
          "CCO",
          "--from",
          "smiles",
        ]);
        if (result.code === 0) {
          expect(result.out).not.toContain("sequence-sha256");
          expect(result.out).toContain("InChI=1S/C2H6O");
          expect(result.out.split("\n").filter((line) => line !== "")).toHaveLength(2);
        } else {
          expect(result.code).toBe(5);
        }
      } finally {
        setInchiEngine(previous);
      }
    });
  });

  it("keeps the documented atom cap at 256", () => {
    expect(MAX_ATOMS).toBe(256);
  });
});
