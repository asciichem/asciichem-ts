// Semantic model — the TypeScript mirror of AsciiChem::Model. Every
// formatter consumes the same tree; the visitor interface is the
// extension point for new output formats (add visit_* methods).
import type { WireNode } from "./wire/types.js";

export type ArrowKind =
  | "forward"
  | "reverse"
  | "equilibrium"
  | "resonance"
  | "donation"
  | "removal";
export type BondKind =
  | "single"
  | "double"
  | "triple"
  | "quadruple"
  | "wedge"
  | "hash"
  | "dative"
  | "wavy"
  | "aromatic";
export type BracketKind = "paren" | "square" | "brace";
export type StereoKind = "R" | "S" | "E" | "Z" | "alpha" | "beta";

export const BOND_KINDS: Record<BondKind, { ascii: string; entity: string }> = {
  single: { ascii: "-", entity: "-" },
  double: { ascii: "=", entity: "=" },
  triple: { ascii: "#", entity: "≡" },
  quadruple: { ascii: "##", entity: "≣" },
  wedge: { ascii: ">-", entity: "↑" },
  hash: { ascii: "-<", entity: "↓" },
  dative: { ascii: "~>", entity: "→" },
  wavy: { ascii: "~~", entity: "∼" },
  aromatic: { ascii: ":", entity: ":" },
};

export const ARROW_KINDS: Record<ArrowKind, { ascii: string; wire: ArrowKind; entity: string }> = {
  forward: { ascii: "->", wire: "forward", entity: "→" },
  reverse: { ascii: "<-", wire: "reverse", entity: "←" },
  equilibrium: { ascii: "<=>", wire: "equilibrium", entity: "⇌" },
  donation: { ascii: "<=>+", wire: "donation", entity: "⇌⁺" },
  removal: { ascii: "<=>-", wire: "removal", entity: "⇌⁻" },
  resonance: { ascii: "<->", wire: "resonance", entity: "↔" },
};

export type StateKind = "precipitate" | "gas";

export type PhaseKind = "aqueous" | "liquid" | "solid" | "gas";

export const PHASE_TOKENS: Record<string, PhaseKind> = {
  aq: "aqueous",
  l: "liquid",
  s: "solid",
  g: "gas",
};

export const PHASE_SPELLINGS: Record<PhaseKind, string> = {
  aqueous: "(aq)",
  liquid: "(l)",
  solid: "(s)",
  gas: "(g)",
};

export const STATE_GLYPHS: Record<StateKind, string> = {
  precipitate: "v",
  gas: "^",
};

export const STATES: Record<string, StateKind> = {
  v: "precipitate",
  "^": "gas",
};

export const STEREO_TO_LETTER: Record<StereoKind, string> = {
  R: "R",
  S: "S",
  E: "E",
  Z: "Z",
  alpha: "alpha",
  beta: "beta",
};

export const BRACKETS: Record<BracketKind, { open: string; close: string }> = {
  paren: { open: "(", close: ")" },
  square: { open: "[", close: "]" },
  brace: { open: "{", close: "}" },
};

export interface Visitor<T> {
  visitFormula(node: Formula): T;
  visitMolecule(node: Molecule): T;
  visitAdduct(node: Adduct): T;
  visitElectron(node: Electron): T;
  visitHalfCell(node: HalfCell): T;
  visitCell(node: Cell): T;
  visitAtom(node: Atom): T;
  visitGroup(node: Group): T;
  visitBond(node: Bond): T;
  visitReaction(node: Reaction): T;
  visitReactionCascade(node: ReactionCascade): T;
  visitElectronConfiguration(node: ElectronConfiguration): T;
  visitEmbeddedMath(node: EmbeddedMath): T;
  visitText(node: Text): T;
  visitCrystal(node: Crystal): T;
  visitSpectrum(node: Spectrum): T;
  visitCalculation(node: Calculation): T;
  visitZMatrix(node: ZMatrix): T;
  visitMechanism(node: Mechanism): T;
  visitPolymer(node: Polymer): T;
  visitPolymerBlock(node: PolymerBlock): T;
  visitPeptide(node: Peptide): T;
  visitNucleicAcid(node: NucleicAcid): T;
}

// Formatter registry: formatter modules register themselves on import
// (index.ts imports them all). Keeps model -> formatter decoupled and
// the set open for extension without editing this file.
export type NodeRenderer<T> = (node: Node) => T;
const renderers: Record<string, NodeRenderer<unknown>> = {};

