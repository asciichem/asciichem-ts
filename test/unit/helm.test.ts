// Unit coverage for the HELM ingest/egress edge (src/helm.ts,
// asciichem-ruby#353, asciichem-ruby#374) — the TypeScript mirror of
// the reference HELM spec: peptide/nucleic-acid ingest (one-letter
// codes incl U/O, bracketed modifications, terminal caps, base
// modifications), canonical egress (reversed directions emitted in
// chemical order), positioned rejections, and the CLI `--from helm` /
// `-t helm` contract.
import { beforeAll, describe, expect, it } from "vitest";
import "../../src/index.js";
import { parseText } from "../../src/parser.js";
import { parseHelm, writeHelm } from "../../src/helm.js";
import { FormatError, ParseError } from "../../src/errors.js";
import {
  Formula,
  NucleicAcid,
  NucleicBase,
  Peptide,
  PeptideResidue,
} from "../../src/model.js";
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

    it("maps the one-letter codes U and O to Sec and Pyl", () => {
      const node = parseHelm("PEPTIDE1{U.O}$$$$V2.0").nodes[0] as Peptide;
      expect(node.residues.map((r) => r.code)).toEqual(["Sec", "Pyl"]);
    });

    it("maps [dX] D-residues to the D modification", () => {
      const node = parseHelm("PEPTIDE1{[dA].G.[dS]}$$$$V2.0").nodes[0] as Peptide;
      expect(node.residues.map((r) => r.code)).toEqual(["Ala", "Gly", "Ser"]);
      expect(node.residues.map((r) => r.modification)).toEqual(["D", undefined, "D"]);
    });

    it("parses bracketed prefix and suffix residue modifications", () => {
      const node = parseHelm("PEPTIDE1{[Ac-Ala].G.[Ser-NH2]}$$$$V2.0").nodes[0] as Peptide;
      expect(node.residues.map((r) => r.code)).toEqual(["Ala", "Gly", "Ser"]);
      expect(node.residues.map((r) => r.modification)).toEqual(["Ac", undefined, "NH2"]);
    });

    it("parses bracketed D modifications too", () => {
      const node = parseHelm("PEPTIDE1{[D-Ala].G}$$$$V2.0").nodes[0] as Peptide;
      expect(node.residues.map((r) => r.code)).toEqual(["Ala", "Gly"]);
      expect(node.residues.map((r) => r.modification)).toEqual(["D", undefined]);
    });

    it("parses generic terminal caps and the [ac]/[am] aliases", () => {
      let node = parseHelm("PEPTIDE1{[N=Ac].A.G.[C=NH2]}$$$$V2.0").nodes[0] as Peptide;
      expect(node.nCap).toBe("Ac");
      expect(node.cCap).toBe("NH2");

      node = parseHelm("PEPTIDE1{[ac].A.G.[am]}$$$$V2.0").nodes[0] as Peptide;
      expect(node.nCap).toBe("Ac");
      expect(node.cCap).toBe("NH2");

      node = parseHelm("PEPTIDE1{[Ac].A.G.[NH2]}$$$$V2.0").nodes[0] as Peptide;
      expect(node.nCap).toBe("Ac");
      expect(node.cCap).toBe("NH2");
    });

    it("parses a bracketed modification with a terminal cap", () => {
      const node = parseHelm("PEPTIDE1{[N=Boc].[D-Ala].G.[C=OH]}$$$$V2.0").nodes[0] as Peptide;
      expect(node.nCap).toBe("Boc");
      expect(node.cCap).toBe("OH");
      expect(node.residues.map((r) => r.code)).toEqual(["Ala", "Gly"]);
      expect(node.residues.map((r) => r.modification)).toEqual(["D", undefined]);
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

    it("parses modified bases inside the sugar parentheses", () => {
      const node = parseHelm("RNA1{R(A)P.R(U(m))P.R(C(m6A))P}$$$$V2.0").nodes[0] as NucleicAcid;
      expect(node.bases.map((b) => b.code)).toEqual(["A", "U", "C"]);
      expect(node.bases.map((b) => b.modification)).toEqual([undefined, "m", "m6A"]);
    });

    it("parses bare modified base letters", () => {
      const node = parseHelm("DNA1{A.C(m5C)}$$$$V2.0").nodes[0] as NucleicAcid;
      expect(node.bases.map((b) => b.code)).toEqual(["A", "C"]);
      expect(node.bases.map((b) => b.modification)).toEqual([undefined, "m5C"]);
    });

    it("parses nucleic-acid terminal caps", () => {
      const node = parseHelm("DNA1{[N=OH].d(A)P.d(T)P.[C=OH]}$$$$V2.0").nodes[0] as NucleicAcid;
      expect(node.nCap).toBe("OH");
      expect(node.cCap).toBe("OH");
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

    it("emits Sec and Pyl as one-letter HELM monomers", () => {
      const formula = parseText("peptide{Sec-Pyl}");
      expect(writeHelm(formula)).toBe("PEPTIDE1{U.O}$$$$V2.0");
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
        "PEPTIDE1{[N=Ac].[dA].G.[Ser-NH2].[C=OH]}$$$$V2.0",
        "DNA1{[N=OH].d(A)P.d(G)P.d(C(m5C))P.[C=OH]}$$$$V2.0",
        "RNA1{R(A)P.R(U(m))P.R(G)P}$$$$V2.0",
      ];
      for (const helm of helms) {
        expect(writeHelm(parseHelm(helm))).toBe(helm);
      }
    });

    it("emits a reversed peptide direction in chemical N->C order", () => {
      const formula = parseText("peptide(direction=C->N){Ala-Gly}");
      const helm = writeHelm(formula);
      expect(helm).toBe("PEPTIDE1{G.A}$$$$V2.0");
      const back = parseHelm(helm).nodes[0] as Peptide;
      expect(back.direction).toBe("N->C");
      expect(back.residues.map((r) => r.code)).toEqual(["Gly", "Ala"]);
    });

    it("emits peptide terminal caps as [N=...] and [C=...] tokens", () => {
      const formula = parseText("peptide(direction=N->C,N=Ac){Ala}");
      expect(writeHelm(formula)).toBe("PEPTIDE1{[N=Ac].A}$$$$V2.0");

      const withBoth = parseText("peptide(direction=N->C,N=H,C=OH){Ala}");
      expect(writeHelm(withBoth)).toBe("PEPTIDE1{[N=H].A.[C=OH]}$$$$V2.0");
    });

    it("emits peptide modifications in their bracketed forms", () => {
      expect(writeHelm(parseText("peptide(direction=N->C){D-Ala}"))).toBe(
        "PEPTIDE1{[dA]}$$$$V2.0",
      );
      expect(writeHelm(parseText("peptide(direction=N->C){Ac-Ala-Gly-Ala-NH2}"))).toBe(
        "PEPTIDE1{[Ac-Ala].G.[Ala-NH2]}$$$$V2.0",
      );
    });

    it("corrects the direction and caps together", () => {
      const formula = parseText("peptide(direction=C->N,N=Ac,C=NH2){Ala-Gly}");
      expect(writeHelm(formula)).toBe("PEPTIDE1{[N=Ac].G.A.[C=NH2]}$$$$V2.0");
    });

    it("emits a reversed nucleic-acid direction in chemical 5'->3' order", () => {
      const formula = parseText("nucleic[DNA](direction=3->5){A-G-C-T}");
      const helm = writeHelm(formula);
      expect(helm).toBe("DNA1{d(T)P.d(C)P.d(G)P.d(A)P}$$$$V2.0");
      const back = parseHelm(helm).nodes[0] as NucleicAcid;
      expect(back.direction).toBe("5->3");
      expect(back.bases.map((b) => b.code)).toEqual(["T", "C", "G", "A"]);
    });

    it("emits nucleic-acid terminal caps as [N=...] and [C=...] tokens", () => {
      const formula = parseText("nucleic[DNA](direction=5->3,N=OH){A-G}");
      expect(writeHelm(formula)).toBe("DNA1{[N=OH].d(A)P.d(G)P}$$$$V2.0");
    });

    it("emits nucleic-acid modifications inside the sugar parentheses", () => {
      const formula = parseText("nucleic[RNA](direction=5->3){A-U(m)}");
      expect(writeHelm(formula)).toBe("RNA1{R(A)P.R(U(m))P}$$$$V2.0");
    });

    it("emits reversed nucleic acids with caps and modifications", () => {
      const formula = parseText("nucleic[DNA](direction=3->5,N=OH,C=OH){A-G-C(m5C)}");
      expect(writeHelm(formula)).toBe(
        "DNA1{[N=OH].d(C(m5C))P.d(G)P.d(A)P.[C=OH]}$$$$V2.0",
      );
    });

    it("round-trips a peptide with caps and modifications through write and parse", () => {
      const source = "peptide(direction=N->C,N=Boc,C=NH2){Ac-Ala-Gly-Ser-OH}";
      const helm = writeHelm(parseText(source));
      expect(helm).toBe("PEPTIDE1{[N=Boc].[Ac-Ala].G.[Ser-OH].[C=NH2]}$$$$V2.0");
      expect(parseHelm(helm).toText()).toBe(source);
    });

    it("rejects a residue without a one-letter code", () => {
      const node = new Peptide(undefined, "N->C", undefined, undefined, [
        new PeptideResidue("Xyz"),
      ]);
      expect(() => writeHelm(new Formula([node]))).toThrow(
        /no one-letter code for peptide residue "Xyz"/,
      );
    });

    it("rejects an unknown peptide modification", () => {
      const node = new Peptide(undefined, "N->C", undefined, undefined, [
        new PeptideResidue("Ala", "Xyz"),
      ]);
      expect(() => writeHelm(new Formula([node]))).toThrow(
        /cannot express peptide modification "Xyz" on Ala/,
      );
    });

    it("rejects a nucleic-acid modification with invalid characters", () => {
      const node = new NucleicAcid("DNA", "DNA", "5->3", undefined, undefined, [
        new NucleicBase("A", "m m"),
      ]);
      expect(() => writeHelm(new Formula([node]))).toThrow(
        /cannot express nucleic-acid modification "m m" on base A/,
      );
    });

    it("rejects a terminal cap with whitespace or brackets", () => {
      const peptide = new Peptide(undefined, "N->C", "A B", undefined, [
        new PeptideResidue("Ala"),
      ]);
      expect(() => writeHelm(new Formula([peptide]))).toThrow(
        /cannot express terminal cap "A B"/,
      );
    });

    it("rejects a base outside the kind's alphabet", () => {
      const node = new NucleicAcid("DNA", "DNA", "5->3", undefined, undefined, [
        new NucleicBase("U"),
      ]);
      expect(() => writeHelm(new Formula([node]))).toThrow(
        /cannot express base "U" in a DNA sequence/,
      );
    });

    it("rejects an unknown nucleic-acid kind", () => {
      const node = new NucleicAcid(
        "x",
        "PNA" as unknown as "DNA",
        "5->3",
        undefined,
        undefined,
        [new NucleicBase("A")],
      );
      expect(() => writeHelm(new Formula([node]))).toThrow(
        /no nucleic-acid kind "PNA" \(allowed: DNA, RNA\)/,
      );
    });

    it("rejects an empty sequence", () => {
      const node = new Peptide(undefined, "N->C", undefined, undefined, []);
      expect(() => writeHelm(new Formula([node]))).toThrow(/at least one peptide residue/);
      const nucleic = new NucleicAcid("DNA", "DNA", "5->3", undefined, undefined, []);
      expect(() => writeHelm(new Formula([nucleic]))).toThrow(/at least one nucleic-acid base/);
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
      expect(() => parseHelm("PEPTIDE1{[Xyz].A}$$$$V2.0")).toThrow(
        /offset 9.*unsupported HELM peptide monomer "\[Xyz\]"/,
      );
    });

    it("rejects an unsupported bracketed modification", () => {
      expect(() => parseHelm("PEPTIDE1{[Ac-Xyz]}$$$$V2.0")).toThrow(
        /offset 9.*unsupported HELM peptide monomer/,
      );
    });

    it("rejects a terminal cap in the wrong position", () => {
      expect(() => parseHelm("PEPTIDE1{A.[N=Ac].G}$$$$V2.0")).toThrow(
        /offset 11.*must be the first monomer/,
      );
      expect(() => parseHelm("PEPTIDE1{[C=OH].A}$$$$V2.0")).toThrow(
        /offset 9.*must be the last monomer/,
      );
      expect(() => parseHelm("PEPTIDE1{[ac].A.[C=OH].G}$$$$V2.0")).toThrow(
        /must be the last monomer/,
      );
      expect(() => parseHelm("PEPTIDE1{A.[am]}$$$$V2.0")).not.toThrow();
      expect(() => parseHelm("PEPTIDE1{A.[ac]}$$$$V2.0")).toThrow(
        /must be the first monomer/,
      );
    });

    it("rejects a cap-only polymer section", () => {
      expect(() => parseHelm("PEPTIDE1{[N=Ac]}$$$$V2.0")).toThrow(
        /offset 9.*contains no residues/,
      );
      expect(() => parseHelm("DNA1{[N=OH]}$$$$V2.0")).toThrow(
        /offset 5.*contains no monomers/,
      );
    });

    it("rejects a nucleic cap in the wrong position", () => {
      expect(() => parseHelm("DNA1{d(A)P.[C=OH].d(T)P}$$$$V2.0")).toThrow(
        /nucleic-acid C-terminal cap.*must be the last monomer/,
      );
      expect(() => parseHelm("DNA1{d(A)P.[N=OH]}$$$$V2.0")).toThrow(
        /nucleic-acid N-terminal cap.*must be the first monomer/,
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

    it("rejects an unclosed base modification", () => {
      expect(() => parseHelm("DNA1{d(A(m6A)}$$$$V2.0")).toThrow(
        /unsupported HELM DNA1 monomer/,
      );
      expect(() => parseHelm("DNA1{d(A())P}$$$$V2.0")).toThrow(
        /unsupported HELM DNA1 monomer/,
      );
    });

    it("rejects whitespace inside a base modification", () => {
      expect(() => parseHelm("RNA1{R(A(m 6))P}$$$$V2.0")).toThrow(
        /offset 5.*must not contain whitespace/,
      );
      expect(() => parseHelm("DNA1{d(C(m6 A))P}$$$$V2.0")).toThrow(
        /must not contain whitespace/,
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

    it("ingests modified peptide and nucleic HELM with --from helm", async () => {
      let result = await run([
        "convert",
        "-i",
        "PEPTIDE1{[N=Ac].[dA].[Ser-NH2].[C=OH]}$$$$V2.0",
        "--from",
        "helm",
        "-t",
        "text",
      ]);
      expect(result.code).toBe(0);
      expect(result.stdout.trim()).toBe(
        "peptide(direction=N->C,N=Ac,C=OH){D-Ala-Ser-NH2}",
      );

      result = await run([
        "convert",
        "-i",
        "RNA1{R(A)P.R(U(m))P}$$$$V2.0",
        "--from",
        "helm",
        "-t",
        "text",
      ]);
      expect(result.code).toBe(0);
      expect(result.stdout.trim()).toBe("nucleic(direction=5->3){A-U(m)}");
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

    it("emits reversed peptide HELM with -t helm", async () => {
      const result = await run([
        "convert",
        "-i",
        "peptide(direction=C->N){Ala-Gly}",
        "-t",
        "helm",
      ]);
      expect(result.code).toBe(0);
      expect(result.stdout.trim()).toBe("PEPTIDE1{G.A}$$$$V2.0");
    });

    it("exits 1 on malformed HELM with --from helm", async () => {
      const result = await run(["convert", "-i", "PEPTIDE1{X}$$$$V2.0", "--from", "helm"]);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("Parse error: ");
    });

    it("exits 2 on unsupported HELM egress with -t helm", async () => {
      const result = await run(["convert", "-i", "H_2O", "-t", "helm"]);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain("Format error: ");
    });
  });
});
