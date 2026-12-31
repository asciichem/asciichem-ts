// The built-in linter checks — the TypeScript mirror of the Ruby
// reference's check set (the corpus's linter-expectations family
// arbitrates the messages; substrings and node labels are pinned
// there, never invented here).
//
// Ported: balance, biologic sequence, bracket balance, charge balance,
// crystal sanity, element validation, identifier consistency, identifier
// format, the engine-scaled identity cross-check, isotope sanity,
// mechanism flow, polymer count, unclosed rings, and valence. (The
// reference's spectrum-peak and z-matrix-reference checks gate model
// constructs this slice does not lint yet.)
//
// Every check is total: it reports, it never throws.
import {
  Atom,
  Crystal,
  Electron,
  Group,
  Mechanism,
  MechanismStep,
  Molecule,
  NucleicAcid,
  Peptide,
  Polymer,
  Reaction,
  ReactionTerm,
} from "../model.js";
import { buildGraph } from "../structure.js";
import { bondOrderSum } from "../perception.js";
import { known as elementKnown, atomicNumber, maxValence } from "../periodic-table.js";
import {
  identifierDiagnostic,
  knownConvention,
  inchiFormulaCounts,
  smilesElementSet,
} from "../identifiers.js";
import { AsciiChemError, ParseError } from "../errors.js";
import { parseText } from "../parser.js";
import { identityFor, INSTALL_GUIDE, EngineMissingError } from "../inchi.js";
import {
  Diagnostic,
  LintCheck,
  lintError,
  lintInfo,
  lintWarning,
  registerCheck,
  walkNodes,
  LintOptions,
} from "../linter.js";

// -- shared enumeration helpers (the BalanceCheck's recursive walk) --

type Counts = Record<string, number>;

function addInto(target: Counts, source: Counts, multiplier = 1): void {
  for (const [element, count] of Object.entries(source)) {
    target[element] = (target[element] ?? 0) + count * multiplier;
  }
}

// Recursive atom-count enumeration with the current multiplier; null
// when the node kind carries no enumerable atoms (conservative skip).
function enumerateAtoms(node: unknown, multiplier: number): Counts | null {
  if (node instanceof Atom) {
    const sub = node.subscript === undefined ? NaN : Number(node.subscript);
    const count = (Number.isInteger(sub) && sub > 0 ? sub : 1) * multiplier;
    return { [node.element]: count };
  }
  if (node instanceof Molecule) return enumerateMany(node.nodes, multiplier * node.stoichiometricCoefficient());
  if (node instanceof Electron) return {};
  if (node instanceof Group) {
    const mult = node.multiplicity === undefined ? NaN : Number(node.multiplicity);
    const groupMultiplier = (Number.isInteger(mult) && mult > 0 ? mult : 1) * multiplier;
    return enumerateMany(node.nodes, groupMultiplier);
  }
  return null;
}

function enumerateMany(nodes: readonly unknown[], multiplier: number): Counts | null {
  const result: Counts = {};
  for (const node of nodes) {
    const counts = enumerateAtoms(node, multiplier);
    if (counts === null) return null;
    addInto(result, counts);
  }
  return result;
}

// Charge string ("2+", "+", "-1", "2-") as a signed integer; 0 for
// absent/empty/unparseable.
function parseCharge(charge: string | undefined): number {
  if (charge === undefined || charge === "") return 0;
  const digitsFirst = /^(\d*)([+-])$/.exec(charge);
  const signFirst = digitsFirst === null ? /^([+-])(\d*)$/.exec(charge) : null;
  const match = digitsFirst ?? signFirst;
  if (match === null) return 0;
  const digits = digitsFirst !== null ? match[1] : match[2];
  const n = digits === "" ? 1 : Number(digits);
  return charge.includes("+") ? n : -n;
}

function enumerateCharge(node: unknown): number | null {
  if (node instanceof Atom) return parseCharge(node.charge);
  if (node instanceof Group) {
    const mult = node.multiplicity === undefined ? NaN : Number(node.multiplicity);
    const multiplier = Number.isInteger(mult) && mult > 0 ? mult : 1;
    const inner = sumCharge(node.nodes);
    return inner === null ? null : inner * multiplier;
  }
  if (node instanceof Molecule) return sumCharge(node.nodes);
  if (node instanceof Electron) return node.chargeValue();
  return 0;
}

