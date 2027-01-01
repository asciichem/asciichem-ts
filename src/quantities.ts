// Quantitative tools on the semantic model (asciichem-ruby#352): the
// TypeScript mirror of AsciiChem::Quantities.
//
//   balance("C_3H_8 + O_2 -> CO_2 + H_2O")  // balanced Formula
//   mass("H_2O")                             // MassResult
//   oxidation("H_2SO_4")                     // OxidationResult
//
// Every entry point accepts AsciiChem source text or a parsed Formula.
// Failures raise QuantitiesError (an AsciiChemError).
import { AsciiChemError } from "./errors.js";
import {
  Adduct,
  Atom,
  Bond,
  Electron,
  ElectronConfiguration,
  EmbeddedMath,
  Formula,
  Group,
  Molecule,
  Reaction,
  ReactionCascade,
  ReactionTerm,
  Text,
  type Node,
} from "./model.js";
import { parseText } from "./parser.js";
import {
  atomicMass,
  monoisotopicMass,
  nuclideMass,
} from "./periodic-table.js";

export class QuantitiesError extends AsciiChemError {}

// -- composition -------------------------------------------------------

export interface CompositionResult {
  readonly elements: Record<string, number>;
  readonly isotopes: Record<string, Record<string, number>>;
  readonly charge: number;
}

interface Tally {
  elements: Map<string, number>;
  isotopes: Map<string, Map<string, number>>;
  charge: number;
}

// The composition of one species (a reaction term): the species' own
// stoichiometric coefficient is NOT applied — it is the unknown the
// balancer solves for. Coefficients of nested molecules, adduct
// components and group multiplicities are applied.
export function speciesComposition(node: Node): CompositionResult {
  return tallyComposition(node, true);
}

// The composition of a whole formula: every stoichiometric coefficient
// is applied (`2H_2O` counts two waters; the `5` of
// `CuSO4 . 5H2O` counts five).
export function formulaComposition(node: Node): CompositionResult {
  return tallyComposition(node, false);
}

function tallyComposition(node: Node, top: boolean): CompositionResult {
  const tally: Tally = { elements: new Map(), isotopes: new Map(), charge: 0 };
  walkComposition(node, tally, 1, top);
  const elements: Record<string, number> = Object.fromEntries(tally.elements);
  const isotopeEntries = Array.from(tally.isotopes, ([element, byIsotope]) => {
    const counts: Record<string, number> = Object.fromEntries(byIsotope);
    return [element, counts] as const;
  });
  const isotopes: Record<string, Record<string, number>> = Object.fromEntries(isotopeEntries);
  return { elements, isotopes, charge: tally.charge };
}

function walkComposition(node: Node, tally: Tally, mult: number, top: boolean): void {
  if (node instanceof Formula) {
    for (const child of node.nodes) walkComposition(child, tally, mult, false);
  } else if (node instanceof Molecule) {
    const coefficient = top ? 1 : node.stoichiometricCoefficient();
    for (const child of node.nodes) walkComposition(child, tally, mult * coefficient, false);
  } else if (node instanceof Group) {
    for (const child of node.nodes) walkComposition(child, tally, mult * groupMultiplier(node), false);
  } else if (node instanceof Adduct) {
    for (const component of node.components) walkComposition(component, tally, mult, false);
  } else if (node instanceof Electron) {
    const coefficient = top ? 1 : node.stoichiometricCoefficient();
    tally.charge += node.chargeValue() * mult * coefficient;
  } else if (node instanceof Atom) {
    walkAtom(node, tally, mult);
  } else if (
    node instanceof Bond ||
    node instanceof EmbeddedMath ||
    node instanceof Text ||
    node instanceof ElectronConfiguration
  ) {
    // structural or annotation leaves carry no composition
  } else {
    throw new QuantitiesError(`cannot compose ${node.constructor.name}: unsupported node kind`);
  }
}

function walkAtom(atom: Atom, tally: Tally, mult: number): void {
  const count = subscriptCount(atom);
  if (count === undefined) {
    throw new QuantitiesError(`cannot compose variable-subscript atom ${atom.element}`);
  }
  const total = (count === 0 ? 1 : count) * mult;
  tally.elements.set(atom.element, (tally.elements.get(atom.element) ?? 0) + total);
  let byIsotope = tally.isotopes.get(atom.element);
  if (byIsotope === undefined) {
    byIsotope = new Map();
    tally.isotopes.set(atom.element, byIsotope);
  }
  const key = atom.isotope ?? "";
  byIsotope.set(key, (byIsotope.get(key) ?? 0) + total);
  // A formal charge on an atom is the species charge as authored
  // (`SO_4^2-` carries 2- on the O atom) — not multiplied by the
  // atom's subscript count.
  tally.charge += chargeValue(atom.charge) * mult;
}

