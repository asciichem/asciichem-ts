// Opt-in structure expansion for biologic nodes (asciichem-ruby#373):
// turns a fixed-size polymer, peptide, or nucleic-acid node into a
// discrete Molecule for InChI derivation. The canonical model is never
// changed; expansion is only a derivation step bounded by a documented
// atom cap.
//
// - Polymer: a single plain repeat-unit block with a finite positive
//   integer `n` is expanded by repeating the authored repeat unit `n`
//   times between the head and tail fragments (default H).
// - Peptide: residues are expanded to a stereochemical SMILES chain
//   (L configuration by default; D flips the alpha centre); prefix
//   modifiers become N-acyl or stereo groups; N/C caps and terminal
//   OH/NH2 suffix modifiers are supported.
// - Nucleic acid: unmodified DNA/RNA bases are expanded to a
//   stereochemical phosphodiester SMILES chain in 5'->3' order with
//   free terminal OH groups.
import { AsciiChemError, ParseError } from "./errors.js";
import {
  Atom,
  Bond,
  Formula,
  Group,
  Molecule,
  Node,
  NucleicAcid,
  Peptide,
  PeptideResidue,
  Polymer,
} from "./model.js";
import { parseText } from "./parser.js";
import { parseSmiles } from "./smiles.js";

/** Documented cap on the number of atoms in an expanded structure. */
export const MAX_ATOMS = 256;

// Side-chain SMILES attached at the alpha carbon, in the
// `N[C@@H](R)C(=O)` backbone order. L configuration (Ile/Thr carry
// their side-chain stereocentre).
const PEPTIDE_SIDE_CHAINS = new Map<string, string>([
  ["Ala", "C"],
  ["Arg", "CCCNC(=N)N"],
  ["Asn", "CC(N)=O"],
  ["Asp", "CC(=O)O"],
  ["Cys", "CS"],
  ["Gln", "CCC(N)=O"],
  ["Glu", "CCC(=O)O"],
  ["His", "Cc1c[nH]cn1"],
  ["Ile", "[C@@H](C)CC"],
  ["Leu", "CC(C)C"],
  ["Lys", "CCCCN"],
  ["Met", "CCSC"],
  ["Phe", "Cc1ccccc1"],
  ["Ser", "CO"],
  ["Sec", "C[SeH]"],
  ["Thr", "[C@H](O)C"],
  ["Trp", "Cc1c[nH]c2ccccc12"],
  ["Tyr", "Cc1ccc(O)cc1"],
  ["Val", "C(C)C"],
  ["Pyl", "CCCCNC(=O)[C@@H]1N=CC[C@H]1C"],
]);

// N-acyl protecting groups, written as a branch starting at the
// carbonyl carbon bonded to the residue nitrogen.
const PEPTIDE_ACYL = new Map<string, string>([
  ["Ac", "C(=O)C"],
  ["Boc", "C(=O)OC(C)(C)C"],
  ["Fmoc", "C(=O)OCC1c2ccccc2-c2ccccc21"],
]);

// Nucleoside SMILES ordered from the 5'-O (leading atom) through
// C5' and the sugar ring to the 3'-O (trailing atom). Concatenating
// units with `P(=O)(O)` links the 3'-O of one unit to the 5'-O of
// the next as a phosphodiester.
const NUCLEIC_UNITS = new Map<string, Map<string, string>>([
  [
    "DNA",
    new Map<string, string>([
      ["A", "OC[C@H]1O[C@@H](n2c3c(c(N)ncn3)nc2)C[C@@H]1O"],
      ["C", "OC[C@H]1O[C@@H](n2c(=O)nc(N)cc2)C[C@@H]1O"],
      ["G", "OC[C@H]1O[C@@H](n2c3nc(N)[nH]c(=O)c3nc2)C[C@@H]1O"],
      ["T", "OC[C@H]1O[C@@H](n2c(=O)[nH]c(=O)c(C)c2)C[C@@H]1O"],
    ]),
  ],
  [
    "RNA",
    new Map<string, string>([
      ["A", "OC[C@H]1O[C@@H](n2cnc3c2ncnc3N)[C@H](O)[C@@H]1O"],
      ["C", "OC[C@H]1O[C@@H](n2c(=O)nc(N)cc2)[C@H](O)[C@@H]1O"],
      ["G", "OC[C@H]1O[C@@H](n2cnc3c(=O)[nH]c(N)nc23)[C@H](O)[C@@H]1O"],
      ["U", "OC[C@H]1O[C@@H](n2c(=O)[nH]c(=O)cc2)[C@H](O)[C@@H]1O"],
    ]),
  ],
]);