function sumCharge(nodes: readonly unknown[]): number | null {
  let total = 0;
  for (const node of nodes) {
    const charge = enumerateCharge(node);
    if (charge === null) return null;
    total += charge;
  }
  return total;
}

function formatCharge(value: number): string {
  if (value === 0) return "0";
  return value > 0 ? `+${value}` : `${value}`;
}

function compositionDiffStrings(moleculeCounts: Counts, identifierCounts: Counts): string[] {
  const keys = [...new Set([...Object.keys(moleculeCounts), ...Object.keys(identifierCounts)])].sort();
  const diffs: string[] = [];
  for (const element of keys) {
    const actual = moleculeCounts[element] ?? 0;
    const expected = identifierCounts[element] ?? 0;
    if (actual !== expected) diffs.push(`${element}: ${actual} vs ${expected}`);
  }
  return diffs;
}

function formulaString(counts: Counts): string {
  return Object.entries(counts)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([element, count]) => (count === 1 ? element : `${element}${count}`))
    .join("");
}

// -- balance -------------------------------------------------------------

// Verifies that a reaction is stoichiometrically balanced — the atom
// counts on the reactants side equal those on the products side.
// Coefficients and group multiplicities are applied. Electrons,
// conditions, and the arrow kind are ignored; any molecule that can't
// be enumerated is skipped, not flagged.
const balanceCheck: LintCheck = (formula) => {
  const diagnostics: Diagnostic[] = [];
  for (const node of walkNodes(formula)) {
    if (!(node instanceof Reaction)) continue;
    const reactants = countSide(node.reactants);
    const products = countSide(node.products);
    if (reactants === null || products === null) continue;
    if (sameCounts(reactants, products)) continue;
    diagnostics.push(
      lintError(`Reaction is not balanced: ${diffStringFrom(reactants, products)}`, node, elementDeltas(reactants, products)),
    );
  }
  return diagnostics;
};

function countSide(molecules: readonly ReactionTerm[]): Counts | null {
  const counts: Counts = {};
  for (const molecule of molecules) {
    const own = enumerateAtoms(molecule, 1);
    if (own === null) return null;
    addInto(counts, own);
  }
  return counts;
}

function sameCounts(a: Counts, b: Counts): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((element) => (a[element] ?? 0) === (b[element] ?? 0));
}

// "E: r vs p" for every element whose counts differ — the numbers
// behind the message.
function diffStringFrom(reactants: Counts, products: Counts): string {
  const keys = [...new Set([...Object.keys(reactants), ...Object.keys(products)])].sort();
  const parts: string[] = [];
  for (const element of keys) {
    const r = reactants[element] ?? 0;
    const p = products[element] ?? 0;
    if (r !== p) parts.push(`${element}: ${r} vs ${p}`);
  }
  return parts.join(", ");
}

// Element => [reactant_count, product_count] for every element whose
// counts differ — the structured form of the same numbers.
function elementDeltas(reactants: Counts, products: Counts): Record<string, [number, number]> {
  const deltas: Record<string, [number, number]> = {};
  for (const element of new Set([...Object.keys(reactants), ...Object.keys(products)])) {
    const r = reactants[element] ?? 0;
    const p = products[element] ?? 0;
    if (r !== p) deltas[element] = [r, p];
  }
  return deltas;
}

// -- bracket balance -------------------------------------------------------

// Verifies that group brackets are matched. The grammar already
// enforces this at parse time; the linter adds defence in depth for
// direct model construction.
const bracketBalanceCheck: LintCheck = (formula) => {
  const diagnostics: Diagnostic[] = [];
  const expected: Record<string, [string, string]> = {
    paren: ["(", ")"],
    square: ["[", "]"],
    brace: ["{", "}"],
  };
  for (const node of walkNodes(formula)) {
    if (!(node instanceof Group)) continue;
    const [open, close] = expected[node.bracket];
    if (node.openChar !== open) {
      diagnostics.push(
        lintError(
          `Group bracket kind "${node.bracket}" expected opening "${open}", got "${node.openChar}"`,
          node,
        ),
      );
    }
    if (node.closeChar !== close) {
      diagnostics.push(
        lintError(
          `Group bracket kind "${node.bracket}" expected closing "${close}", got "${node.closeChar}"`,
          node,
        ),
      );
    }
  }
  return diagnostics;
};