export function registerRenderer<T>(name: string, renderer: NodeRenderer<T>): void {
  renderers[name] = renderer as NodeRenderer<unknown>;
}

function renderWith<T>(name: string, node: Node): T {
  const renderer = renderers[name] as NodeRenderer<T> | undefined;
  if (!renderer) {
    throw new Error(
      `no "${name}" renderer registered — import "asciichem" (not a deep module) to load built-in formatters`,
    );
  }
  return renderer(node);
}

export abstract class Node {
  abstract accept<T>(visitor: Visitor<T>): T;
  abstract readonly type: string;

  toText(): string {
    return renderWith<string>("text", this);
  }

  toSvg(): string {
    return renderWith<string>("svg", this);
  }

  toHtml(): string {
    return renderWith<string>("html", this);
  }

  toLatex(): string {
    return renderWith<string>("latex", this);
  }

  toStructuralSvg(): string {
    return renderWith<string>("structural-svg", this);
  }

  toModelJSON(): WireNode {
    return renderWith<WireNode>("wire", this);
  }

  toSmiles(): string {
    return renderWith<string>("smiles", this);
  }

  toMolfile(name?: string): string {
    return renderWith<string>("molfile", this);
  }

  // OMML for embedded math (requires the Plurimath math extra).
  toOmml(): string {
    return renderWith<string>("omml", this);
  }

  // JATS-compatible inline XML (requires the leptris engine warm-up: `await initJats()`).
  toJats(): string {
    return renderWith<string>("jats", this);
  }

  // CML wire (requires the leptris engine warm-up: `await initCml()`).
  toCml(): string {
    return renderWith<string>("cml", this);
  }

  // Minimal deterministic CIF for a crystal (or a formula of crystals).
  toCif(): string {
    return renderWith<string>("cif", this);
  }

  // The linter's diagnostic context (the Ruby Diagnostic#to_s shape):
  // `Atom(C)`, `Crystal(x)`, and the snake-case class name in words
  // for everything else (`Reaction`, `Electron Configuration`).
  // Container/atom overrides live on the classes; adding a new model
  // class means overriding this — no edits in the linter.
  diagnosticLabel(): string {
    return this.type
      .split("-")
      .map((word) => word[0].toUpperCase() + word.slice(1))
      .join(" ");
  }

  // Child nodes for traversal (the Ruby Node#children contract).
  // Default: no children. Container classes override; leaves inherit
  // the empty default. Used by the linter walk — adding a new
  // container class means overriding this, no edits in the linter.
  children(): Node[] {
    return [];
  }
}

export type AdductKind = "adduct";

/// The adduct: the middle-dot connective between molecules at the
/// formula level (grammar v0.9.0 — `CuSO4 . 5H2O` hydrates). N-ary:
/// the components map one-to-one onto the InChI multi-component
/// layers; each component's coefficient carries its multiplicity.
export class Adduct extends Node {
  readonly type = "adduct";
  constructor(readonly components: Molecule[]) {
    super();
  }
  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitAdduct(this);
  }
  children(): Node[] {
    return [...this.components];
  }
}

export type ElectronCharge = "-" | "+";

/// The free electron (grammar v0.12.0): a first-class species in
/// half-reactions (`Fe^3+ + e^- -> Fe^2+`) and electrode notation.
/// The charge is "-" for `e^-` and "+" for `e^+`; a leading
/// coefficient counts electrons (`2e^-`). Electrons carry no atoms —
/// they count in charge conservation only and are not InChI-able.
export class Electron extends Node {
  readonly type = "electron";
  constructor(
    readonly coefficient: string | undefined,
    readonly charge: ElectronCharge,
  ) {
    super();
  }
  stoichiometricCoefficient(): number {
    const own = this.coefficient === undefined ? Number.NaN : Number(this.coefficient);
    return Number.isInteger(own) && own > 0 ? own : 1;
  }
  chargeValue(): number {
    return this.charge === "+" ? 1 : -1;
  }
  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitElectron(this);
  }
}

/// One half of an electrochemical cell (grammar v0.12.0): the
/// species on one side of the salt bridge, in author order, joined
/// by the phase boundary `|` — the electrode beside the electrolyte.
export class HalfCell extends Node {
  readonly type = "half-cell";
  constructor(readonly species: Molecule[]) {
    super();
  }
  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitHalfCell(this);
  }
  children(): Node[] {
    return [...this.species];
  }
}

