// HELM (Hierarchical Editing Language for Macromolecules) ingest and
// egress edge (asciichem-ruby#353). HELM is an exchange notation, not
// a native AsciiChem syntax: `parseHelm` maps a minimal supported
// subset to the native Peptide / NucleicAcid nodes, and `writeHelm`
// emits the canonical HELM back.
//
// Supported subset:
// - `PEPTIDE1{His.Ser.Gln}$$$$V2.0` — natural amino acids as
//   three-letter codes or one-letter codes (`H.S.Q`), and `[dX]`
//   D-residues (`[dA]` → Ala with modification `D`), in N→C order.
// - `DNA1{d(A)P.d(G)P.d(C)P.d(T)P}$$$$V2.0` or `DNA1{A.G.C.T}` —
//   the optional `P` after each `d(B)`, or bare base letters.
// - `RNA1{R(A)P.R(U)P}$$$$V2.0` or `RNA1{A.U}`.
//
// Everything outside the native node (other chemistries, monomer
// brackets, connections, caps, modifications) is rejected with a
// positioned ParseError naming the offset.
import { FormatError, ParseError } from "./errors.js";
import {
  Formula,
  Node,
  NucleicAcid,
  NucleicBase,
  NucleicKind,
  Peptide,
  PeptideResidue,
} from "./model.js";

const VERSION = "V2.0";
const HEADER = "$$$$";

const PEPTIDE_ONE_LETTER = new Map<string, string>([
  ["A", "Ala"],
  ["R", "Arg"],
  ["N", "Asn"],
  ["D", "Asp"],
  ["C", "Cys"],
  ["Q", "Gln"],
  ["E", "Glu"],
  ["G", "Gly"],
  ["H", "His"],
  ["I", "Ile"],
  ["L", "Leu"],
  ["K", "Lys"],
  ["M", "Met"],
  ["F", "Phe"],
  ["P", "Pro"],
  ["S", "Ser"],
  ["T", "Thr"],
  ["W", "Trp"],
  ["Y", "Tyr"],
  ["V", "Val"],
]);

const PEPTIDE_THREE_TO_ONE = new Map<string, string>(
  [...PEPTIDE_ONE_LETTER.entries()].map(([letter, code]) => [code, letter]),
);

const SUPPORTED_SECTIONS = ["PEPTIDE1", "DNA1", "RNA1"] as const;

// -- parsing ------------------------------------------------------------

/** Parses a supported HELM string into a Formula holding one Peptide
 * or NucleicAcid node. */
export function parseHelm(source: string): Formula {
  const text = String(source);
  const headerIndex = text.indexOf(HEADER);
  if (headerIndex === -1) {
    throw helmParseError(`missing the ${HEADER} version terminator`, text.length);
  }

  const version = text.slice(headerIndex + HEADER.length).trim();
  if (version !== VERSION) {
    throw helmParseError(
      `unsupported HELM version ${rubyInspect(version)} (expected ${VERSION})`,
      headerIndex + HEADER.length,
    );
  }

  return parseSection(text.slice(0, headerIndex));
}