function subscriptCount(atom: Atom): number | undefined {
  if (atom.subscript === undefined) return 1;
  const digits = atom.subscript.replace(/^\{/, "").replace(/\}$/, "");
  return /^\d+$/.test(digits) ? Number(digits) : undefined;
}

function groupMultiplier(group: Group): number {
  const mult = group.multiplicity === undefined ? NaN : Number(group.multiplicity);
  return Number.isInteger(mult) && mult > 0 ? mult : 1;
}

// Integer formal charge from a canonical charge string ("2+", "+",
// "-", "3-", and the legacy prefix forms "+2", "-1").
function chargeValue(charge: string | undefined): number {
  if (charge === undefined || charge === "") return 0;
  const digitsThenSign = /^(\d+)([+-])$/.exec(charge);
  let sign: string;
  let value: number;
  if (digitsThenSign) {
    value = Number(digitsThenSign[1]);
    sign = digitsThenSign[2];
  } else {
    const signThenDigits = /^([+-])(\d+)$/.exec(charge);
    if (signThenDigits) {
      sign = signThenDigits[1];
      value = Number(signThenDigits[2]);
    } else if (charge === "+" || charge === "-") {
      sign = charge;
      value = 1;
    } else {
      throw new QuantitiesError(`unrecognised charge ${JSON.stringify(charge)}`);
    }
  }
  return sign === "+" ? value : -value;
}

// -- exact rational arithmetic for the balancer -------------------------

interface Rational {
  readonly num: bigint;
  readonly den: bigint;
}

function bigGcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

function bigLcm(a: bigint, b: bigint): bigint {
  if (a === 0n || b === 0n) return 0n;
  const product = a * b;
  return product < 0n ? -(product / bigGcd(a, b)) : product / bigGcd(a, b);
}

function rational(num: bigint, den: bigint = 1n): Rational {
  if (den === 0n) throw new Error("division by zero");
  if (num === 0n) return ZERO;
  const sign = den < 0n ? -1n : 1n;
  const gcd = bigGcd(num, den);
  return { num: (sign * num) / gcd, den: (sign * den) / gcd };
}

const ZERO: Rational = { num: 0n, den: 1n };
const ONE: Rational = { num: 1n, den: 1n };

function isZero(value: Rational): boolean {
  return value.num === 0n;
}

function neg(value: Rational): Rational {
  return { num: -value.num, den: value.den };
}

function div(a: Rational, b: Rational): Rational {
  return rational(a.num * b.den, a.den * b.num);
}

function sub(a: Rational, b: Rational): Rational {
  return rational(a.num * b.den - b.num * a.den, a.den * b.den);
}

// -- balancer -----------------------------------------------------------

// Solves the smallest positive integer stoichiometric coefficients over
// element and charge conservation by exact rational Gaussian
// elimination. Reactions with no positive solution (or an
// underdetermined one) raise QuantitiesError with the reason.
export function balance(input: string | Formula): Formula {
  const formula = typeof input === "string" ? parseText(input) : input;
  const reaction = formula.nodes.find((node): node is Reaction => node instanceof Reaction);
  if (reaction === undefined) {
    throw new QuantitiesError("cannot balance: the input is not a reaction (expected ->)");
  }
  const species: ReactionTerm[] = [...reaction.reactants, ...reaction.products];
  const reactantCount = reaction.reactants.length;
  const coefficients = solveBalance(species, reactantCount);
  const reactants = reaction.reactants.map((molecule, index) =>
    withCoefficient(molecule, coefficients[index]),
  );
  const products = reaction.products.map((molecule, index) =>
    withCoefficient(molecule, coefficients[reactantCount + index]),
  );
  const balanced = new Reaction(reactants, products, reaction.arrow, reaction.conditions);
  return new Formula(formula.nodes.map((node) => (node === reaction ? balanced : node)));
}