/// The electrochemical cell (grammar v0.12.0): two half-cells joined
/// by the salt bridge `||` (`Zn(s) | Zn^2+(aq) || Cu^2+(aq) | Cu(s)`).
export class Cell extends Node {
  readonly type = "cell";
  constructor(
    readonly left: HalfCell,
    readonly right: HalfCell,
  ) {
    super();
  }
  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitCell(this);
  }
  children(): Node[] {
    return [this.left, this.right];
  }
}

export type ReactionTerm = Molecule | Electron;

export class Formula extends Node {
  readonly type = "formula";
  constructor(readonly nodes: Node[]) {
    super();
  }
  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitFormula(this);
  }
  children(): Node[] {
    return this.nodes;
  }
}

export class Atom extends Node {
  readonly type = "atom";
  constructor(
    readonly element: string,
    readonly isotope?: string,
    readonly atomicNumber?: string,
    readonly subscript?: string,
    readonly superscript?: string,
    readonly charge?: string,
    readonly oxidationState?: string,
    readonly lonePairs?: number,
    readonly radicalElectrons?: number,
    public ringClosures?: string,
    readonly aromatic?: boolean,
    readonly hydrogens?: number,
    readonly x2?: number,
    readonly y2?: number,
    readonly z2?: number,
    readonly atomParity?: string,
    readonly chirality?: string,
    readonly spinMultiplicity?: string,
    readonly atomTitle?: string,
    readonly xFract?: number,
    readonly yFract?: number,
    readonly zFract?: number,
    /** The reaction atom-map number (SMILES bracket `:n`, grammar
     * `@map(n)`) — an atom-map id, never a structure field. */
    readonly atomMap?: string,
    /** The atom's heavy ligands in the chirality marks' REFERENCE
     * order — the SMILES semantic order (previous atom, ring digits
     * in order, branches in order, continuation), as atom indices.
     * Set by the SMILES parser at marked centres only; every other
     * path leaves it undefined (the identity convention: the
     * chirality speaks the model's own creation order). Parse-side
     * convention carrier, not wire state. */
    public ligandOrder?: number[],
  ) {
    super();
  }
  // Immutably-constructed atoms are awkward to adjust during
  // ingestion (molfile property blocks, aromatic marking); patch
  // returns a copy with the named fields replaced.
  patch(changes: Partial<Omit<Atom, "type" | "accept" | "patch" | "toSmiles" | "toMolfile">>): Atom {
    return new Atom(
      changes.element ?? this.element,
      "isotope" in changes ? changes.isotope : this.isotope,
      "atomicNumber" in changes ? changes.atomicNumber : this.atomicNumber,
      "subscript" in changes ? changes.subscript : this.subscript,
      "superscript" in changes ? changes.superscript : this.superscript,
      "charge" in changes ? changes.charge : this.charge,
      "oxidationState" in changes ? changes.oxidationState : this.oxidationState,
      "lonePairs" in changes ? changes.lonePairs : this.lonePairs,
      "radicalElectrons" in changes ? changes.radicalElectrons : this.radicalElectrons,
      "ringClosures" in changes ? changes.ringClosures : this.ringClosures,
      "aromatic" in changes ? changes.aromatic : this.aromatic,
      "hydrogens" in changes ? changes.hydrogens : this.hydrogens,
      "x2" in changes ? changes.x2 : this.x2,
      "y2" in changes ? changes.y2 : this.y2,
      "z2" in changes ? changes.z2 : this.z2,
      "atomParity" in changes ? changes.atomParity : this.atomParity,
      "chirality" in changes ? changes.chirality : this.chirality,
      "spinMultiplicity" in changes ? changes.spinMultiplicity : this.spinMultiplicity,
      "atomTitle" in changes ? changes.atomTitle : this.atomTitle,
      "xFract" in changes ? changes.xFract : this.xFract,
      "yFract" in changes ? changes.yFract : this.yFract,
      "zFract" in changes ? changes.zFract : this.zFract,
      "atomMap" in changes ? changes.atomMap : this.atomMap,
      "ligandOrder" in changes ? changes.ligandOrder : this.ligandOrder,
    );
  }

  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitAtom(this);
  }

  diagnosticLabel(): string {
    return `Atom(${this.element})`;
  }
}

export class Bond extends Node {
  readonly type = "bond";
  constructor(
    readonly kind: BondKind,
    // SMILES directional single bond (/ up, \ down) flanking a
    // stereogenic double bond — orthogonal to the kind.
    readonly direction?: "up" | "down",
  ) {
    super();
  }
  get ascii(): string {
    return BOND_KINDS[this.kind].ascii;
  }
  get entity(): string {
    return BOND_KINDS[this.kind].entity;
  }
  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitBond(this);
  }
}

