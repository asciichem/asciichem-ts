// HELM (Hierarchical Editing Language for Macromolecules) ingest and
// egress edge (asciichem-ruby#353, asciichem-ruby#374). HELM is an
// exchange notation, not a native AsciiChem syntax: `parseHelm` maps
// the supported subset to the native Peptide / NucleicAcid nodes, and
// `writeHelm` emits canonical HELM back.
//
// Supported subset:
// - `PEPTIDE1{His.Ser.Gln}$$$$V2.0` — natural amino acids as
//   three-letter codes or one-letter codes (`H.S.Q`, including `U`
//   for Sec and `O` for Pyl); `[dX]` D-residues (`[dA]` → Ala with
//   modification `D`); bracketed residue modifications
//   `[Ac-Ala]`/`[Ala-NH2]` (prefix and suffix modifiers); and
//   terminal caps `[N=Ac]`/`[C=NH2]` (plus the aliases `[ac]`/`[Ac]`
//   at the N-terminus and `[am]`/`[NH2]` at the C-terminus).
// - `DNA1{d(A)P.d(G)P.d(C)P.d(T)P}$$$$V2.0` or `DNA1{A.G.C.T}` —
//   the optional `P` after each `d(B)`, or bare base letters; a
//   modification is carried inside the sugar parentheses as
//   `d(C(m6A))P` (bare `C(m6A)` also accepted); terminal caps as
//   `[N=OH]` / `[C=OH]`.
// - `RNA1{R(A)P.R(U)P}$$$$V2.0` or `RNA1{A.U}`.
//
// Sequences are always written in chemical order (N→C for peptides,
// 5'→3' for nucleic acids): a reversed AsciiChem direction is emitted
// in chemical order, and ingest always produces the default direction
// (`N->C` / `5->3`). Everything outside the supported subset (other
// chemistries, connection sections) is rejected with a positioned
// ParseError naming the offset.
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

const PEPTIDE_ONE_LETTER = new Map<string, string>(
  Object.entries(Peptide.ONE_LETTER_CODES),
);
const PEPTIDE_THREE_TO_ONE = new Map<string, string>();
for (const [letter, code] of PEPTIDE_ONE_LETTER) PEPTIDE_THREE_TO_ONE.set(code, letter);

const SUPPORTED_SECTIONS = ["PEPTIDE1", "DNA1", "RNA1"] as const;
const CAP_PATTERN = /^\[([NC])=([^\[\]\s]+)\]$/;
const BRACKET_MODIFICATION_PATTERN = /^\[([A-Za-z0-9]+)-([A-Za-z0-9]+)\]$/;

type CapSide = "N" | "C";
type Cap = [CapSide, string];

// -- parsing ------------------------------------------------------------

/** Parses a supported HELM string into a Formula holding one Peptide
 * or NucleicAcid node. */