// -- charge balance --------------------------------------------------------

// Verifies charge conservation in reactions: total formal charge on
// the reactants side equals total on the products side. Parallel to
// the balance check — a reaction can be stoichiometrically balanced
// but charge-imbalanced.
const chargeBalanceCheck: LintCheck = (formula) => {
  const diagnostics: Diagnostic[] = [];
  for (const node of walkNodes(formula)) {
    if (!(node instanceof Reaction)) continue;
    const reactants = totalCharge(node.reactants);
    const products = totalCharge(node.products);
    if (reactants === null || products === null) continue;
    if (reactants === products) continue;
    diagnostics.push(
      lintError(
        `Reaction charge is not balanced: reactants ${formatCharge(reactants)} vs products ${formatCharge(products)}`,
        node,
      ),
    );
  }
  return diagnostics;
};

function totalCharge(molecules: readonly ReactionTerm[]): number | null {
  let total = 0;
  for (const molecule of molecules) {
    const charge = enumerateCharge(molecule);
    if (charge === null) return null;
    total += charge * molecule.stoichiometricCoefficient();
  }
  return total;
}

// -- crystal sanity ----------------------------------------------------------

// Validates unit-cell parameters on a Crystal node: lengths positive,
// angles in (0, 180], fractional coordinates in [0, 1). Each cell
// parameter is optional — missing values are skipped, not flagged,
// and non-numeric captures are skipped too (the reference's
// `Float(value, exception: false)`; the model keeps authored strings).
const crystalSanityCheck: LintCheck = (formula) => {
  const diagnostics: Diagnostic[] = [];
  for (const node of walkNodes(formula)) {
    if (!(node instanceof Crystal)) continue;
    for (const dim of ["a", "b", "c"] as const) {
      const value = node[dim];
      const number = numericCell(value);
      if (number === undefined) continue;
      if (number > 0) continue;
      diagnostics.push(lintError(`Crystal ${dim} must be positive, got ${value}`, node));
    }
    for (const dim of ["alpha", "beta", "gamma"] as const) {
      const value = node[dim];
      const number = numericCell(value);
      if (number === undefined) continue;
      if (number > 0 && number <= 180) continue;
      diagnostics.push(lintError(`Crystal ${dim} must be in (0, 180], got ${value}`, node));
    }
    for (const atom of node.atoms) {
      for (const axis of ["xFract", "yFract", "zFract"] as const) {
        const value = atom[axis];
        if (value === undefined) continue;
        if (value >= 0 && value < 1) continue;
        diagnostics.push(
          lintWarning(
            `Fractional coordinate ${axis}=${value} on ${atom.element} is outside [0, 1)`,
            node,
          ),
        );
      }
    }
  }
  return diagnostics;
};

// The reference's `Float(value, exception: false)`: a numeric string
// parses, anything else skips the check.
function numericCell(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value.trim());
  return Number.isNaN(parsed) ? undefined : parsed;
}

// -- element validation -------------------------------------------------------

// Validates that each Atom's element symbol is in the periodic table.
// Catches typos like `Hx`, `Cy`, `Oq` that would otherwise silently
// parse and produce nonsense output. Severity is `warning`, not
// `error` — the parser is total and might intentionally accept
// placeholder elements (e.g. `X` for "unknown halogen").
const elementValidationCheck: LintCheck = (formula) => {
  const diagnostics: Diagnostic[] = [];
  for (const node of walkNodes(formula)) {
    if (!(node instanceof Atom)) continue;
    if (elementKnown(node.element)) continue;
    diagnostics.push(
      lintWarning(`Unknown element symbol ${JSON.stringify(node.element)}; not in the periodic table`, node),
    );
  }
  return diagnostics;
};