export class Group extends Node {
  readonly type = "group";
  constructor(
    readonly nodes: Node[],
    readonly multiplicity?: string,
    readonly bracket: BracketKind = "paren",
  ) {
    super();
  }
  get openChar(): string {
    return BRACKETS[this.bracket].open;
  }
  get closeChar(): string {
    return BRACKETS[this.bracket].close;
  }
  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitGroup(this);
  }
  children(): Node[] {
    return this.nodes;
  }
}

export class Identifier {
  constructor(
    readonly value: string,
    readonly convention: string,
    readonly dictRef?: string,
  ) {}
}

export class Name {
  constructor(
    readonly content: string,
    readonly convention?: string,
    readonly dictRef?: string,
  ) {}
}

export class MoleculeProperty {
  constructor(
    readonly title: string,
    readonly value: string,
    readonly units?: string,
    readonly dictRef?: string,
    readonly convention?: string,
  ) {}
}

export class MoleculeMeta {
  constructor(readonly name: string, readonly content: string) {}
}

export class MoleculeLabel {
  constructor(
    readonly value: string,
    readonly dictRef?: string,
    readonly convention?: string,
  ) {}
}

export class MoleculeFormula {
  constructor(
    readonly concise?: string,
    readonly inline?: string,
    readonly formalCharge?: string,
    readonly count?: string,
    readonly title?: string,
    readonly convention?: string,
    readonly dictRef?: string,
  ) {}
}

export class Molecule extends Node {
  readonly type = "molecule";
  constructor(
    readonly nodes: Node[],
    readonly coefficient?: string,
    readonly stereo?: StereoKind,
    readonly state?: StateKind,
    readonly phase?: PhaseKind,
    readonly names: Name[] = [],
    readonly identifiers: Identifier[] = [],
    public title?: string,
    readonly formulas: MoleculeFormula[] = [],
    readonly properties: MoleculeProperty[] = [],
    readonly labels: MoleculeLabel[] = [],
    readonly metadata: MoleculeMeta[] = [],
  ) {
    super();
  }
  get stereoLetter(): string | undefined {
    return this.stereo ? STEREO_TO_LETTER[this.stereo] : undefined;
  }
  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitMolecule(this);
  }
  children(): Node[] {
    return this.nodes;
  }

  // The integer stoichiometric coefficient: the authored leading
  // number, or 1 when absent or not positive. Single source for every
  // consumer (reaction stoichiometry, the balance check, composition).
  stoichiometricCoefficient(): number {
    const own = this.coefficient === undefined ? NaN : Number(this.coefficient);
    return Number.isInteger(own) && own > 0 ? own : 1;
  }

  // Hash of element symbol => total atom count, recursing through
  // groups and nested molecules with subscripts and multiplicities
  // applied. Pass `withCoefficient: false` for the composition of a
  // single molecule instance — identifiers describe the substance,
  // not the stoichiometric multiplier.
  elementCounts(withCoefficient = true): Record<string, number> {
    const tally: Record<string, number> = {};
    const multiplier = withCoefficient ? this.stoichiometricCoefficient() : 1;
    for (const node of this.nodes) tallyElement(node, tally, multiplier);
    return tally;
  }

  // Hill-system canonical formula: C first, then H, then others
  // alphabetically. Single source of truth for "what is the canonical
  // formula string of this molecule".
  hillFormula(): string {
    const counts = this.elementCounts();
    const present = Object.entries(counts).filter(([, count]) => count !== 0);
    if (present.length === 0) return "";
    const carbon = present.filter(([el]) => el === "C");
    const hydrogen = present.filter(([el]) => el === "H");
    const others = present
      .filter(([el]) => el !== "C" && el !== "H")
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return [...carbon, ...hydrogen, ...others]
      .map(([el, count]) => (count === 1 ? el : `${el}${count}`))
      .join("");
  }
}

function tallyElement(node: Node, tally: Record<string, number>, multiplier: number): void {
  if (node instanceof Atom) {
    const sub = node.subscript === undefined ? NaN : Number(node.subscript);
    const count = (Number.isInteger(sub) && sub > 0 ? sub : 1) * multiplier;
    tally[node.element] = (tally[node.element] ?? 0) + count;
  } else if (node instanceof Group) {
    const mult = node.multiplicity === undefined ? NaN : Number(node.multiplicity);
    const groupMultiplier = (Number.isInteger(mult) && mult > 0 ? mult : 1) * multiplier;
    for (const child of node.nodes) tallyElement(child, tally, groupMultiplier);
  } else if (node instanceof Molecule) {
    const inner = node.nodes;
    const coeff = node.stoichiometricCoefficient();
    for (const child of inner) tallyElement(child, tally, multiplier * coeff);
  }
}

