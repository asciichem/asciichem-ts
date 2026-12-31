// Unit coverage for the HELM ingest/egress edge (src/helm.ts,
// asciichem-ruby#353) — the TypeScript mirror of the reference HELM
// spec: peptide/nucleic-acid ingest, canonical egress, positioned
// rejections, and the CLI `--from helm` / `-t helm` contract.
import { beforeAll, describe, expect, it } from "vitest";
import "../../src/index.js";
import { parseText } from "../../src/parser.js";
import { parseHelm, writeHelm } from "../../src/helm.js";
import { FormatError, ParseError } from "../../src/errors.js";
import { Formula, NucleicAcid, NucleicBase, Peptide } from "../../src/model.js";
import { initCml } from "../../src/cml.js";
import { initJats } from "../../src/formatter/jats.js";
import { runCli, type CliIo } from "../../src/cli.js";

beforeAll(async () => {
  await initCml();
  await initJats();
});

function capture(): { io: CliIo; stdout: () => string; stderr: () => string } {
  let out = "";
  let err = "";
  return {
    io: {
      out: (text) => {
        out += text;
      },
      err: (text) => {
        err += text;
      },
    },
    stdout: () => out,
    stderr: () => err,
  };
}

async function run(argv: string[]) {
  const captured = capture();
  const code = await runCli(argv, captured.io);
  return { code, stdout: captured.stdout(), stderr: captured.stderr() };
}