// -- identifier consistency ----------------------------------------------------

// Cross-checks identifier values against the molecule they annotate,
// where checkable offline:
//
// - InChI: the formula layer's element counts must match the
//   molecule's composition (error — the formula layer is
//   authoritative).
// - SMILES: the element set must agree with the molecule's elements
//   (warning — implicit hydrogens are tolerated, so only set membership
//   is checkable without a full parser).
//
// Identifiers describe the *substance*, not the stoichiometric
// multiplier, so comparisons use the composition without the
// coefficient.
const identifierConsistencyCheck: LintCheck = (formula) => {
  const diagnostics: Diagnostic[] = [];
  for (const node of walkNodes(formula)) {
    if (!(node instanceof Molecule)) continue;
    const counts = node.elementCounts(false);
    for (const identifier of node.identifiers) {
      if (identifier.convention === "inchi") {
        const inchiCounts = inchiFormulaCounts(identifier.value);
        if (inchiCounts === null) continue; // malformed — format check reports it
        const diffs = compositionDiffStrings(counts, inchiCounts);
        if (diffs.length === 0) continue;
        diagnostics.push(
          lintError(
            `InChI formula ${formulaString(inchiCounts)} does not match molecule ` +
              `${formulaString(counts)}: ${diffs.join(", ")}`,
            node,
          ),
        );
      } else if (identifier.convention === "smiles") {
        const message = smilesMismatch(counts, identifier.value);
        if (message !== null) diagnostics.push(lintWarning(message, node));
      }
    }
  }
  return diagnostics;
};

// null when the SMILES element set agrees with the molecule (implicit
// hydrogens tolerated); a message otherwise.
function smilesMismatch(counts: Counts, smiles: string): string | null {
  const smilesElements = smilesElementSet(smiles);
  if (smilesElements === null) return null; // unanalysable — format check reports it
  const elements = Object.keys(counts);
  const extra = smilesElements.filter((el) => !elements.includes(el)).sort();
  const missing = elements.filter((el) => el !== "H" && !smilesElements.includes(el)).sort();
  if (extra.length === 0 && missing.length === 0) return null;
  return `SMILES elements ${JSON.stringify(smilesElements)} do not match molecule ` +
    `${formulaString(counts)}: unexpected ${JSON.stringify(extra)}, missing ${JSON.stringify(missing)}`;
}

// -- identifier format --------------------------------------------------------

// Validates the *format* of molecule identifier annotations
// (`@cas("...")`, `@inchi("...")`, `@smiles("...")`) whose convention
// has a registered offline validator. Lexical/checksum only — checking
// that an identifier is actually *assigned* to a substance is
// resolution, not linting. Conventions without a validator (e.g.
// `iupac`, `cid`) are skipped silently.
const identifierFormatCheck: LintCheck = (formula) => {
  const diagnostics: Diagnostic[] = [];
  for (const node of walkNodes(formula)) {
    if (!(node instanceof Molecule)) continue;
    for (const identifier of node.identifiers) {
      if (!knownConvention(identifier.convention)) continue;
      const message = identifierDiagnostic(identifier.convention, identifier.value);
      if (message === null) continue;
      const hill = node.hillFormula();
      diagnostics.push(
        lintError(`${message} (${identifier.convention} identifier on ${hill === "" ? "molecule" : hill})`, node),
      );
    }
  }
  return diagnostics;
};

// -- identity cross-check (engine-scaled) ---------------------------------------

// Structural cross-check of identity annotations. Where the identifier
// consistency check compares offline-analysable layers (formula
// composition), this check derives the InChI of the drawn structure via
// the configured engine and compares it to the annotated `@inchi` —
// catching transcription errors that composition checks cannot (wrong
// connectivity, stereo, isotopes).
//
// Behaviour is engine-scaled: with no engine configured the check
// emits one warning explaining how to enable it (protection off is
// worth saying); with an engine, mismatches are errors. Molecules
// without identity annotations are never checked.
const identityCrossCheck: LintCheck = (formula, options: LintOptions) => {
  const annotated: Molecule[] = [];
  for (const node of walkNodes(formula)) {
    if (!(node instanceof Molecule)) continue;
    if (node.identifiers.some((identifier) => identifier.convention === "inchi" || identifier.convention === "inchikey")) {
      annotated.push(node);
    }
  }
  if (annotated.length === 0) return [];

  const engine = options.engine ?? undefined;
  if (engine === undefined || engine === null) {
    return [lintWarning(skipMessage(annotated.length))];
  }
  return annotated.flatMap((molecule) => crossCheck(molecule, engine));
};