export type ConditionRole = "catalyst" | "solvent" | "reagent";

export interface ConditionEntry {
  readonly role: ConditionRole | null;
  readonly value: string;
  readonly side: "above" | "below";
}

const CONDITION_ROLE_PREFIXES: Record<string, ConditionRole> = {
  cat: "catalyst",
  catalyst: "catalyst",
  solv: "solvent",
  solvent: "solvent",
  reag: "reagent",
  reagent: "reagent",
};

function conditionEntriesFor(side: "above" | "below", text?: string): ConditionEntry[] {
  if (text == null || text.trim() === "") return [];
  const out: ConditionEntry[] = [];
  for (const chunk of text.split(";")) {
    const trimmed = chunk.trim();
    if (trimmed === "") continue;
    const colon = trimmed.indexOf(":");
    const role =
      colon >= 0 ? CONDITION_ROLE_PREFIXES[trimmed.slice(0, colon).trim().toLowerCase()] : undefined;
    out.push({
      role: role ?? null,
      value: role ? trimmed.slice(colon + 1).trim() : trimmed,
      side,
    });
  }
  return out;
}

export class ReactionConditions {
  constructor(
    readonly above?: string,
    readonly below?: string,
  ) {}

  // Typed `role: value` entries derived from the bracket text (which
  // stays verbatim — the round-trip source). `;` separates entries;
  // unknown role prefixes are free text, never an error.
  get entries(): ConditionEntry[] {
    return [
      ...conditionEntriesFor("above", this.above),
      ...conditionEntriesFor("below", this.below),
    ];
  }
}

export class Reaction extends Node {
  readonly type = "reaction";
  constructor(
    readonly reactants: ReactionTerm[],
    readonly products: ReactionTerm[],
    readonly arrow: ArrowKind = "forward",
    readonly conditions?: ReactionConditions,
  ) {
    super();
  }
  get arrowAscii(): string {
    return ARROW_KINDS[this.arrow].ascii;
  }
  get arrowEntity(): string {
    return ARROW_KINDS[this.arrow].entity;
  }
  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitReaction(this);
  }
  children(): Node[] {
    return [...this.reactants, ...this.products];
  }
}

export class ReactionCascade extends Node {
  readonly type = "reaction-cascade";
  constructor(readonly steps: Reaction[]) {
    super();
  }
  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitReactionCascade(this);
  }
  children(): Node[] {
    return this.steps.flatMap((step) => [...step.reactants, ...step.products]);
  }
}

export class TermSymbol {
  constructor(
    readonly multiplicity?: string,
    readonly letter?: string,
    readonly jValue?: string,
  ) {}
  toString(): string {
    const j = this.jValue ? `_${this.jValue}` : "";
    return `${this.multiplicity ?? ""}${this.letter ?? ""}${j}`;
  }
}

export class ElectronConfiguration extends Node {
  readonly type = "electron-configuration";
  constructor(
    readonly orbitals: [string, string][],
    readonly termSymbol?: TermSymbol,
  ) {
    super();
  }
  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitElectronConfiguration(this);
  }
}

export class EmbeddedMath extends Node {
  readonly type = "embedded-math";
  // The Ruby reference pairs `source` with a parsed Plurimath formula;
  // the TS implementation retains the source (rendered verbatim) until
  // an AsciiMath engine is embedded (tracked in TODO.v2 05 phase 2).
  constructor(readonly source: string) {
    super();
  }
  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitEmbeddedMath(this);
  }
}

export class Text extends Node {
  readonly type = "text";
  constructor(readonly content: string) {
    super();
  }
  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitText(this);
  }
}

export class Crystal extends Node {
  readonly type = "crystal";
  // Cell parameters carry the AUTHORED STRINGS (the RS authoritative
  // model keeps the raw captures so text round-trip is exact); the
  // wire form casts them to numbers (the shared v1 crystal schema's
  // `type: number`).
  constructor(
    readonly name?: string,
    readonly a?: string,
    readonly b?: string,
    readonly c?: string,
    readonly alpha?: string,
    readonly beta?: string,
    readonly gamma?: string,
    readonly spacegroup?: string,
    readonly atoms: Atom[] = [],
  ) {
    super();
  }
  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitCrystal(this);
  }
  children(): Node[] {
    return this.atoms;
  }
  diagnosticLabel(): string {
    return `Crystal(${this.name ?? "unnamed"})`;
  }
}