function solveBalance(species: ReactionTerm[], reactantCount: number): number[] {
  const compositions = species.map((node) => speciesComposition(node));
  const rows = constraintRows(compositions, reactantCount);
  const basis = nullspace(rows, species.length);
  if (basis.length === 0) {
    throw new QuantitiesError(
      `cannot balance: no combination of these ${species.length} species conserves every element and charge`,
    );
  }
  if (basis.length > 1) {
    throw new QuantitiesError(
      `cannot balance: underdetermined — ${basis.length} independent balances exist`,
    );
  }
  return positiveIntegers(basis[0], species);
}

// One row per element (sorted) plus the charge row when any species is
// charged. Reactants are positive columns, products negative.
function constraintRows(compositions: CompositionResult[], reactantCount: number): number[][] {
  const elements = [
    ...new Set(compositions.flatMap((composition) => Object.keys(composition.elements))),
  ].sort();
  const signs = compositions.map((_, index) => (index < reactantCount ? 1 : -1));
  const rows = elements.map((element) =>
    compositions.map((composition, index) => (composition.elements[element] ?? 0) * signs[index]),
  );
  if (!compositions.every((composition) => composition.charge === 0)) {
    rows.push(compositions.map((composition, index) => composition.charge * signs[index]));
  }
  return rows;
}

function nullspace(rows: number[][], ncols: number): Rational[][] {
  const matrix = rows.map((row) => row.map((value) => rational(BigInt(value))));
  const pivotCols = rowReduce(matrix, ncols);
  const freeCols: number[] = [];
  for (let column = 0; column < ncols; column += 1) {
    if (!pivotCols.includes(column)) freeCols.push(column);
  }
  return freeCols.map((free) => {
    const vector: Rational[] = Array.from({ length: ncols }, () => ZERO);
    vector[free] = ONE;
    pivotCols.forEach((column, row) => {
      vector[column] = neg(matrix[row][free]);
    });
    return vector;
  });
}

function rowReduce(matrix: Rational[][], ncols: number): number[] {
  const pivotCols: number[] = [];
  let row = 0;
  for (let col = 0; col < ncols; col += 1) {
    let pivot = -1;
    for (let r = row; r < matrix.length; r += 1) {
      if (!isZero(matrix[r][col])) {
        pivot = r;
        break;
      }
    }
    if (pivot < 0) continue;
    [matrix[row], matrix[pivot]] = [matrix[pivot], matrix[row]];
    const divisor = matrix[row][col];
    matrix[row] = matrix[row].map((value) => div(value, divisor));
    for (let r = 0; r < matrix.length; r += 1) {
      if (r === row || isZero(matrix[r][col])) continue;
      const factor = matrix[r][col];
      matrix[r] = matrix[r].map((value, c) => sub(value, rational(factor.num * matrix[row][c].num, factor.den * matrix[row][c].den)));
    }
    pivotCols.push(col);
    row += 1;
    if (row === matrix.length) break;
  }
  return pivotCols;
}

function positiveIntegers(vector: Rational[], species: ReactionTerm[]): number[] {
  let integers = toIntegers(vector);
  if (integers.every((value) => value <= 0n)) {
    integers = integers.map((value) => (value < 0n ? -value : value));
  }
  if (!integers.every((value) => value > 0n)) {
    const zero = integers
      .map((value, index) => (value <= 0n ? index : -1))
      .filter((index) => index >= 0);
    const names = zero.map((index) => species[index].toText()).join(", ");
    throw new QuantitiesError(`cannot balance: no positive integer solution (${names})`);
  }
  let divisor = integers[0];
  for (const value of integers.slice(1)) divisor = bigGcd(divisor, value);
  return integers.map((value) => Number(value / divisor));
}

function toIntegers(vector: Rational[]): bigint[] {
  let denominator = 1n;
  for (const value of vector) denominator = bigLcm(denominator, value.den);
  return vector.map((value) => value.num * (denominator / value.den));
}

// Immutable coefficient replacement: the balanced Formula is a new
// tree, the input model stays untouched.
function withCoefficient(term: ReactionTerm, coefficient: number): ReactionTerm {
  if (term instanceof Electron) {
    return new Electron(coefficient > 1 ? String(coefficient) : undefined, term.charge);
  }
  const molecule = term;
  return new Molecule(
    molecule.nodes,
    coefficient > 1 ? String(coefficient) : undefined,
    molecule.stereo,
    molecule.state,
    molecule.phase,
    molecule.names,
    molecule.identifiers,
    molecule.title,
    molecule.formulas,
    molecule.properties,
    molecule.labels,
    molecule.metadata,
  );
}

// -- mass ---------------------------------------------------------------