function crossCheck(molecule: Molecule, engine: NonNullable<LintOptions["engine"]>): Diagnostic[] {
  let identity: { inchi: string; inchikey?: string };
  try {
    identity = identityFor(molecule, engine);
  } catch (error) {
    if (error instanceof EngineMissingError || error instanceof AsciiChemError) {
      // Not derivable (e.g. a formula is not a structure: no bonds) or
      // the engine rejected it — report, never raise: the linter stays
      // total.
      return [lintWarning(`cannot derive InChI for cross-check: ${error.message}`, molecule)];
    }
    throw error;
  }
  return molecule.identifiers.flatMap((identifier) => {
    if (identifier.convention === "inchi") {
      if (identifier.value === identity.inchi) return [];
      return [
        lintError(
          `InChI annotation does not match the drawn structure: annotated ${identifier.value}, ` +
            `computed ${identity.inchi}`,
          molecule,
        ),
      ];
    }
    if (identifier.convention === "inchikey") {
      if (identity.inchikey === undefined || identifier.value === identity.inchikey) return [];
      return [
        lintError(
          `InChIKey annotation does not match the drawn structure: annotated ${identifier.value}, ` +
            `computed ${identity.inchikey}`,
          molecule,
        ),
      ];
    }
    return [];
  });
}

function skipMessage(count: number): string {
  return `structural identity cross-check skipped for ${count} annotated molecule(s): ` +
    `no InChI engine configured — ${INSTALL_GUIDE}`;
}

// -- isotope sanity -----------------------------------------------------------

// Sanity-checks isotope mass numbers against the element's atomic
// number: a nucleus can't have fewer protons than its mass number
// suggests. Unknown elements produce an info diagnostic, not an error.
const isotopeSanityCheck: LintCheck = (formula) => {
  const diagnostics: Diagnostic[] = [];
  for (const node of walkNodes(formula)) {
    if (!(node instanceof Atom) || node.isotope === undefined) continue;
    const z = atomicNumber(node.element);
    if (z === undefined) {
      diagnostics.push(
        lintInfo(
          `Element ${JSON.stringify(node.element)} not in periodic table; skipping isotope check`,
          node,
        ),
      );
      continue;
    }
    const mass = Number.parseInt(node.isotope, 10);
    if (mass >= z) continue;
    diagnostics.push(
      lintError(`Isotope mass ${mass} is less than atomic number ${z} for ${node.element}`, node),
    );
  }
  return diagnostics;
};

// -- unclosed rings -------------------------------------------------------------

// Flags ring closure digits that have no matching partner. Catches
// typos like `C1-C-C` (digit 1 opened but never closed). Uses the
// shared ring-bond pairing (structure.ts, the RingBonds port) as the
// single source of truth: walk atoms in source order; a digit still
// open at the end belongs to an unclosed atom.
const unclosedRingCheck: LintCheck = (formula) => {
  const diagnostics: Diagnostic[] = [];
  for (const node of walkNodes(formula)) {
    if (!(node instanceof Molecule)) continue;
    const { atoms } = buildGraph(node);
    const open = new Map<string, Atom>();
    for (const atom of atoms) {
      if (atom.ringClosures === undefined) continue;
      for (const digit of atom.ringClosures) {
        if (open.has(digit)) open.delete(digit);
        else open.set(digit, atom);
      }
    }
    for (const atom of new Set(open.values())) {
      diagnostics.push(
        lintError(
          `Atom has unmatched ring closure digit(s) ${JSON.stringify([...(atom.ringClosures ?? "")])}`,
          atom,
        ),
      );
    }
  }
  return diagnostics;
};