describe("HELM", () => {
  describe("peptide ingest", () => {
    it("parses three-letter HELM peptide monomers into a Peptide node", () => {
      const formula = parseHelm("PEPTIDE1{His.Ser.Gln}$$$$V2.0");
      const node = formula.nodes[0];
      expect(node).toBeInstanceOf(Peptide);
      if (!(node instanceof Peptide)) throw new Error("unreachable");
      expect(node.name).toBeUndefined();
      expect(node.direction).toBe("N->C");
      expect(node.nCap).toBeUndefined();
      expect(node.cCap).toBeUndefined();
      expect(node.residues.map((r) => r.code)).toEqual(["His", "Ser", "Gln"]);
      expect(node.residues.map((r) => r.modification)).toEqual([
        undefined,
        undefined,
        undefined,
      ]);
      expect(formula.toText()).toBe("peptide(direction=N->C){His-Ser-Gln}");
    });

    it("maps the 20 standard one-letter codes to three-letter codes", () => {
      const source = "PEPTIDE1{A.R.N.D.C.Q.E.G.H.I.L.K.M.F.P.S.T.W.Y.V}$$$$V2.0";
      const expected = [
        "Ala", "Arg", "Asn", "Asp", "Cys", "Gln", "Glu", "Gly", "His", "Ile",
        "Leu", "Lys", "Met", "Phe", "Pro", "Ser", "Thr", "Trp", "Tyr", "Val",
      ];
      const node = parseHelm(source).nodes[0] as Peptide;
      expect(node.residues.map((r) => r.code)).toEqual(expected);
    });

    it("maps [dX] D-residues to the D modification", () => {
      const node = parseHelm("PEPTIDE1{[dA].G.[dS]}$$$$V2.0").nodes[0] as Peptide;
      expect(node.residues.map((r) => r.code)).toEqual(["Ala", "Gly", "Ser"]);
      expect(node.residues.map((r) => r.modification)).toEqual(["D", undefined, "D"]);
    });

    it("accepts a trailing newline after the version header", () => {
      const node = parseHelm("PEPTIDE1{H.S}$$$$V2.0\n").nodes[0] as Peptide;
      expect(node.residues.map((r) => r.code)).toEqual(["His", "Ser"]);
    });
  });

  describe("nucleic-acid ingest", () => {
    it("parses a DNA HELM polymer with d(B)P monomers", () => {
      const node = parseHelm("DNA1{d(A)P.d(G)P.d(C)P.d(T)P}$$$$V2.0").nodes[0];
      expect(node).toBeInstanceOf(NucleicAcid);
      if (!(node instanceof NucleicAcid)) throw new Error("unreachable");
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

    it("parses a DNA HELM polymer with bare base letters", () => {
      const node = parseHelm("DNA1{A.G.C.T}$$$$V2.0").nodes[0] as NucleicAcid;
      expect(node.kind).toBe("DNA");
      expect(node.bases.map((b) => b.code)).toEqual(["A", "G", "C", "T"]);
    });

    it("parses an RNA HELM polymer with R(B)P monomers", () => {
      const node = parseHelm("RNA1{R(A)P.R(U)P}$$$$V2.0").nodes[0] as NucleicAcid;
      expect(node.kind).toBe("RNA");
      expect(node.bases.map((b) => b.code)).toEqual(["A", "U"]);
    });

    it("parses an RNA HELM polymer with bare base letters", () => {
      const node = parseHelm("RNA1{A.U.G.C}$$$$V2.0").nodes[0] as NucleicAcid;
      expect(node.kind).toBe("RNA");
      expect(node.bases.map((b) => b.code)).toEqual(["A", "U", "G", "C"]);
    });

    it("accepts monomers without the optional P", () => {
      const node = parseHelm("DNA1{d(A).d(T)}$$$$V2.0").nodes[0] as NucleicAcid;
      expect(node.bases.map((b) => b.code)).toEqual(["A", "T"]);
    });
  });

  describe("write", () => {
    it("emits canonical one-letter HELM for a peptide formula", () => {
      const formula = parseText("peptide(direction=N->C){His-Ser-Gln}");
      expect(writeHelm(formula)).toBe("PEPTIDE1{H.S.Q}$$$$V2.0");
    });

    it("emits canonical HELM for a bare peptide node", () => {
      const node = parseText("peptide{Ala-Gly}").nodes[0];
      expect(writeHelm(node)).toBe("PEPTIDE1{A.G}$$$$V2.0");
    });

    it("emits canonical DNA HELM with d(B)P monomers", () => {
      const formula = parseText("nucleic[DNA](direction=5->3){A-G-C-T}");
      expect(writeHelm(formula)).toBe("DNA1{d(A)P.d(G)P.d(C)P.d(T)P}$$$$V2.0");
    });

    it("emits canonical RNA HELM with R(B)P monomers", () => {
      const formula = parseText("nucleic[RNA](direction=5->3){A-U-G}");
      expect(writeHelm(formula)).toBe("RNA1{R(A)P.R(U)P.R(G)P}$$$$V2.0");
    });

    it("round-trips writes back through parse", () => {
      const helms = [
        "PEPTIDE1{H.S.Q}$$$$V2.0",
        "DNA1{d(A)P.d(G)P.d(C)P.d(T)P}$$$$V2.0",
        "RNA1{R(A)P.R(U)P.R(G)P}$$$$V2.0",
      ];
      for (const helm of helms) {
        expect(writeHelm(parseHelm(helm))).toBe(helm);
      }
    });

    it("rejects a reversed peptide direction", () => {
      const formula = parseText("peptide(direction=C->N){Ala-Gly}");
      expect(() => writeHelm(formula)).toThrow(FormatError);
      expect(() => writeHelm(formula)).toThrow(
        /cannot express peptide direction "C->N" \(only N->C\)/,
      );
    });

    it("rejects peptide terminal caps", () => {
      const formula = parseText("peptide(direction=N->C,N=Ac){Ala}");
      expect(() => writeHelm(formula)).toThrow(/cannot express peptide terminal caps/);
    });

    it("rejects peptide modifications", () => {
      const formula = parseText("peptide(direction=N->C){D-Ala}");
      expect(() => writeHelm(formula)).toThrow(/cannot express peptide modification "D"/);
    });

    it("rejects a residue without a one-letter code", () => {
      const formula = parseText("peptide(direction=N->C){Sec}");
      expect(() => writeHelm(formula)).toThrow(/no one-letter code for peptide residue "Sec"/);
    });

    it("rejects a reversed nucleic-acid direction", () => {
      const formula = parseText("nucleic[DNA](direction=3->5){A-G-C-T}");
      expect(() => writeHelm(formula)).toThrow(
        /cannot express nucleic-acid direction "3->5" \(only 5->3\)/,
      );
    });

    it("rejects nucleic-acid terminal caps", () => {
      const formula = parseText("nucleic[DNA](direction=5->3,N=OH){A-G}");
      expect(() => writeHelm(formula)).toThrow(/cannot express nucleic-acid terminal caps/);
    });

    it("rejects nucleic-acid modifications", () => {
      const formula = parseText("nucleic[RNA](direction=5->3){A-U(m)}");
      expect(() => writeHelm(formula)).toThrow(/cannot express nucleic-acid modification "m"/);
    });

    it("rejects a base outside the kind's alphabet", () => {
      const node = new NucleicAcid("DNA", "DNA", "5->3", undefined, undefined, [
        new NucleicBase("U"),
      ]);
      expect(() => writeHelm(new Formula([node]))).toThrow(
        /cannot express base "U" in a DNA sequence/,
      );
    });

    it("rejects an empty sequence", () => {
      const node = new Peptide(undefined, "N->C", undefined, undefined, []);
      expect(() => writeHelm(new Formula([node]))).toThrow(/at least one peptide residue/);
    });

    it("rejects a formula with more than one node", () => {
      const formula = parseText("peptide{Ala} peptide{Gly}");
      expect(() => writeHelm(formula)).toThrow(
        /exactly one peptide or nucleic-acid node, got 2/,
      );
    });

    it("rejects a non-biologic node", () => {
      const formula = parseText("H_2O");
      expect(() => writeHelm(formula)).toThrow(/supports a peptide or nucleic-acid node/);
    });
  });

  describe("positioned rejections", () => {
    it("rejects a missing $$$$ header terminator", () => {
      expect(() => parseHelm("PEPTIDE1{H.S}")).toThrow(
        /offset \d+.*missing the \$\$\$\$ version terminator/,
      );
    });

    it("rejects an unsupported HELM version", () => {
      expect(() => parseHelm("PEPTIDE1{H.S}$$$$V2.1")).toThrow(
        /offset 17.*unsupported HELM version "V2.1"/,
      );
    });

    it("rejects multiple polymer sections", () => {
      expect(() => parseHelm("PEPTIDE1{H}|PEPTIDE2{S}$$$$V2.0")).toThrow(
        /offset 11.*only a single HELM polymer section/,
      );
    });

    it("rejects an unsupported polymer chemistry", () => {
      expect(() => parseHelm("CHEM1{C}$$$$V2.0")).toThrow(
        /offset 0.*unsupported HELM polymer "CHEM1"/,
      );
    });

    it("rejects another PEPTIDE section number", () => {
      expect(() => parseHelm("PEPTIDE2{H.S}$$$$V2.0")).toThrow(
        /unsupported HELM polymer "PEPTIDE2"/,
      );
    });

    it("rejects an unknown peptide monomer with its offset", () => {
      expect(() => parseHelm("PEPTIDE1{H.X}$$$$V2.0")).toThrow(
        /offset 11.*unknown HELM peptide monomer "X"/,
      );
    });

    it("rejects an unknown D-residue", () => {
      expect(() => parseHelm("PEPTIDE1{[dB]}$$$$V2.0")).toThrow(
        /offset 9.*unknown D-residue "\[dB\]"/,
      );
    });

    it("rejects unsupported monomer brackets", () => {
      expect(() => parseHelm("PEPTIDE1{[Ac].A}$$$$V2.0")).toThrow(
        /offset 9.*unsupported HELM peptide monomer "\[Ac\]"/,
      );
    });

    it("rejects a wrong sugar prefix in a nucleic polymer", () => {
      expect(() => parseHelm("RNA1{d(A)}$$$$V2.0")).toThrow(/offset 5.*uses the wrong sugar/);
    });

    it("rejects a DNA monomer with U as a mixed alphabet", () => {
      expect(() => parseHelm("DNA1{d(A)P.d(U)P}$$$$V2.0")).toThrow(
        /offset 11.*mixed alphabets.*DNA accepts A, C, G, T/,
      );
    });

    it("rejects an RNA monomer with T as a mixed alphabet", () => {
      expect(() => parseHelm("RNA1{R(T)}$$$$V2.0")).toThrow(
        /offset 5.*mixed alphabets.*RNA accepts A, C, G, U/,
      );
    });

    it("rejects an unsupported nucleic monomer", () => {
      expect(() => parseHelm("DNA1{x(A)}$$$$V2.0")).toThrow(
        /offset 5.*unsupported HELM DNA1 monomer "x\(A\)"/,
      );
    });

    it("rejects an empty monomer list", () => {
      expect(() => parseHelm("PEPTIDE1{}$$$$V2.0")).toThrow(/offset 9.*contains no monomers/);
    });

    it("rejects an empty monomer token", () => {
      expect(() => parseHelm("PEPTIDE1{H..S}$$$$V2.0")).toThrow(
        /offset 11.*empty HELM peptide monomer/,
      );
    });

    it("rejects whitespace inside a monomer list", () => {
      expect(() => parseHelm("PEPTIDE1{H. S}$$$$V2.0")).toThrow(/whitespace is not allowed/);
    });

    it("rejects a missing closing brace", () => {
      expect(() => parseHelm("PEPTIDE1{H.S$$$$V2.0")).toThrow(/missing '}'/);
    });

    it("rejects trailing content after the polymer body", () => {
      expect(() => parseHelm("PEPTIDE1{H}G$$$$V2.0")).toThrow(
        /unexpected content after the HELM polymer body/,
      );
    });

    it("raises a positioned ParseError", () => {
      try {
        parseHelm("PEPTIDE1{H.X}$$$$V2.0");
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(ParseError);
        expect((error as Error).message).toBe(
          'HELM parse error at offset 11: unknown HELM peptide monomer "X" ' +
            "(expected a one-letter or three-letter natural amino-acid code)",
        );
      }
    });
  });

  describe("parse convenience", () => {
    it("routes through parseHelm", () => {
      expect(parseHelm("PEPTIDE1{H.S}$$$$V2.0").toText()).toBe(
        "peptide(direction=N->C){His-Ser}",
      );
    });
  });

  describe("CLI ingest and egress", () => {
    it("ingests HELM with --from helm", async () => {
      const result = await run([
        "convert",
        "-i",
        "PEPTIDE1{His.Ser.Gln}$$$$V2.0",
        "--from",
        "helm",
        "-t",
        "text",
      ]);
      expect(result.code).toBe(0);
      expect(result.stdout.trim()).toBe("peptide(direction=N->C){His-Ser-Gln}");
    });

    it("ingests nucleic HELM with --from helm", async () => {
      const result = await run([
        "convert",
        "-i",
        "DNA1{d(A)P.d(G)P}$$$$V2.0",
        "--from",
        "helm",
        "-t",
        "text",
      ]);
      expect(result.code).toBe(0);
      expect(result.stdout.trim()).toBe("nucleic(direction=5->3){A-G}");
    });

    it("emits HELM with -t helm", async () => {
      const result = await run([
        "convert",
        "-i",
        "peptide(direction=N->C){His-Ser}",
        "-t",
        "helm",
      ]);
      expect(result.code).toBe(0);
      expect(result.stdout.trim()).toBe("PEPTIDE1{H.S}$$$$V2.0");
    });

    it("emits nucleic HELM with -t helm", async () => {
      const result = await run([
        "convert",
        "-i",
        "nucleic[DNA](direction=5->3){A-G-C-T}",
        "-t",
        "helm",
      ]);
      expect(result.code).toBe(0);
      expect(result.stdout.trim()).toBe("DNA1{d(A)P.d(G)P.d(C)P.d(T)P}$$$$V2.0");
    });

    it("exits 1 on malformed HELM with --from helm", async () => {
      const result = await run(["convert", "-i", "PEPTIDE1{X}$$$$V2.0", "--from", "helm"]);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("Parse error: ");
    });

    it("exits 2 on unsupported HELM egress with -t helm", async () => {
      const result = await run(["convert", "-i", "peptide(direction=C->N){Ala}", "-t", "helm"]);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain("Format error: ");
    });
  });
});