/** Expands a Polymer, Peptide, or NucleicAcid node into one discrete
 * Molecule, or raises AsciiChemError naming why the node cannot be
 * expanded. */
export function expandBiologic(node: Node): Molecule {
  if (node instanceof Peptide) return expandPeptide(node);
  if (node instanceof NucleicAcid) return expandNucleic(node);
  if (node instanceof Polymer) return expandPolymer(node);
  throw new AsciiChemError(`cannot expand ${rubyClassName(node)}`);
}

export function atomCount(node: Node): number {
  if (node instanceof Atom) return 1;
  if (node instanceof Molecule || node instanceof Group || node instanceof Formula) {
    return node.nodes.reduce((sum, child) => sum + atomCount(child), 0);
  }
  return 0;
}

// -- peptides -----------------------------------------------------------

function expandPeptide(peptide: Peptide): Molecule {
  const residues = peptide.nToCResidues();
  if (residues.length === 0) {
    throw new AsciiChemError("cannot expand peptide: sequence is empty");
  }

  validatePeptideCaps(peptide);
  if (residues.length > MAX_ATOMS) {
    throw new AsciiChemError(
      `cannot expand peptide: ${residues.length} residues exceed the atom cap (${MAX_ATOMS})`,
    );
  }

  const smiles = peptideSmiles(residues, peptide.nCap, peptide.cCap);
  return moleculeFromSmiles(smiles, "peptide");
}

function validatePeptideCaps(peptide: Peptide): void {
  const nCap = peptide.nCap;
  if (nCap !== undefined && nCap !== "H" && !PEPTIDE_ACYL.has(nCap)) {
    throw new AsciiChemError(
      `cannot expand peptide: unsupported N-terminal cap ${rubyInspect(nCap)}`,
    );
  }
  const cCap = peptide.cCap;
  if (cCap !== undefined && cCap !== "OH" && cCap !== "NH2") {
    throw new AsciiChemError(
      `cannot expand peptide: unsupported C-terminal cap ${rubyInspect(cCap)}`,
    );
  }
}

function peptideSmiles(
  residues: readonly PeptideResidue[],
  nCap: string | undefined,
  cCap: string | undefined,
): string {
  const parts: string[] = [];
  residues.forEach((residue, index) => {
    const first = index === 0;
    const last = index === residues.length - 1;
    parts.push(peptideResidueSmiles(residue, first, last, nCap, cCap));
  });
  return parts.join("");
}

function peptideResidueSmiles(
  residue: PeptideResidue,
  first: boolean,
  last: boolean,
  nCap: string | undefined,
  cCap: string | undefined,
): string {
  const code = residue.code;
  const modification = residue.modification;
  if (code !== "Gly" && code !== "Pro" && !PEPTIDE_SIDE_CHAINS.has(code)) {
    throw new AsciiChemError(`cannot expand peptide: unknown residue ${rubyInspect(code)}`);
  }

  let prefixAcyl = peptidePrefixAcyl(modification);
  if (first && nCap !== undefined && PEPTIDE_ACYL.has(nCap)) {
    if (prefixAcyl !== undefined) {
      throw new AsciiChemError(
        `cannot expand peptide: two N-terminal acyl groups (${nCap} and ${modification})`,
      );
    }
    prefixAcyl = PEPTIDE_ACYL.get(nCap);
  }
  const terminal = peptideTerminalAtom(modification, last, cCap);
  if (code === "Pro" && prefixAcyl !== undefined && !first) {
    throw new AsciiChemError(
      "cannot expand peptide: N-acylation of internal proline is not supported",
    );
  }

  const body = peptideBackboneSmiles(code, modification, prefixAcyl);
  return last ? `${body}${terminal ?? ""}` : body;
}