export class SpectrumPeak {
  constructor(
    readonly position?: string,
    readonly intensity?: string,
    readonly multiplicity?: string,
    readonly assignment?: string,
  ) {}
}

export class Spectrum extends Node {
  readonly type = "spectrum";
  constructor(
    readonly technique?: string,
    readonly params: Record<string, string> = {},
    readonly peaks: SpectrumPeak[] = [],
  ) {
    super();
  }
  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitSpectrum(this);
  }
}

export class CalculationProperty {
  constructor(
    readonly title: string,
    readonly value: string,
    readonly units?: string,
  ) {}
}

export class Calculation extends Node {
  readonly type = "calculation";
  constructor(
    readonly method?: string,
    readonly basis?: string,
    readonly properties: CalculationProperty[] = [],
  ) {
    super();
  }
  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitCalculation(this);
  }
}

export class ZRow {
  constructor(
    readonly atom: string,
    readonly ref1?: string,
    readonly distance?: string,
    readonly ref2?: string,
    readonly angle?: string,
    readonly ref3?: string,
    readonly dihedral?: string,
  ) {}
}

export class ZMatrix extends Node {
  readonly type = "zmatrix";
  constructor(readonly rows: ZRow[] = []) {
    super();
  }
  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitZMatrix(this);
  }
}

export class MechanismFlow {
  // `source` / `target` always carry the canonical endpoint text
  // (`:N` or the verbatim string); `sourceMap` / `targetMap` carry the
  // atom-map digits when the endpoint is a map reference `:N` (the
  // atom map annotation's number, #351), binding the electron flow to
  // the mapped atom for reaction-centre validation.
  constructor(
    readonly source: string,
    readonly target: string,
    readonly sourceMap?: string,
    readonly targetMap?: string,
  ) {}
}

export class MechanismStep {
  constructor(
    readonly label: string,
    readonly reaction: string,
    readonly flows: MechanismFlow[] = [],
  ) {}
}

export class Mechanism extends Node {
  readonly type = "mechanism";
  constructor(
    readonly steps: MechanismStep[] = [],
    readonly spectators: string[] = [],
  ) {
    super();
  }
  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitMechanism(this);
  }
}

// -- polymers and biologics (grammar v0.14.0) ----------------------------

/// The canonical polymer parameter order for the Text formatter and
/// renderers (the Ruby Polymer::PARAM_ORDER).
export const POLYMER_PARAM_ORDER = [
  "n",
  "head",
  "tail",
  "dispersity",
  "tacticity",
  "type",
  "ratio",
] as const;

/// One repeat-unit block of a Polymer: an optional name, an optional
/// block degree of polymerization (`count`), and the repeat-unit
/// fragment nodes (`block[PS](n=100){CH_2-CH(C_6H_5)}`).
export class PolymerBlock extends Node {
  readonly type = "polymer-block";
  constructor(
    readonly name?: string,
    readonly count?: string,
    readonly nodes: Node[] = [],
  ) {
    super();
  }
  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitPolymerBlock(this);
  }
  // Repeat-unit boundaries are not traversed: element/valence linters
  // (and any other walker) skip inside repeat units.
  children(): Node[] {
    return [];
  }
  diagnosticLabel(): string {
    return `PolymerBlock(${this.name ?? "unnamed"})`;
  }
}

/// A polymer: one or more repeat-unit blocks with a degree of
/// polymerization and optional metadata (asciichem-ruby#353).
///
/// Syntax:
///   polymer[PE](n=1000,head=H,tail=H){CH_2-CH_2}
///   polymer[PS-b-PMMA](n=2){
///     block[PS](n=100){CH_2-CH(C_6H_5)} . block[PMMA](n=200){CH_2-C(CH_3)(CO_2CH_3)}
///   }
///
/// `params` keeps only the authored key/value pairs (string keys,
/// authored order); the canonical Text output orders them through
/// POLYMER_PARAM_ORDER.
export class Polymer extends Node {
  readonly type = "polymer";
  static readonly PARAM_ORDER = POLYMER_PARAM_ORDER;
  constructor(
    readonly name?: string,
    readonly params: Record<string, string> = {},
    readonly blocks: PolymerBlock[] = [],
  ) {
    super();
  }
  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitPolymer(this);
  }
  children(): Node[] {
    return [];
  }
  diagnosticLabel(): string {
    return `Polymer(${this.name ?? "unnamed"})`;
  }
}