const MOLAR_DECIMALS = 4;
const EXACT_DECIMALS = 6;
const FRACTION_DECIMALS = 6;

export interface CompositionRow {
  readonly element: string;
  readonly count: number;
  readonly massFraction: number | null;
}

export interface MassResult {
  readonly formula: string;
  readonly molarMass: number | null;
  readonly exactMass: number | null;
  readonly composition: CompositionRow[];
}

// Molar mass (standard atomic weights) and exact mass (isotope-aware
// monoisotopic) with the element composition in Hill order.
export function mass(input: string | Formula): MassResult {
  const formula = typeof input === "string" ? parseText(input) : input;
  if (formula.nodes.some((node) => node instanceof Reaction || node instanceof ReactionCascade)) {
    throw new QuantitiesError("mass needs a formula, not a reaction");
  }
  const composition = formulaComposition(formula);
  if (Object.keys(composition.elements).length === 0) {
    throw new QuantitiesError("mass needs a chemical formula");
  }
  const molar = molarMass(composition.elements);
  const exact = exactMass(composition.isotopes);
  return {
    formula: formula.toText(),
    molarMass: molar === undefined ? null : round(molar, MOLAR_DECIMALS),
    exactMass: exact === undefined ? null : round(exact, EXACT_DECIMALS),
    composition: compositionRows(composition.elements, molar),
  };
}

function molarMass(elements: Record<string, number>): number | undefined {
  let total = 0;
  for (const [element, count] of Object.entries(elements)) {
    const weight = atomicMass(element);
    if (weight === undefined) return undefined;
    total += weight * count;
  }
  return total;
}

function exactMass(isotopes: Record<string, Record<string, number>>): number | undefined {
  let total = 0;
  for (const [element, byIsotope] of Object.entries(isotopes)) {
    for (const [isotope, count] of Object.entries(byIsotope)) {
      const value = isotopeMass(element, isotope);
      if (value === undefined) return undefined;
      total += value * count;
    }
  }
  return total;
}

// A labelled isotope uses its nuclide mass (an isotope outside the
// table falls back to its nominal mass number); an unlabelled atom
// uses the element's most abundant (monoisotopic) mass.
function isotopeMass(element: string, isotope: string): number | undefined {
  if (isotope === "") return monoisotopicMass(element);
  const exact = nuclideMass(element, isotope);
  return exact ?? Number(isotope);
}

function compositionRows(
  elements: Record<string, number>,
  molar: number | undefined,
): CompositionRow[] {
  return hillOrder(elements).map(([element, count]) => {
    const weight = atomicMass(element);
    const fraction =
      weight !== undefined && molar !== undefined && molar > 0
        ? round((weight * count) / molar, FRACTION_DECIMALS)
        : null;
    return { element, count, massFraction: fraction };
  });
}