function peptidePrefixAcyl(modification: string | undefined): string | undefined {
  if (modification === undefined) return undefined;
  if (modification === "D" || modification === "L") return undefined;

  const acyl = PEPTIDE_ACYL.get(modification);
  if (acyl !== undefined) return acyl;

  if (modification === "OH" || modification === "NH2") return undefined;

  throw new AsciiChemError(
    `cannot expand peptide: unsupported modification ${rubyInspect(modification)}`,
  );
}

function peptideTerminalAtom(
  modification: string | undefined,
  last: boolean,
  cCap: string | undefined,
): string | undefined {
  if (modification === "OH" || modification === "NH2") {
    if (!last) {
      throw new AsciiChemError(
        `cannot expand peptide: suffix modifier ${rubyInspect(modification)} ` +
          "on a non-terminal residue",
      );
    }
    return modification === "OH" ? "O" : "N";
  }
  if (!last) return undefined;

  const cap = cCap || "OH";
  switch (cap) {
    case "OH":
      return "O";
    case "NH2":
      return "N";
    default:
      throw new AsciiChemError(
        `cannot expand peptide: unsupported C-terminal cap ${rubyInspect(cap)}`,
      );
  }
}

function peptideBackboneSmiles(
  code: string,
  modification: string | undefined,
  prefixAcyl: string | undefined,
): string {
  const dConfig = modification === "D";
  if (code === "Gly") {
    return prefixAcyl !== undefined ? `N(${prefixAcyl})CC(=O)` : "NCC(=O)";
  }
  if (code === "Pro") {
    const stereo = dConfig ? "@@" : "@";
    if (prefixAcyl !== undefined) {
      return `N1(${prefixAcyl})CCC[C${stereo}H]1C(=O)`;
    }
    return `N1CCC[C${stereo}H]1C(=O)`;
  }
  const stereo = dConfig ? "@" : "@@";
  const acyl = prefixAcyl !== undefined ? `(${prefixAcyl})` : "";
  return `N${acyl}[C${stereo}H](${PEPTIDE_SIDE_CHAINS.get(code)})C(=O)`;
}

// -- nucleic acids ------------------------------------------------------

function expandNucleic(node: NucleicAcid): Molecule {
  const bases = node.fiveToThreeBases();
  if (bases.length === 0) {
    throw new AsciiChemError("cannot expand nucleic acid: sequence is empty");
  }

  validateNucleicCaps(node);
  if (!(NucleicAcid.KINDS as readonly string[]).includes(node.kind)) {
    throw new AsciiChemError(`cannot expand nucleic acid: unknown kind ${rubyInspect(node.kind)}`);
  }
  if (bases.length * 15 > MAX_ATOMS) {
    throw new AsciiChemError(
      `cannot expand nucleic acid: ${bases.length} bases exceed the atom cap (${MAX_ATOMS})`,
    );
  }

  const units = NUCLEIC_UNITS.get(node.kind);
  if (units === undefined) {
    throw new AsciiChemError(`cannot expand nucleic acid: unknown kind ${rubyInspect(node.kind)}`);
  }
  const parts = bases.map((base) => {
    if (base.modification !== undefined && base.modification !== "") {
      throw new AsciiChemError(
        `cannot expand nucleic acid: modified base ${base.code}(${base.modification}) ` +
          "is not supported",
      );
    }

    const unit = units.get(base.code);
    if (unit === undefined) {
      throw new AsciiChemError(
        `cannot expand nucleic acid: base ${rubyInspect(base.code)} is not allowed in ${node.kind}`,
      );
    }
    return unit;
  });
  return moleculeFromSmiles(parts.join("P(=O)(O)"), "nucleic acid");
}

function validateNucleicCaps(node: NucleicAcid): void {
  if (node.nCap !== undefined && node.nCap !== "OH") {
    throw new AsciiChemError(
      `cannot expand nucleic acid: unsupported N-terminal cap ${rubyInspect(node.nCap)}`,
    );
  }
  if (node.cCap !== undefined && node.cCap !== "OH") {
    throw new AsciiChemError(
      `cannot expand nucleic acid: unsupported C-terminal cap ${rubyInspect(node.cCap)}`,
    );
  }
}