/// One amino-acid residue of a Peptide: a three-letter IUPAC code plus
/// an optional modification prefix/suffix (`D`, `Ac`, `NH2`).
export class PeptideResidue {
  constructor(
    readonly code: string,
    public modification?: string,
  ) {}
}

export type PeptideDirection = "N->C" | "C->N";

/// A peptide sequence in N to C direction (asciichem-ruby#353).
///
/// Syntax:
///   peptide[glucagon](direction=N->C){His-Ser-Gln}
///   peptide[d-Ala-d-Ala](direction=N->C,N=H,C=OH){D-Ala-D-Ala}
///
/// `residues` stays in authored order; `direction` says which way the
/// written sequence reads (`C->N` reverses the chemical N→C order the
/// renderers typeset).
export class Peptide extends Node {
  readonly type = "peptide";
  static readonly DIRECTIONS: readonly PeptideDirection[] = ["N->C", "C->N"];
  static readonly DEFAULT_DIRECTION: PeptideDirection = "N->C";
  /// Three-letter IUPAC residue symbols: the 20 standard amino acids
  /// plus selenocysteine (Sec) and pyrrolysine (Pyl).
  static readonly RESIDUE_CODES: readonly string[] = [
    "Ala", "Arg", "Asn", "Asp", "Cys", "Gln", "Glu", "Gly", "His", "Ile",
    "Leu", "Lys", "Met", "Phe", "Pro", "Ser", "Thr", "Trp", "Tyr", "Val",
    "Sec", "Pyl",
  ];
  /// One-letter residue shorthand accepted by the parser (mapped to the
  /// three-letter canonical code): the 20 standard amino acids plus
  /// selenocysteine (U) and pyrrolysine (O).
  static readonly ONE_LETTER_CODES: Readonly<Record<string, string>> = {
    A: "Ala", R: "Arg", N: "Asn", D: "Asp", C: "Cys",
    Q: "Gln", E: "Glu", G: "Gly", H: "His", I: "Ile",
    L: "Leu", K: "Lys", M: "Met", F: "Phe", P: "Pro",
    S: "Ser", T: "Thr", W: "Trp", Y: "Tyr", V: "Val",
    U: "Sec", O: "Pyl",
  };
  /// Modifiers written after the residue (`Ala-NH2`); every other
  /// modifier is a prefix (`D-Ala`, `Ac-Ala`, `Boc-Ala`, `Fmoc-Ala`).
  static readonly SUFFIX_MODIFIERS: readonly string[] = ["NH2", "OH"];
  static readonly PREFIX_MODIFIERS: readonly string[] = ["D", "L", "Ac", "Boc", "Fmoc"];

  constructor(
    readonly name?: string,
    readonly direction: PeptideDirection = Peptide.DEFAULT_DIRECTION,
    readonly nCap?: string,
    readonly cCap?: string,
    readonly residues: PeptideResidue[] = [],
  ) {
    super();
  }
  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitPeptide(this);
  }
  children(): Node[] {
    return [];
  }
  diagnosticLabel(): string {
    return `Peptide(${this.name ?? "unnamed"})`;
  }

  /// Residues in chemical N→C order: the authored list reads in the
  /// declared direction, so `C->N` reverses it.
  nToCResidues(): PeptideResidue[] {
    return this.direction === "C->N" ? [...this.residues].reverse() : this.residues;
  }

  /// Sequence typography tokens in N→C order: the N-terminal cap, the
  /// residue labels, and the C-terminal cap.
  sequenceTokens(): string[] {
    const tokens: string[] = [];
    if (this.nCap !== undefined) tokens.push(this.nCap);
    for (const residue of this.nToCResidues()) tokens.push(Peptide.residueLabel(residue));
    if (this.cCap !== undefined) tokens.push(this.cCap);
    return tokens;
  }

  /// Canonical label of one residue: prefix modifiers render as
  /// `mod-code` (`D-Ala`) and suffix modifiers as `code-mod`
  /// (`Ala-NH2`).
  static residueLabel(residue: PeptideResidue): string {
    const mod = residue.modification;
    if (mod === undefined || mod === "") return residue.code;
    return Peptide.SUFFIX_MODIFIERS.includes(mod) ? `${residue.code}-${mod}` : `${mod}-${residue.code}`;
  }
}