// -- valence ----------------------------------------------------------------

// Verifies that each atom's total bond order plus |charge| does not
// exceed the element's typical valence. Catches typos like `CH_5`
// (carbon with five bonds). Runs over the perception pass's graph view
// — every atom's bond order counts ALL its bonds (rings and branches
// included). Unknown elements produce an info diagnostic, not an error.
const valenceCheck: LintCheck = (formula) => {
  const diagnostics: Diagnostic[] = [];
  for (const node of walkNodes(formula)) {
    if (!(node instanceof Molecule)) continue;
    const { atoms, edges } = buildGraph(node);
    for (const [index, atom] of atoms.entries()) {
      const load = bondOrderSum(index, edges);
      const max = maxValence(atom.element);
      if (max === undefined) {
        diagnostics.push(lintInfo(`Element ${JSON.stringify(atom.element)} not in valence table; skipping`, atom));
        continue;
      }
      if (load <= max) continue;
      diagnostics.push(lintError(`Atom ${atom.element} has bond order ${load}; max valence is ${max}`, atom));
    }
  }
  return diagnostics;
};

// -- mechanism flow (atom-mapped reaction centres, #351) -----------------

// Bond-order weights for the reaction-centre comparison: aromatic bonds
// count their Hueckel 1.5; stereo/coordination marks and wavy bonds
// count 1.
const FLOW_BOND_ORDERS: Record<string, number> = {
  single: 1.0,
  double: 2.0,
  triple: 3.0,
  quadruple: 4.0,
  wedge: 1.0,
  hash: 1.0,
  dative: 1.0,
  wavy: 1.0,
  aromatic: 1.5,
};