// -- polymers -----------------------------------------------------------

function expandPolymer(node: Polymer): Molecule {
  const params = node.params ?? {};
  const n: unknown = params["n"];
  if (typeof n !== "string" || !/^[1-9]\d*$/.test(n)) {
    throw new AsciiChemError(
      `cannot expand polymer: degree of polymerization n=${rubyInspect(n)} ` +
        "is not a fixed positive integer",
    );
  }

  const blocks = node.blocks ?? [];
  if (
    !(
      blocks.length === 1 &&
      blocks[0].name === undefined &&
      blocks[0].count === undefined
    )
  ) {
    throw new AsciiChemError(
      "cannot expand polymer: only a single plain repeat-unit block is expandable",
    );
  }
  const block = blocks[0];
  if (block.nodes.length === 0) {
    throw new AsciiChemError("cannot expand polymer: repeat unit is empty");
  }

  const count = Number.parseInt(n, 10);
  if (count > MAX_ATOMS) {
    throw new AsciiChemError(
      `cannot expand polymer: n=${count} exceeds the atom cap (${MAX_ATOMS})`,
    );
  }

  const body = smilesForBiologicNodes(block.nodes);
  const head = capSmiles(params["head"] || "H", "head");
  const tail = capSmiles(params["tail"] || "H", "tail");
  const bodyAtoms = atomCount(parseSmiles(body));
  if (count * bodyAtoms > MAX_ATOMS) {
    throw new AsciiChemError(
      `cannot expand polymer: expanded structure has at least ${count * bodyAtoms} atoms, ` +
        `exceeding the atom cap (${MAX_ATOMS})`,
    );
  }

  const smiles = `${head}${body.repeat(count)}${tail}`;
  const molecule = moleculeFromSmiles(smiles, "polymer");
  if (atomCount(molecule) > MAX_ATOMS) {
    throw new AsciiChemError(
      `cannot expand polymer: expanded structure exceeds the atom cap (${MAX_ATOMS})`,
    );
  }
  return molecule;
}

function capSmiles(text: string, label: string): string {
  const stripped = String(text).trim();
  if (stripped === "H") return "";

  let formula: Formula;
  try {
    formula = parseText(stripped);
  } catch (error) {
    if (error instanceof ParseError) {
      throw new AsciiChemError(
        `cannot expand polymer: ${label} fragment ${rubyInspect(text)} is not supported (${error.message})`,
      );
    }
    throw error;
  }
  const first = formula.nodes[0];
  if (formula.nodes.length !== 1 || !(first instanceof Molecule)) {
    throw new AsciiChemError(
      `cannot expand polymer: ${label} fragment ${rubyInspect(text)} is not a single fragment`,
    );
  }
  return smilesForBiologicNodes(first.nodes);
}

// Converts an AsciiChem formula-style node list (explicit bonds,
// hydrogens as attached H markers, parenthesised branches) into a
// SMILES fragment. Formula-compressed groups such as `C_6H_5`
// (subscripted heavy atoms) do not define a unique structure and
// are rejected.
function smilesForBiologicNodes(nodes: readonly Node[]): string {
  let out = "";
  let pending: string | undefined;
  let haveAtom = false;

  for (const node of nodes) {
    if (node instanceof Atom) {
      const [fragment, nextPending, nextHaveAtom] = smilesAtomFragment(node, pending, haveAtom);
      out += fragment;
      pending = nextPending;
      haveAtom = nextHaveAtom;
    } else if (node instanceof Bond) {
      if (pending !== undefined) {
        throw new AsciiChemError("cannot expand polymer: two bond tokens in a row");
      }
      pending = node.kind;
    } else if (node instanceof Group) {
      const [fragment, nextPending] = smilesGroupFragment(node, pending);
      out += fragment;
      pending = nextPending;
    } else if (node instanceof Molecule) {
      out += smilesForBiologicNodes(node.nodes);
    } else {
      throw new AsciiChemError(
        `cannot expand polymer: unsupported node ${rubyClassName(node)} in repeat unit`,
      );
    }
  }
  if (pending !== undefined) {
    throw new AsciiChemError("cannot expand polymer: dangling bond token");
  }
  if (out === "") throw new AsciiChemError("cannot expand polymer: empty fragment");

  return out;
}