// Hill order: with carbon — C, then H, then the rest alphabetically;
// without carbon — everything alphabetically.
function hillOrder(elements: Record<string, number>): [string, number][] {
  const present = Object.entries(elements).filter(([, count]) => count !== 0);
  if (!("C" in elements) || elements.C === 0) {
    return present.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  }
  const carbon: [string, number][] = [["C", elements.C]];
  const hydrogen: [string, number][] = elements.H !== undefined && elements.H !== 0 ? [["H", elements.H]] : [];
  const others = present
    .filter(([element]) => element !== "C" && element !== "H")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return [...carbon, ...hydrogen, ...others];
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

// Human line: `H_2O: 18.015 g/mol (exact 18.0106)`.
export function formatMass(result: MassResult): string {
  let line = `${result.formula}: `;
  line += result.molarMass === null ? "unknown" : result.molarMass.toFixed(3);
  line += " g/mol";
  if (result.exactMass !== null) line += ` (exact ${result.exactMass.toFixed(4)})`;
  return line;
}

// -- oxidation states ---------------------------------------------------

// Elements with a single standard oxidation state in common compounds.
const FIXED: Record<string, number> = {
  F: -1,
  Li: 1, Na: 1, K: 1, Rb: 1, Cs: 1,
  Be: 2, Mg: 2, Ca: 2, Sr: 2, Ba: 2,
  Al: 3, Sc: 3, Zn: 2, Ag: 1,
};

const METALS = [
  "Li", "Na", "K", "Rb", "Cs", "Be", "Mg", "Ca", "Sr", "Ba", "Al", "Sc",
  "Ti", "V", "Cr", "Mn", "Fe", "Co", "Ni", "Cu", "Zn", "Ag", "Sn", "Pb",
  "Bi", "U",
];
const NONMETALS = ["B", "C", "N", "O", "F", "Si", "P", "S", "Cl", "As", "Se", "Br", "I"];
const HALOGENS = ["Cl", "Br", "I"];
// Partners that make oxygen a variable element (peroxides and
// superoxides: H2O2, Na2O2, KO2) — transition-metal oxoanions keep
// the standard O = -2.
const ALKALI_LIKE = ["H", "Li", "Na", "K", "Rb", "Cs", "Be", "Mg", "Ca", "Sr", "Ba"];

// Candidate states for elements solved by charge conservation when
// more than one element type is unassigned (bounded search; no
// guessing — zero or multiple hits raise).
const CANDIDATES: Record<string, number[]> = {
  S: [-2, 0, 2, 4, 6],
  N: [-3, 0, 1, 2, 3, 4, 5],
  P: [-3, 0, 3, 5],
  Cl: [-1, 1, 3, 5, 7],
  Br: [-1, 1, 3, 5, 7],
  I: [-1, 1, 3, 5, 7],
  C: [-4, -3, -2, -1, 0, 1, 2, 3, 4],
  Fe: [2, 3],
  Cu: [1, 2],
  Mn: [2, 3, 4, 6, 7],
  Cr: [2, 3, 6],
  O: [-2, -1, 1, 2],
};

export interface OxidationAtom {
  readonly index: number;
  readonly element: string;
  readonly oxidationState: number;
}

export interface OxidationElement {
  readonly element: string;
  readonly oxidationState: number;
}

export interface OxidationResult {
  readonly formula: string;
  readonly atoms: OxidationAtom[];
  readonly byElement: OxidationElement[];
}

// Assigns oxidation states from standard rules (F, alkali and
// alkaline-earth metals, Zn/Ag/Sc/Al, H, O, halogens) and charge
// conservation; a single unassigned element is solved exactly, several
// are searched over bounded candidate states. A fractional state or an
// ambiguous assignment raises explicitly instead of guessing.
export function oxidation(input: string | Formula): OxidationResult {
  const formula = typeof input === "string" ? parseText(input) : input;
  if (formula.nodes.some((node) => node instanceof Reaction || node instanceof ReactionCascade)) {
    throw new QuantitiesError("oxidation needs a formula, not a reaction");
  }
  const composition = formulaComposition(formula);
  const elements = Object.entries(composition.elements).filter(([, count]) => count !== 0);
  if (elements.length === 0) {
    throw new QuantitiesError("oxidation needs a chemical formula");
  }
  const states = assignStates(elements, composition.charge);
  return buildOxidation(formula, elements, states);
}

function assignStates(elements: [string, number][], charge: number): Map<string, number> {
  const counts = new Map(elements);
  if (elements.length === 1 && charge === 0) {
    return new Map([[elements[0][0], 0]]);
  }
  const states = new Map<string, number>();
  assignFixed(counts, states);
  assignHydrogen(counts, states);
  assignOxygen(counts, states);
  assignHalogens(counts, states);
  solveRemaining(counts, charge, states);
  return states;
}

function assignFixed(counts: Map<string, number>, states: Map<string, number>): void {
  for (const [element, state] of Object.entries(FIXED)) {
    if (counts.has(element)) states.set(element, state);
  }
}

function assignHydrogen(counts: Map<string, number>, states: Map<string, number>): void {
  if (!counts.has("H") || states.has("H")) return;
  const partners = [...counts.keys()].filter((element) => element !== "H");
  if (partners.length === 0) {
    states.set("H", 0);
  } else if (partners.some((partner) => NONMETALS.includes(partner))) {
    states.set("H", 1);
  } else if (partners.every((partner) => METALS.includes(partner))) {
    states.set("H", -1);
  }
  // Otherwise hydrogen stays unassigned for charge conservation to solve.
}

// Oxygen is -2 except where F or peroxide/superoxide chemistry makes it
// a variable element — then charge conservation decides (H2O2 -> -1,
// OF2 -> +2, HOF -> 0).
function assignOxygen(counts: Map<string, number>, states: Map<string, number>): void {
  if (!counts.has("O") || states.has("O")) return;
  if (counts.has("F")) return;
  if (oxygenVariable(counts)) return;
  states.set("O", -2);
}

function oxygenVariable(counts: Map<string, number>): boolean {
  if ((counts.get("O") ?? 0) < 2) return false;
  const others = [...counts.keys()].filter((element) => element !== "O");
  return others.length === 0 || others.every((element) => ALKALI_LIKE.includes(element));
}

function assignHalogens(counts: Map<string, number>, states: Map<string, number>): void {
  if (counts.has("O") || counts.has("F")) return;
  for (const element of HALOGENS) {
    if (counts.has(element) && !states.has(element)) states.set(element, -1);
  }
}

function solveRemaining(
  counts: Map<string, number>,
  charge: number,
  states: Map<string, number>,
): void {
  let known = 0;
  for (const [element, state] of states) known += state * (counts.get(element) ?? 0);
  const remaining = charge - known;
  const unknown = [...counts.keys()].filter((element) => !states.has(element));
  if (unknown.length === 0) {
    if (remaining !== 0) {
      throw new QuantitiesError(
        `cannot assign oxidation states: the assigned states sum to ${known}, not the overall charge ${charge}`,
      );
    }
    return;
  }
  if (unknown.length === 1) {
    solveSingle(unknown[0], counts, remaining, states);
  } else {
    solveMultiple(unknown, counts, remaining, states);
  }
}

function solveSingle(
  element: string,
  counts: Map<string, number>,
  remaining: number,
  states: Map<string, number>,
): void {
  const count = counts.get(element) ?? 1;
  if (remaining % count !== 0) {
    throw new QuantitiesError(
      `cannot assign oxidation states: ${element} would need the fractional state ${rationalText(remaining, count)}`,
    );
  }
  states.set(element, remaining / count);
}

function rationalText(numerator: number, denominator: number): string {
  const g = Number(bigGcd(BigInt(numerator), BigInt(denominator)));
  const num = numerator / g;
  const den = denominator / g;
  return den === 1 ? String(num) : `${num}/${den}`;
}

function solveMultiple(
  unknown: string[],
  counts: Map<string, number>,
  remaining: number,
  states: Map<string, number>,
): void {
  const candidates = unknown.map((element) => {
    const list = CANDIDATES[element];
    if (list === undefined) {
      throw new QuantitiesError(`cannot assign oxidation states: no candidate states for ${element}`);
    }
    return list;
  });
  let combos: number[][] = [[]];
  for (const list of candidates) {
    const next: number[][] = [];
    for (const prefix of combos) {
      for (const state of list) next.push([...prefix, state]);
    }
    combos = next;
  }
  const solutions = combos.filter(
    (combo) =>
      combo.reduce((sum, state, index) => sum + state * (counts.get(unknown[index]) ?? 0), 0) ===
      remaining,
  );
  if (solutions.length === 0) {
    throw new QuantitiesError(
      `cannot assign oxidation states: no consistent assignment for ${unknown.join(", ")}`,
    );
  }
  if (solutions.length > 1) {
    throw new QuantitiesError(
      `cannot assign oxidation states: ambiguous assignment for ${unknown.join(", ")}`,
    );
  }
  unknown.forEach((element, index) => states.set(element, solutions[0][index]));
}

function buildOxidation(
  formula: Formula,
  elements: [string, number][],
  states: Map<string, number>,
): OxidationResult {
  const byElement = hillOrder(Object.fromEntries(elements)).map(([element]) => ({
    element,
    oxidationState: states.get(element) as number,
  }));
  const atoms = collectAtoms(formula).map((atom, index) => ({
    index,
    element: atom.element,
    oxidationState: states.get(atom.element) as number,
  }));
  return { formula: formula.toText(), atoms, byElement };
}

function collectAtoms(formula: Formula): Atom[] {
  const atoms: Atom[] = [];
  walkAtoms(formula, atoms);
  return atoms;
}

function walkAtoms(node: Node, atoms: Atom[]): void {
  if (node instanceof Formula || node instanceof Molecule || node instanceof Group) {
    for (const child of node.nodes) walkAtoms(child, atoms);
  } else if (node instanceof Adduct) {
    for (const child of node.components) walkAtoms(child, atoms);
  } else if (node instanceof Atom) {
    atoms.push(node);
  }
}

// Human line: `H_2SO_4: H +1, S +6, O -2`.
export function formatOxidation(result: OxidationResult): string {
  const parts = result.byElement.map(
    (row) => `${row.element} ${row.oxidationState > 0 ? "+" : ""}${row.oxidationState}`,
  );
  return `${result.formula}: ${parts.join(", ")}`;
}