/// One base of a NucleicAcid sequence: a one-letter code (A, C, G, T
/// or U) plus an optional modified-nucleoside modifier (`m6A`, `5mC`).
export class NucleicBase {
  constructor(
    readonly code: string,
    public modification?: string,
  ) {}
}

export type NucleicKind = "DNA" | "RNA";
export type NucleicDirection = "5->3" | "3->5";

/// A nucleic-acid sequence (asciichem-ruby#353): DNA (A C G T) or RNA
/// (A C G U), in 5->3 or 3->5 direction, with optional terminal caps
/// and per-base modifications.
///
/// Syntax:
///   nucleic[DNA](direction=5->3){A-G-C-T}
///   nucleic[RNA](direction=5->3,N=OH,C=OH){A-U-G-C}
///   nucleic[siRNA](direction=5->3){A-U-G-C(m6A)-A}
///
/// `bases` stays in authored order; `direction` says which way the
/// written sequence reads (`3->5` reverses the chemical 5'→3' order
/// the renderers typeset).
export class NucleicAcid extends Node {
  readonly type = "nucleic-acid";
  static readonly KINDS: readonly NucleicKind[] = ["DNA", "RNA"];
  static readonly DIRECTIONS: readonly NucleicDirection[] = ["5->3", "3->5"];
  static readonly DEFAULT_DIRECTION: NucleicDirection = "5->3";
  static readonly BASES: Record<NucleicKind, readonly string[]> = {
    DNA: ["A", "C", "G", "T"],
    RNA: ["A", "C", "G", "U"],
  };
  /// The base that belongs to the other alphabet — the mixed-alphabet
  /// rejection names it (`T` in RNA, `U` in DNA).
  static readonly OTHER_BASE: Record<NucleicKind, string> = { DNA: "U", RNA: "T" };

  constructor(
    readonly name?: string,
    readonly kind: NucleicKind = "DNA",
    readonly direction: NucleicDirection = NucleicAcid.DEFAULT_DIRECTION,
    readonly nCap?: string,
    readonly cCap?: string,
    readonly bases: NucleicBase[] = [],
  ) {
    super();
  }
  accept<T>(visitor: Visitor<T>): T {
    return visitor.visitNucleicAcid(this);
  }
  children(): Node[] {
    return [];
  }
  diagnosticLabel(): string {
    return `NucleicAcid(${this.name ?? "unnamed"})`;
  }

  /// Bases in chemical 5'→3' order: the authored list reads in the
  /// declared direction, so `3->5` reverses it.
  fiveToThreeBases(): NucleicBase[] {
    return this.direction === "3->5" ? [...this.bases].reverse() : this.bases;
  }

  /// Sequence typography tokens in 5'→3' order: the 5'-terminal cap,
  /// the base labels, and the 3'-terminal cap.
  sequenceTokens(): string[] {
    const tokens: string[] = [];
    if (this.nCap !== undefined) tokens.push(this.nCap);
    for (const base of this.fiveToThreeBases()) tokens.push(NucleicAcid.baseLabel(base));
    if (this.cCap !== undefined) tokens.push(this.cCap);
    return tokens;
  }

  /// Canonical label of one base: `A` or `C(m6A)`.
  static baseLabel(base: NucleicBase): string {
    const mod = base.modification;
    return mod === undefined || mod === "" ? base.code : `${base.code}(${mod})`;
  }

  static basesFor(kind: string): readonly string[] | undefined {
    return (NucleicAcid.BASES as Record<string, readonly string[] | undefined>)[kind];
  }

  static baseAllowed(kind: string, code: string): boolean {
    const allowed = NucleicAcid.basesFor(kind);
    return allowed !== undefined && allowed.includes(code);
  }

  /// Infers the alphabet kind from the node name, then the bases: a
  /// name containing `RNA` is RNA, one containing `DNA` is DNA;
  /// otherwise `T` alone means DNA, `U` alone means RNA, and an
  /// ambiguous sequence defaults to DNA.
  static inferKind(name: string | undefined, codes: readonly string[]): NucleicKind {
    const upcaseName = (name ?? "").toUpperCase();
    if (upcaseName.includes("RNA")) return "RNA";
    if (upcaseName.includes("DNA")) return "DNA";

    const hasT = codes.includes("T");
    const hasU = codes.includes("U");
    if (hasT && !hasU) return "DNA";
    if (hasU && !hasT) return "RNA";
    return "DNA";
  }
}