function smilesAtomFragment(
  node: Atom,
  pending: string | undefined,
  haveAtom: boolean,
): [string, string | undefined, boolean] {
  if (node.element === "H") {
    if (pending !== undefined) return [`${bondSymbol(pending)}[H]`, undefined, true];
    if (haveAtom) return ["", undefined, haveAtom];

    throw new AsciiChemError(
      "cannot expand polymer: hydrogen fragment has no attachment atom",
    );
  }

  validateSmilesAtom(node);
  let fragment = "";
  if (pending !== undefined) {
    fragment += bondSymbol(pending);
    pending = undefined;
  } else if (haveAtom) {
    throw new AsciiChemError(
      "cannot expand polymer: adjacent atoms without an explicit bond token",
    );
  }
  fragment += node.element;
  return [fragment, pending, true];
}

function smilesGroupFragment(
  node: Group,
  pending: string | undefined,
): [string, string | undefined] {
  if (node.multiplicity !== undefined) {
    throw new AsciiChemError("cannot expand polymer: grouped multiplicity is not supported");
  }
  if (node.bracket !== "paren") {
    throw new AsciiChemError("cannot expand polymer: only parenthesised branches are supported");
  }

  const innerNodes = node.nodes.flatMap((child) =>
    child instanceof Molecule ? child.nodes : [child],
  );
  const inner = smilesForBiologicNodes(innerNodes);
  const branchBond = pending !== undefined ? bondSymbol(pending) : "";
  return [`(${branchBond}${inner})`, undefined];
}

function validateSmilesAtom(atom: Atom): void {
  if (atom.subscript !== undefined) {
    throw new AsciiChemError(
      `cannot expand polymer: formula-compressed atom ${atom.element}_${atom.subscript} ` +
        "does not define a unique structure",
    );
  }
  const unsupported = [
    atom.isotope,
    atom.atomicNumber,
    atom.superscript,
    atom.charge,
    atom.oxidationState,
    atom.lonePairs,
    atom.radicalElectrons,
    atom.ringClosures,
    atom.aromatic,
    atom.hydrogens,
    atom.atomParity,
    atom.chirality,
    atom.atomMap,
  ];
  if (!unsupported.every((value) => value === undefined || value === null || value === false)) {
    throw new AsciiChemError(
      `cannot expand polymer: annotated atom ${atom.element} is not supported`,
    );
  }
}

function bondSymbol(kind: string): string {
  switch (kind) {
    case "single":
    case "-":
      return "-";
    case "double":
    case "=":
      return "=";
    case "triple":
    case "#":
      return "#";
    case "aromatic":
    case ":":
      return ":";
    default:
      throw new AsciiChemError(
        `cannot expand polymer: unsupported bond kind ${rubyInspectSymbol(kind)}`,
      );
  }
}

function moleculeFromSmiles(smiles: string, kind: string): Molecule {
  const formula = parseSmiles(smiles);
  const molecules = formula.nodes.filter((node): node is Molecule => node instanceof Molecule);
  if (formula.nodes.length !== 1 || molecules.length !== 1) {
    throw new AsciiChemError(
      `cannot expand ${kind}: expanded structure is not a single molecule`,
    );
  }

  const molecule = molecules[0];
  const atoms = atomCount(molecule);
  if (atoms > MAX_ATOMS) {
    throw new AsciiChemError(
      `cannot expand ${kind}: expanded structure has ${atoms} atoms, ` +
        `exceeding the atom cap (${MAX_ATOMS})`,
    );
  }
  return molecule;
}

function rubyInspect(value: unknown): string {
  if (value === undefined || value === null) return "nil";
  if (typeof value === "string") return JSON.stringify(value);
  return String(value);
}

function rubyInspectSymbol(kind: string): string {
  return kind.startsWith(":") ? kind : `:${kind}`;
}

function rubyClassName(node: Node): string {
  return `AsciiChem::Model::${node.constructor.name}`;
}