export function parseHelm(source: string): Formula {
  const text = String(source);
  const headerIndex = text.indexOf(HEADER);
  if (headerIndex === -1) {
    throw helmParseError(`missing the ${HEADER} version terminator`, text.length);
  }

  const versionOffset = headerIndex + HEADER.length;
  const version = text.slice(versionOffset).trim();
  if (version !== VERSION) {
    throw helmParseError(
      `unsupported HELM version ${rubyInspect(version)} (expected ${VERSION})`,
      versionOffset,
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

  const payload = section.slice(bodyOffset, -1);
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
  const tokens = splitMonomers(payload, bodyOffset, "peptide");
  let nCap: string | undefined;
  let cCap: string | undefined;
  const residues: PeptideResidue[] = [];
  tokens.forEach(([token, offset], index) => {
    const cap =
      genericCap(token, offset, tokens.length, index, "peptide") ??
      aliasCap(token, offset, tokens.length, index);
    if (cap !== undefined) {
      const [side, value] = cap;
      if (side === "N") nCap = value;
      else cCap = value;
    } else {
      residues.push(parsePeptideMonomer(token, offset));
    }
  });
  if (residues.length === 0) {
    throw helmParseError("HELM peptide polymer contains no residues", bodyOffset);
  }

  const peptide = new Peptide(
    undefined,
    Peptide.DEFAULT_DIRECTION,
    nCap,
    cCap,
    residues,
  );
  return new Formula([peptide]);
}

// Generic terminal cap token `[N=...]` / `[C=...]`. Only the first
// token may be an N cap and only the last a C cap.
function genericCap(
  token: string,
  offset: number,
  tokenCount: number,
  index: number,
  kind: string,
): Cap | undefined {
  const match = CAP_PATTERN.exec(token);
  if (!match) return undefined;

  const side = match[1] as CapSide;
  if (side === "N" && index > 0) {
    throw helmParseError(
      `HELM ${kind} N-terminal cap ${rubyInspect(token)} must be the first monomer`,
      offset,
    );
  }
  if (side === "C" && index !== tokenCount - 1) {
    throw helmParseError(
      `HELM ${kind} C-terminal cap ${rubyInspect(token)} must be the last monomer`,
      offset,
    );
  }
  return [side, match[2]];
}

// Pistoia-style cap aliases: `[ac]`/`[Ac]` as the first monomer is an
// N-terminal Ac cap, `[am]`/`[NH2]` as the last is a C-terminal NH2 cap.
function aliasCap(
  token: string,
  offset: number,
  tokenCount: number,
  index: number,
): Cap | undefined {
  if (token === "[ac]" || token === "[Ac]") {
    if (index !== 0) {
      throw helmParseError(
        `HELM peptide N-terminal cap ${rubyInspect(token)} must be the first monomer`,
        offset,
      );
    }
    return ["N", "Ac"];
  }
  if (token === "[am]" || token === "[NH2]") {
    if (index !== tokenCount - 1) {
      throw helmParseError(
        `HELM peptide C-terminal cap ${rubyInspect(token)} must be the last monomer`,
        offset,
      );
    }
    return ["C", "NH2"];
  }
  return undefined;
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
  if (token.startsWith("[")) return bracketModifiedResidue(token, offset);

  let code = PEPTIDE_ONE_LETTER.get(token);
  if (code === undefined) code = threeLetterResidue(token, offset);
  return new PeptideResidue(code);
}

// Bracketed residue modifications in canonical label form:
// `[Ac-Ala]`, `[Boc-Gly]`, `[Ala-NH2]`, `[Ser-OH]`.
function bracketModifiedResidue(token: string, offset: number): PeptideResidue {
  const match = BRACKET_MODIFICATION_PATTERN.exec(token);
  if (match) {
    const first = match[1];
    const second = match[2];
    if (Peptide.PREFIX_MODIFIERS.includes(first) && Peptide.RESIDUE_CODES.includes(second)) {
      return new PeptideResidue(second, first);
    }
    if (Peptide.RESIDUE_CODES.includes(first) && Peptide.SUFFIX_MODIFIERS.includes(second)) {
      return new PeptideResidue(first, second);
    }
  }

  throw helmParseError(
    `unsupported HELM peptide monomer ${rubyInspect(token)} ` +
      "(only natural residues, [dX] D-residues, bracketed modifications " +
      "such as [Ac-Ala] or [Ala-NH2], and terminal caps are supported)",
    offset,
  );
}

function threeLetterResidue(token: string, offset: number): string {
  if (Peptide.RESIDUE_CODES.includes(token)) return token;

  throw helmParseError(
    `unknown HELM peptide monomer ${rubyInspect(token)} ` +
      "(expected a one-letter or three-letter natural amino-acid code)",
    offset,
  );
}

function nucleicNode(kind: NucleicKind, payload: string, bodyOffset: number): Formula {
  const tokens = splitMonomers(payload, bodyOffset, "nucleic-acid");
  let nCap: string | undefined;
  let cCap: string | undefined;
  const bases: NucleicBase[] = [];
  tokens.forEach(([token, offset], index) => {
    const cap = genericCap(token, offset, tokens.length, index, "nucleic-acid");
    if (cap !== undefined) {
      const [side, value] = cap;
      if (side === "N") nCap = value;
      else cCap = value;
    } else {
      bases.push(parseNucleicMonomer(kind, token, offset));
    }
  });
  if (bases.length === 0) {
    throw helmParseError("HELM nucleic-acid polymer contains no monomers", bodyOffset);
  }

  const node = new NucleicAcid(
    undefined,
    kind,
    NucleicAcid.DEFAULT_DIRECTION,
    nCap,
    cCap,
    bases,
  );
  return new Formula([node]);
}

function parseNucleicMonomer(kind: NucleicKind, token: string, offset: number): NucleicBase {
  const match = /^([dR])\(([ACGTU])(?:\(([^()]+)\))?\)P?$/.exec(token);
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
    return nucleicBase(kind, match[2], match[3], token, offset);
  }
  const bare = /^([ACGTU])(?:\(([^()]+)\))?$/.exec(token);
  if (bare) return nucleicBase(kind, bare[1], bare[2], token, offset);

  throw helmParseError(`unsupported HELM ${kind}1 monomer ${rubyInspect(token)}`, offset);
}

function nucleicBase(
  kind: NucleicKind,
  letter: string,
  modification: string | undefined,
  token: string,
  offset: number,
): NucleicBase {
  if (modification !== undefined && /\s/.test(modification)) {
    throw helmParseError(
      `HELM ${kind}1 base modification ${rubyInspect(modification)} must not contain whitespace`,
      offset,
    );
  }
  const allowed = NucleicAcid.BASES[kind];
  if (!allowed.includes(letter)) {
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

  return new NucleicBase(letter, modification);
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
 * Formula holding exactly one of them). Sequences are emitted in
 * chemical order, so reversed directions are expressed by reversing
 * the monomer order; modifications and terminal caps have a
 * documented bracket form. */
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
  if (peptide.residues.length === 0) {
    throw new FormatError("HELM output needs at least one peptide residue");
  }

  const tokens: string[] = [];
  if (peptide.nCap !== undefined) tokens.push(capToken("N", peptide.nCap));
  for (const residue of peptide.nToCResidues()) {
    tokens.push(peptideMonomerText(residue));
  }
  if (peptide.cCap !== undefined) tokens.push(capToken("C", peptide.cCap));
  return `PEPTIDE1{${tokens.join(".")}}${HEADER}${VERSION}`;
}

function peptideMonomerText(residue: PeptideResidue): string {
  const modification = residue.modification;
  const letter = PEPTIDE_THREE_TO_ONE.get(residue.code);
  if (modification === undefined || modification === "") {
    if (letter === undefined) {
      throw new FormatError(
        `HELM output has no one-letter code for peptide residue ${rubyInspect(residue.code)}`,
      );
    }
    return letter;
  }

  if (modification === "D") {
    if (letter === undefined) {
      throw new FormatError(
        `HELM output has no one-letter code for peptide residue ${rubyInspect(residue.code)}`,
      );
    }
    return `[d${letter}]`;
  }

  if (Peptide.PREFIX_MODIFIERS.includes(modification)) {
    return `[${modification}-${residue.code}]`;
  }
  if (Peptide.SUFFIX_MODIFIERS.includes(modification)) {
    return `[${residue.code}-${modification}]`;
  }

  throw new FormatError(
    `HELM output cannot express peptide modification ${rubyInspect(modification)} on ${residue.code}`,
  );
}

function writeNucleic(node: NucleicAcid): string {
  if (!(NucleicAcid.KINDS as readonly string[]).includes(node.kind)) {
    throw new FormatError(
      `HELM output has no nucleic-acid kind ${rubyInspect(node.kind)} ` +
        `(allowed: ${NucleicAcid.KINDS.join(", ")})`,
    );
  }
  if (node.bases.length === 0) {
    throw new FormatError("HELM output needs at least one nucleic-acid base");
  }

  const tokens: string[] = [];
  if (node.nCap !== undefined) tokens.push(capToken("N", node.nCap));
  for (const base of node.fiveToThreeBases()) {
    tokens.push(nucleicMonomerText(node.kind, base));
  }
  if (node.cCap !== undefined) tokens.push(capToken("C", node.cCap));
  return `${node.kind}1{${tokens.join(".")}}${HEADER}${VERSION}`;
}

function nucleicMonomerText(kind: NucleicKind, base: NucleicBase): string {
  const allowed = NucleicAcid.BASES[kind] ?? [];
  if (!allowed.includes(base.code)) {
    throw new FormatError(
      `HELM output cannot express base ${rubyInspect(base.code)} in a ${kind} sequence ` +
        `(allowed: ${allowed.join(", ")})`,
    );
  }

  const modification = base.modification;
  if (
    modification !== undefined &&
    (modification.includes("(") ||
      modification.includes(")") ||
      /\s/.test(modification) ||
      modification.includes("."))
  ) {
    throw new FormatError(
      `HELM output cannot express nucleic-acid modification ${rubyInspect(modification)} ` +
        `on base ${base.code}`,
    );
  }

  const monomer =
    modification !== undefined && modification !== ""
      ? `${base.code}(${modification})`
      : base.code;
  const sugar = kind === "DNA" ? "d" : "R";
  return `${sugar}(${monomer})P`;
}

function capToken(side: CapSide, value: string): string {
  if (value === "" || /[\s\[\]]/.test(value)) {
    throw new FormatError(`HELM output cannot express terminal cap ${rubyInspect(value)}`);
  }
  return `[${side}=${value}]`;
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