function parseSection(section: string): Formula {
  const forbidden = section.search(/[|$]/);
  if (forbidden !== -1) {
    throw helmParseError("only a single HELM polymer section is supported", forbidden);
  }
  const nameMatch = /^([A-Za-z][A-Za-z0-9]*)\{/.exec(section);
  if (!nameMatch) {
    throw helmParseError(
      `malformed HELM polymer section ${rubyInspect(section)} ` +
        "(expected PEPTIDE1{...}, DNA1{...}, or RNA1{...})",
      0,
    );
  }
  const name = nameMatch[1];
  if (!(SUPPORTED_SECTIONS as readonly string[]).includes(name)) {
    throw helmParseError(
      `unsupported HELM polymer ${rubyInspect(name)} (supported: ${SUPPORTED_SECTIONS.join(", ")})`,
      0,
    );
  }

  const bodyOffset = nameMatch[0].length;
  const closing = section.indexOf("}", bodyOffset);
  if (closing === -1) {
    throw helmParseError("malformed HELM polymer section: missing '}'", section.length);
  }
  if (closing !== section.length - 1) {
    throw helmParseError("unexpected content after the HELM polymer body", closing + 1);
  }

  const payload = section.slice(bodyOffset, section.length - 1);
  switch (name) {
    case "PEPTIDE1":
      return peptideNode(payload, bodyOffset);
    case "DNA1":
      return nucleicNode("DNA", payload, bodyOffset);
    case "RNA1":
      return nucleicNode("RNA", payload, bodyOffset);
    default:
      throw helmParseError(`unsupported HELM polymer ${rubyInspect(name)}`, 0);
  }
}

function peptideNode(payload: string, bodyOffset: number): Formula {
  const residues = splitMonomers(payload, bodyOffset, "peptide").map(([token, offset]) =>
    parsePeptideMonomer(token, offset),
  );
  const peptide = new Peptide(
    undefined,
    Peptide.DEFAULT_DIRECTION,
    undefined,
    undefined,
    residues,
  );
  return new Formula([peptide]);
}

function parsePeptideMonomer(token: string, offset: number): PeptideResidue {
  const dResidue = /^\[d([A-Z])\]$/.exec(token);
  if (dResidue) {
    const code = PEPTIDE_ONE_LETTER.get(dResidue[1]);
    if (code === undefined) {
      throw helmParseError(`unknown D-residue ${rubyInspect(token)} in HELM peptide`, offset);
    }
    return new PeptideResidue(code, "D");
  }
  if (token.startsWith("[")) {
    throw helmParseError(
      `unsupported HELM peptide monomer ${rubyInspect(token)} ` +
        "(only natural residues and [dX] D-residues are supported)",
      offset,
    );
  }

  let code = PEPTIDE_ONE_LETTER.get(token);
  if (code === undefined) {
    if (!Peptide.RESIDUE_CODES.includes(token)) {
      throw helmParseError(
        `unknown HELM peptide monomer ${rubyInspect(token)} ` +
          "(expected a one-letter or three-letter natural amino-acid code)",
        offset,
      );
    }
    code = token;
  }
  return new PeptideResidue(code);
}

function nucleicNode(kind: "DNA" | "RNA", payload: string, bodyOffset: number): Formula {
  const bases = splitMonomers(payload, bodyOffset, "nucleic-acid").map(([token, offset]) =>
    parseNucleicMonomer(kind, token, offset),
  );
  const node = new NucleicAcid(
    undefined,
    kind,
    NucleicAcid.DEFAULT_DIRECTION,
    undefined,
    undefined,
    bases,
  );
  return new Formula([node]);
}

function parseNucleicMonomer(kind: "DNA" | "RNA", token: string, offset: number): NucleicBase {
  const match = /^([dR])\(([ACGTU])\)P?$/.exec(token);
  if (match) {
    const sugar = match[1];
    const expected = kind === "DNA" ? "d" : "R";
    if (sugar !== expected) {
      throw helmParseError(
        `HELM ${kind}1 monomer ${rubyInspect(token)} uses the wrong sugar ` +
          `(${kind} uses ${expected}(BASE))`,
        offset,
      );
    }
    return nucleicBase(kind, match[2], token, offset);
  }
  if (/^[ACGTU]$/.test(token)) return nucleicBase(kind, token, token, offset);

  throw helmParseError(`unsupported HELM ${kind}1 monomer ${rubyInspect(token)}`, offset);
}

function nucleicBase(kind: "DNA" | "RNA", letter: string, token: string, offset: number): NucleicBase {
  const allowed = NucleicAcid.BASES[kind];
  if (allowed.includes(letter)) return new NucleicBase(letter);
  if (letter === NucleicAcid.OTHER_BASE[kind]) {
    throw helmParseError(
      `HELM ${kind}1 does not accept base ${letter} ` +
        `(mixed alphabets: ${kind} accepts ${allowed.join(", ")})`,
      offset,
    );
  }
  throw helmParseError(
    `HELM ${kind}1 monomer ${rubyInspect(token)} is not allowed ` +
      `(allowed bases: ${allowed.join(", ")})`,
    offset,
  );
}

// Dot-separated monomer list with each token's absolute offset in the
// source (the body offset is the payload start).
function splitMonomers(payload: string, bodyOffset: number, kind: string): [string, number][] {
  if (payload === "") {
    throw helmParseError(`HELM ${kind} polymer contains no monomers`, bodyOffset);
  }

  const tokens: [string, number][] = [];
  let cursor = 0;
  for (const raw of payload.split(".")) {
    const offset = bodyOffset + cursor;
    if (raw === "") throw helmParseError(`empty HELM ${kind} monomer`, offset);
    if (raw !== raw.trim()) {
      throw helmParseError(`whitespace is not allowed in a HELM ${kind} monomer`, offset);
    }
    tokens.push([raw, offset]);
    cursor += raw.length + 1;
  }
  return tokens;
}

function helmParseError(message: string, offset: number): ParseError {
  return new ParseError(`HELM parse error at offset ${offset}: ${message}`);
}

// -- writing ------------------------------------------------------------

/** Emits canonical HELM for a Peptide or NucleicAcid node (or a
 * Formula holding exactly one of them). Reversed direction, terminal
 * caps, and modifications have no minimal-HELM form and raise
 * FormatError; the model is never silently simplified. */
export function writeHelm(input: Node): string {
  const node = singleNode(input);
  if (node instanceof Peptide) return writePeptide(node);
  if (node instanceof NucleicAcid) return writeNucleic(node);
  throw new FormatError(
    `HELM output supports a peptide or nucleic-acid node, got ${rubyClassName(node)}`,
  );
}

function singleNode(input: Node): Node {
  if (!(input instanceof Formula)) return input;
  const nodes = input.nodes;
  if (nodes.length !== 1) {
    throw new FormatError(
      `HELM output needs exactly one peptide or nucleic-acid node, got ${nodes.length} node(s)`,
    );
  }
  return nodes[0];
}

function writePeptide(peptide: Peptide): string {
  if (peptide.direction !== Peptide.DEFAULT_DIRECTION) {
    throw new FormatError(
      `HELM output cannot express peptide direction ${rubyInspect(peptide.direction)} (only N->C)`,
    );
  }
  if (peptide.nCap !== undefined || peptide.cCap !== undefined) {
    throw new FormatError(
      "HELM output cannot express peptide terminal caps " +
        `(N=${rubyInspect(peptide.nCap)}, C=${rubyInspect(peptide.cCap)})`,
    );
  }
  if (peptide.residues.length === 0) {
    throw new FormatError("HELM output needs at least one peptide residue");
  }

  const letters = peptide.residues.map(peptideLetter);
  return `PEPTIDE1{${letters.join(".")}}${HEADER}${VERSION}`;
}

function peptideLetter(residue: PeptideResidue): string {
  if (residue.modification !== undefined) {
    throw new FormatError(
      `HELM output cannot express peptide modification ${rubyInspect(residue.modification)} ` +
        `on ${residue.code} (only unmodified natural residues)`,
    );
  }
  const letter = PEPTIDE_THREE_TO_ONE.get(residue.code);
  if (letter === undefined) {
    throw new FormatError(
      `HELM output has no one-letter code for peptide residue ${rubyInspect(residue.code)}`,
    );
  }
  return letter;
}

function writeNucleic(node: NucleicAcid): string {
  if (node.direction !== NucleicAcid.DEFAULT_DIRECTION) {
    throw new FormatError(
      `HELM output cannot express nucleic-acid direction ${rubyInspect(node.direction)} (only 5->3)`,
    );
  }
  if (node.nCap !== undefined || node.cCap !== undefined) {
    throw new FormatError(
      "HELM output cannot express nucleic-acid terminal caps " +
        `(N=${rubyInspect(node.nCap)}, C=${rubyInspect(node.cCap)})`,
    );
  }
  if (!(NucleicAcid.KINDS as readonly string[]).includes(node.kind)) {
    throw new FormatError(
      `HELM output has no nucleic-acid kind ${rubyInspect(node.kind)} ` +
        `(allowed: ${NucleicAcid.KINDS.join(", ")})`,
    );
  }
  if (node.bases.length === 0) {
    throw new FormatError("HELM output needs at least one nucleic-acid base");
  }

  const monomers = node.bases.map((base) => nucleicMonomerText(node.kind, base));
  return `${node.kind}1{${monomers.join(".")}}${HEADER}${VERSION}`;
}

function nucleicMonomerText(kind: NucleicKind, base: NucleicBase): string {
  if (base.modification !== undefined) {
    throw new FormatError(
      `HELM output cannot express nucleic-acid modification ${rubyInspect(base.modification)} ` +
        `on base ${base.code}`,
    );
  }
  const allowed = NucleicAcid.BASES[kind] ?? [];
  if (!allowed.includes(base.code)) {
    throw new FormatError(
      `HELM output cannot express base ${rubyInspect(base.code)} in a ${kind} sequence ` +
        `(allowed: ${allowed.join(", ")})`,
    );
  }
  return kind === "DNA" ? `d(${base.code})P` : `R(${base.code})P`;
}

// The Ruby inspect shape for the error messages: double-quoted strings,
// nil for absent values.
function rubyInspect(value: string | undefined | null): string {
  return value === undefined || value === null ? "nil" : JSON.stringify(value);
}

// The reference's `node.class` in error messages (AsciiChem::Model::X).
function rubyClassName(node: Node): string {
  return `AsciiChem::Model::${node.constructor.name}`;
}