// A bond-order sum as the reference prints it: integral sums drop the
// decimal, fractional sums keep one decimal (`1.5`).
function flowFormatOrder(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

// Map id => bond-order sum of the mapped atom(s) on one side of the
// step reaction. Only mapped atoms that carry at least one bond enter
// the map (the reference's `sums[map] ||= 0.0` against a 0.0 default
// never inserts); a side lookup miss reads as 0.0.
function flowBondOrders(side: readonly ReactionTerm[]): Record<string, number> {
  const sums: Record<string, number> = {};
  for (const term of side) {
    if (!(term instanceof Molecule)) continue;
    const { atoms, edges } = buildGraph(term);
    const mapped = new Map<number, string>();
    atoms.forEach((atom, index) => {
      if (atom.atomMap !== undefined) mapped.set(index, atom.atomMap);
    });
    for (const edge of edges) {
      const order = FLOW_BOND_ORDERS[edge.kind] ?? 1.0;
      const from = mapped.get(edge.from);
      if (from !== undefined) sums[from] = (sums[from] ?? 0.0) + order;
      const to = mapped.get(edge.to);
      if (to !== undefined) sums[to] = (sums[to] ?? 0.0) + order;
    }
  }
  return sums;
}

// The step's reaction parsed back into a Reaction node, or null when
// the step's value is not a parseable reaction.
function flowReactionFor(reactionText: string): Reaction | null {
  let nodes;
  try {
    nodes = parseText(reactionText).nodes;
  } catch (error) {
    if (error instanceof ParseError) return null;
    throw error;
  }
  const first = nodes[0];
  return first instanceof Reaction ? first : null;
}

function checkFlowSource(
  map: string,
  label: string,
  reactants: Record<string, number>,
  products: Record<string, number>,
  mechanism: Mechanism,
  diagnostics: Diagnostic[],
): void {
  if (!Object.hasOwn(reactants, map)) {
    diagnostics.push(
      lintError(`unmapped-flow: step ${label} flow source :${map} is not in the reactants`, mechanism),
    );
    return;
  }
  const before = reactants[map]!;
  const after = products[map] ?? 0.0;
  if (after < before) return;
  diagnostics.push(
    lintError(
      `flow-source-not-broken: step ${label} atom map :${map} keeps its bonds ` +
        `(bond order ${flowFormatOrder(before)} -> ${flowFormatOrder(after)})`,
      mechanism,
    ),
  );
}

function checkFlowTarget(
  map: string,
  label: string,
  reactants: Record<string, number>,
  products: Record<string, number>,
  mechanism: Mechanism,
  diagnostics: Diagnostic[],
): void {
  if (!Object.hasOwn(products, map)) {
    diagnostics.push(
      lintError(`unmapped-flow: step ${label} flow target :${map} is not in the products`, mechanism),
    );
    return;
  }
  const before = reactants[map] ?? 0.0;
  const after = products[map]!;
  if (after > before) return;
  diagnostics.push(
    lintError(
      `flow-target-not-formed: step ${label} atom map :${map} gains no bond ` +
        `(bond order ${flowFormatOrder(before)} -> ${flowFormatOrder(after)})`,
      mechanism,
    ),
  );
}

function checkFlow(
  step: MechanismStep,
  flow: MechanismStep["flows"][number],
  mechanism: Mechanism,
  reactants: Record<string, number>,
  products: Record<string, number>,
  diagnostics: Diagnostic[],
): void {
  const label = JSON.stringify(step.label);
  const unmapped: string[] = [];
  if (flow.sourceMap !== undefined) {
    checkFlowSource(flow.sourceMap, label, reactants, products, mechanism, diagnostics);
  } else {
    unmapped.push(`source ${JSON.stringify(flow.source)}`);
  }
  if (flow.targetMap !== undefined) {
    checkFlowTarget(flow.targetMap, label, reactants, products, mechanism, diagnostics);
  } else {
    unmapped.push(`target ${JSON.stringify(flow.target)}`);
  }
  if (unmapped.length === 0) return;
  diagnostics.push(
    lintWarning(
      `unmapped-flow: step ${label} flow ${flow.source} > ${flow.target} ` +
        `has no atom map on ${unmapped.join(" and ")}`,
      mechanism,
    ),
  );
}

// Reaction-centre validation for atom-mapped mechanism flows (#351).
//
// A flow endpoint that names an atom map (`flow: :2 > :3`) binds the
// electron-flow arrow to mapped atoms in the step's reaction:
//
// - `unmapped-flow` (error): a mapped source atom is absent from the
//   reactants, or a mapped target atom is absent from the products.
// - `flow-source-not-broken` (error): the mapped source atom's
//   bond-order sum did not decrease across the step (it lost no
//   bond/electron pair).
// - `flow-target-not-formed` (error): the mapped target atom's
//   bond-order sum did not increase across the step.
// - `unmapped-flow` (warning): a flow endpoint is plain verbatim
//   text with no atom map, so it cannot be checked.
//
// Plain-text flows keep their historical opaqueness (a warning, never
// an error); mapped flows are validated against the parsed step
// reaction's reactant and product structures. The step reaction is
// only parsed when at least one flow endpoint carries a map.
const mechanismFlowCheck: LintCheck = (formula) => {
  const diagnostics: Diagnostic[] = [];
  for (const node of walkNodes(formula)) {
    if (!(node instanceof Mechanism)) continue;
    for (const step of node.steps) {
      const flows = step.flows ?? [];
      if (flows.length === 0) continue;
      const mapped = flows.some((flow) => flow.sourceMap !== undefined || flow.targetMap !== undefined);
      const reaction = mapped ? flowReactionFor(step.reaction) : null;
      const reactants = reaction === null ? {} : flowBondOrders(reaction.reactants);
      const products = reaction === null ? {} : flowBondOrders(reaction.products);
      for (const flow of flows) {
        checkFlow(step, flow, node, reactants, products, diagnostics);
      }
    }
  }
  return diagnostics;
};

// -- polymer count (asciichem-ruby#353) ---------------------------------

// Validates polymerization degrees on Polymer nodes: the outer `n`
// parameter is required and must be a positive integer or "unknown";
// each block's `count`, when present, must also be a positive integer
// or "unknown". Zero, leading-zero spellings, and non-numeric values
// are errors. The parser accepts any authored value; this check judges
// the chemistry.
const POLYMER_DEGREE_PATTERN = /^[1-9]\d*$/;

function polymerDegreeValid(value: string): boolean {
  return value === "unknown" || POLYMER_DEGREE_PATTERN.test(value);
}

const polymerCountCheck: LintCheck = (formula) => {
  const diagnostics: Diagnostic[] = [];
  for (const node of walkNodes(formula)) {
    if (!(node instanceof Polymer)) continue;
    const label = node.name ?? "unnamed";
    const degree = node.params?.["n"];
    if (degree === undefined) {
      diagnostics.push(
        lintError(
          `polymer ${label} needs a degree of polymerization (n=positive integer or unknown)`,
          node,
        ),
      );
    } else if (!polymerDegreeValid(degree)) {
      diagnostics.push(
        lintError(
          `polymer ${label} has invalid degree of polymerization ${JSON.stringify(degree)} ` +
            "(n=positive integer or unknown)",
          node,
        ),
      );
    }
    for (const block of node.blocks) {
      if (block.count === undefined || polymerDegreeValid(block.count)) continue;
      diagnostics.push(
        lintError(
          `polymer ${label} has invalid block count ${JSON.stringify(block.count)} ` +
            "(positive integer or unknown)",
          node,
        ),
      );
    }
  }
  return diagnostics;
};

// -- biologic sequence (asciichem-ruby#353) -----------------------------

// Validates peptide residue codes and nucleic-acid bases on the
// sequence nodes. The parser rejects unknown codes and mixed alphabets
// on input; this check holds the same line for directly constructed
// models (wire ingestion, tests).
const biologicSequenceCheck: LintCheck = (formula) => {
  const diagnostics: Diagnostic[] = [];
  for (const node of walkNodes(formula)) {
    if (node instanceof Peptide) {
      const label = node.name ?? "unnamed";
      for (const residue of node.residues) {
        if (Peptide.RESIDUE_CODES.includes(residue.code)) continue;
        diagnostics.push(
          lintError(
            `peptide ${label} has unknown residue code ${JSON.stringify(residue.code)} ` +
              `(allowed: ${Peptide.RESIDUE_CODES.join(", ")})`,
            node,
          ),
        );
      }
    } else if (node instanceof NucleicAcid) {
      const label = node.name ?? "unnamed";
      const allowed = NucleicAcid.basesFor(node.kind);
      if (allowed === undefined) {
        diagnostics.push(
          lintError(
            `nucleic-acid ${label} has unknown kind ${JSON.stringify(node.kind)} ` +
              `(allowed: ${NucleicAcid.KINDS.join(", ")})`,
            node,
          ),
        );
        continue;
      }
      for (const base of node.bases) {
        if (allowed.includes(base.code)) continue;
        const prefix = `nucleic-acid ${label}`;
        if (base.code === NucleicAcid.OTHER_BASE[node.kind]) {
          diagnostics.push(
            lintError(
              `${prefix} does not accept base ${base.code} ` +
                `(mixed alphabets: ${node.kind} accepts ${allowed.join(", ")})`,
              node,
            ),
          );
        } else {
          diagnostics.push(
            lintError(
              `${prefix} has invalid base ${JSON.stringify(base.code)} (allowed: ${allowed.join(", ")})`,
              node,
            ),
          );
        }
      }
    }
  }
  return diagnostics;
};

// -- registration (insertion order = the reference's registry order) --

registerCheck("balance", balanceCheck);
registerCheck("biologic_sequence", biologicSequenceCheck);
registerCheck("bracket_balance", bracketBalanceCheck);
registerCheck("charge_balance", chargeBalanceCheck);
registerCheck("crystal_sanity", crystalSanityCheck);
registerCheck("element_validation", elementValidationCheck);
registerCheck("identifier_consistency", identifierConsistencyCheck);
registerCheck("identifier_format", identifierFormatCheck);
registerCheck("identity_cross_check", identityCrossCheck);
registerCheck("isotope_sanity", isotopeSanityCheck);
registerCheck("mechanism_flow", mechanismFlowCheck);
registerCheck("polymer_count", polymerCountCheck);
registerCheck("unclosed_ring", unclosedRingCheck);
registerCheck("valence", valenceCheck);
