// SMILES parser + deterministic writer (the TypeScript mirror of
// AsciiChem::Smiles). Supported: chirality @/@@, E/Z bond directions
// / \, reaction atom maps (`[C:1]` -> Atom.atomMap), rings, branches.
// Query features (SMARTS wildcards `*`, `[#6]`, `[NX3]`, `!`, `&`,
// `|`, `~`, recursive `$(...)`) reject with an explicit ParseError —
// never silently mis-handled as SMILES. `parseSmarts` accepts the
// SMILES-compatible subset and rejects the rest.
import { Atom, Bond, BondKind, Formula, Molecule, Node } from "./model.js";
import { ParseError } from "./errors.js";
import { checkLimits } from "./limits.js";
import { buildGraph, linearize, Edge } from "./structure.js";
import { aromaticRings, hydrogenValenceSum, implicitHydrogens } from "./perception.js";
import { known } from "./periodic-table.js";

const ORGANIC = ["Cl", "Br", "B", "C", "N", "O", "P", "S", "F", "I"];
const AROMATIC = ["se", "as", "b", "c", "n", "o", "p", "s"];

export function parseSmiles(smiles: string): Formula {
  checkLimits(smiles, { nesting: false });
  const p = new SmilesParser(smiles);
  return p.parse();
}

// Parses the SMILES-compatible SMARTS subset. Every SMILES form parses
// identically; a SMARTS query feature raises ParseError naming the
// feature (the v1 decision: reject explicitly, never treat a query
// atom as a SMILES atom).
export function parseSmarts(source: string): Formula {
  checkLimits(source, { nesting: false });
  const p = new SmilesParser(source);
  return p.parse();
}

class SmilesParser {
  private pos = 0;
  private atoms: Atom[] = [];
  private adjacency: Map<number, { kind: BondKind; ring: boolean; shape: "chain" | "branch" | "ring" }>[] = [];
  private openRings = new Map<string, number>();
  private parent: number | undefined;
  private pendingKind: BondKind | undefined;
  private pendingShape: "chain" | "branch" | undefined;
  private pendingDirection: "up" | "down" | undefined;
  private edgeDirections = new Map<string, "up" | "down">();
  /** Each atom's heavy ligands in SMILES semantic order (previous
   * atom, ring digits in order, branches in order, continuation).
   * Ring openings record the slot they opened at; the closure
   * inserts the partner there. */
  private ligandOrders = new Map<number, number[]>();
  private pendingRingSlots = new Map<string, [number, number]>();

  constructor(private readonly source: string) {}

  parse(): Formula {
    const molecules = [this.component()];
    while (this.eat(".")) molecules.push(this.component());
    if (this.pos !== this.source.length) {
      throw new ParseError(
        `unexpected character ${this.peek()?.toString() ?? ""} at position ${this.pos} in ${JSON.stringify(this.source)}`,
      );
    }
    return new Formula(molecules);
  }

  private component(): Molecule {
    this.atoms = [];
    this.adjacency = [];
    this.openRings = new Map();
    this.parent = undefined;
    this.pendingKind = undefined;
    this.pendingDirection = undefined;
    this.pendingShape = undefined;
    this.ligandOrders = new Map();
    this.pendingRingSlots = new Map();

    this.chain();

    if (this.openRings.size > 0) {
      const digits = [...this.openRings.keys()].sort().join(", ");
      throw new ParseError(`unclosed ring bond digit(s): ${digits} in ${JSON.stringify(this.source)}`);
    }

    // The chirality marks are defined over the SMILES semantic ligand
    // order; the model's bond list cannot carry a per-centre order,
    // so marked centres carry it explicitly (Atom.ligandOrder) and
    // the stereo writers fold the reordering parity against the bond
    // order from it.
    this.ligandOrders.forEach((order, index) => {
      if (this.atoms[index]?.chirality !== undefined) {
        this.atoms[index].ligandOrder = order;
      }
    });

    const edges: Edge[] = [];
    this.adjacency.forEach((neighbors, index) => {
      neighbors.forEach((entry, to) => {
        if (to > index) {
          const direction = this.edgeDirections.get([index, to].sort((a, b) => a - b).join("-"));
          edges.push({ from: index, to, kind: entry.kind, direction, shape: entry.shape });
        }
      });
    });
    return new Molecule(linearize(this.atoms, edges));
  }

  private chain(): void {
    this.atomToken();
    while (!this.eoc()) {
      if (this.peek() === "(") {
        this.branch(undefined, undefined);
      } else if (this.bondStart()) {
        const { kind, direction } = this.bondToken();
        if (this.peek() === "(") {
          this.branch(kind, direction);
        } else if (this.digitStart()) {
          this.ringbond(kind, direction);
        } else {
          this.pendingKind = kind;
          this.pendingDirection = direction;
          this.atomToken();
        }
      } else if (this.digitStart()) {
        this.ringbond(undefined, undefined);
      } else {
        this.pendingKind = undefined;
        this.pendingDirection = undefined;
        this.atomToken();
      }
    }
  }

  private branch(
    kind: BondKind | undefined,
    direction: "up" | "down" | undefined,
  ): void {
    this.expect("(");
    if (kind === undefined && this.bondStart()) {
      const t = this.bondToken();
      kind = t.kind;
      direction = t.direction;
    }
    const savedParent = this.parent;
    const savedPending = this.pendingKind;
    const savedDirection = this.pendingDirection;
    this.pendingKind = kind;
    this.pendingDirection = direction;
    // The branch's FIRST edge is branch-shaped; the tree's inner
    // chain stays chain-shaped (the linearizer groups only the
    // branch edge's subtree).
    this.pendingShape = "branch";
    this.chain();
    this.expect(")");
    this.parent = savedParent;
    this.pendingKind = savedPending;
    this.pendingShape = undefined;
    this.pendingDirection = savedDirection;
  }

  private ringbond(
    kind: BondKind | undefined,
    direction: "up" | "down" | undefined,
  ): void {
    if (direction) {
      throw new ParseError(
        "directional ring closures are not representable in the model's ring-closure form",
      );
    }
    const digit = this.ringDigit();
    const opener = this.openRings.get(digit);
    if (opener !== undefined) {
      this.openRings.delete(digit);
      if (kind && kind !== this.defaultKind(opener, this.parent!)) {
        throw new ParseError(
          `bonded ring closures (${kind}) are not representable in the model's ring-closure form`,
        );
      }
      this.addEdge(opener, this.parent!, kind, "ring");
      // The closing digit sits in its own token (append); the
      // opening digit sat in the opener's — insert the partner at
      // the recorded slot.
      const parent = this.parent!;
      this.ligandOrders.set(parent, [...(this.ligandOrders.get(parent) ?? []), opener]);
      const opened = this.pendingRingSlots.get(digit);
      this.pendingRingSlots.delete(digit);
      if (opened !== undefined) {
        const [openAtom, slot] = opened;
        const order = this.ligandOrders.get(openAtom) ?? [];
        order.splice(Math.min(slot, order.length), 0, parent);
        this.ligandOrders.set(openAtom, order);
      }
    } else {
      this.openRings.set(digit, this.parent!);
      const slot = (this.ligandOrders.get(this.parent!) ?? []).length;
      this.pendingRingSlots.set(digit, [this.parent!, slot]);
    }
  }

  private atomToken(): void {
    const atom = this.readAtom();
    const index = this.atoms.length;
    this.atoms.push(atom);
    this.adjacency.push(new Map());
    if (this.parent !== undefined) {
      this.addEdge(this.parent, index, this.pendingKind, this.pendingShape ?? "chain");
      if (this.pendingDirection !== undefined) {
        this.edgeDirections.set(
          [this.parent, index].sort((a, b) => a - b).join("-"),
          this.pendingDirection,
        );
      }
      this.ligandOrders.set(index, [...(this.ligandOrders.get(index) ?? []), this.parent]);
      this.ligandOrders.set(this.parent, [
        ...(this.ligandOrders.get(this.parent) ?? []),
        index,
      ]);
    }
    this.parent = index;
    this.pendingKind = undefined;
    this.pendingDirection = undefined;
    this.pendingShape = undefined;
  }

  private addEdge(
    from: number,
    to: number,
    explicit: BondKind | undefined,
    shape: "chain" | "branch" | "ring" = "chain",
  ): void {
    const kind = explicit ?? this.defaultKind(from, to);
    this.adjacency[from].set(to, { kind, ring: false, shape });
    this.adjacency[to].set(from, { kind, ring: false, shape });
  }

  private defaultKind(from: number, to: number): BondKind {
    return this.atoms[from].aromatic && this.atoms[to].aromatic ? "aromatic" : "single";
  }

  // -- tokens ----------------------------------------------------------

  private readAtom(): Atom {
    if (this.peek() === "[") return this.bracketAtom();
    if (this.peek() === "*") {
      throw new ParseError(
        `SMARTS query feature '*' (wildcard atom) is not supported at position ${this.pos} in ${JSON.stringify(this.source)}`,
      );
    }

    const two = this.source.slice(this.pos, this.pos + 2);
    const organic = ORGANIC.find((s) => two.startsWith(s));
    if (organic) {
      this.pos += organic.length;
      return new Atom(organic);
    }
    const aromaticTwo = AROMATIC.find((s) => s.length === 2 && two.startsWith(s));
    const aromaticOne = AROMATIC.find((s) => this.peek() === s);
    const symbol = aromaticTwo ?? aromaticOne;
    if (symbol) {
      this.pos += symbol.length;
      return new Atom(capitalize(symbol), undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, true);
    }
    throw new ParseError(
      `unexpected character ${JSON.stringify(this.peek())} at position ${this.pos} in ${JSON.stringify(this.source)}`,
    );
  }

  private bracketAtom(): Atom {
    this.expect("[");
    const isotope = this.digits();
    const symbol = this.bracketSymbol();
    const chirality = this.readChirality();
    const hydrogens = this.hcount();
    const charge = this.bracketCharge();
    const atomMap = this.readAtomMap();
    if (this.peek() !== "]") {
      throw new ParseError(
        `SMARTS query feature ${JSON.stringify(this.peek())} in bracket atom is not supported at position ${this.pos} in ${JSON.stringify(this.source)}`,
      );
    }
    this.expect("]");
    return new Atom(
      capitalize(symbol),
      isotope,
      undefined,
      undefined,
      undefined,
      charge,
      undefined,
      undefined,
      undefined,
      undefined,
      /^[a-z]/.test(symbol) || undefined,
      hydrogens,
      undefined,
      undefined,
      undefined,
      undefined,
      chirality,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      atomMap,
    );
  }

  private bracketSymbol(): string {
    const two = this.source.slice(this.pos, this.pos + 2);
    if (AROMATIC.includes(two)) {
      this.pos += 2;
      return two;
    }
    const current = this.source[this.pos];
    if (current !== undefined && /[bcnops]/.test(current)) {
      this.pos += 1;
      return current;
    }
    if (current !== undefined && /[A-Z]/.test(current)) {
      let sym = current;
      if (/[a-z]/.test(this.source[this.pos + 1] ?? "")) sym += this.source[this.pos + 1];
      if (!known(sym)) {
        throw new ParseError(
          `SMARTS query feature or unknown element ${JSON.stringify(sym)} in bracket atom is not supported at position ${this.pos} in ${JSON.stringify(this.source)}`,
        );
      }
      this.pos += sym.length;
      return sym;
    }
    if (current !== undefined && /[#*!&|~;,$]/.test(current)) {
      throw new ParseError(
        `SMARTS query feature ${JSON.stringify(current)} in bracket atom is not supported at position ${this.pos} in ${JSON.stringify(this.source)}`,
      );
    }
    if (current !== undefined && /[a-z]/.test(current)) {
      throw new ParseError(
        `SMARTS query feature ${JSON.stringify(current)} in bracket atom is not supported at position ${this.pos} in ${JSON.stringify(this.source)}`,
      );
    }
    throw new ParseError(
      `expected an element symbol at position ${this.pos} in ${JSON.stringify(this.source)}`,
    );
  }

  // `@` (TH1) / `@@` (TH2): SMILES ordered-neighbour tetrahedral
  // parity, stored verbatim on the atom.
  private readChirality(): string | undefined {
    if (this.peek() !== "@") return undefined;
    if (this.source.slice(this.pos, this.pos + 2) === "@@") {
      this.pos += 2;
      return "TH2";
    }
    this.pos += 1;
    return "TH1";
  }

  private hcount(): number | undefined {
    if (this.peek() !== "H") return undefined;
    this.pos += 1;
    const count = this.digits();
    return count ? Number(count) : 1;
  }

  // "+" | "++" | "+n" | "-" | "--" | "-n" → number-then-sign.
  private bracketCharge(): string | undefined {
    const sign = this.peek();
    if (sign !== "+" && sign !== "-") return undefined;
    this.pos += 1;
    const second = this.source[this.pos] ?? "";
    let count: number | undefined;
    if (second === sign) {
      this.pos += 1;
      count = 2;
    } else if (/[0-9]/.test(second)) {
      count = Number(this.digits());
    }
    return count && count > 0 ? `${count}${sign}` : sign;
  }

  // `:n` — the reaction atom-map number (the SMILES atom class),
  // carried on the model's Atom.atomMap and spelled `@map(n)` in the
  // canonical AsciiChem text.
  private readAtomMap(): string | undefined {
    if (this.peek() !== ":") return undefined;
    this.pos += 1;
    const map = this.digits();
    if (map === undefined) {
      throw new ParseError(
        `expected an atom-map number after ':' at position ${this.pos} in ${JSON.stringify(this.source)}`,
      );
    }
    return map;
  }

  private bondToken(): { kind: BondKind; direction?: "up" | "down" } {
    const ch = this.peek();
    const kinds: Record<string, BondKind> = {
      "-": "single",
      "=": "double",
      "#": "triple",
      $: "quadruple",
      ":": "aromatic",
    };
    if (ch === "/" || ch === "\\") {
      this.pos += 1;
      // Directional single bonds (SMILES E/Z stereo).
      return { kind: "single", direction: ch === "/" ? "up" : "down" } as const;
    }
    const kind = ch === undefined ? undefined : kinds[ch];
    if (!kind) {
      if (ch === "~") {
        throw new ParseError(
          `SMARTS query feature '~' (any bond) is not supported at position ${this.pos} in ${JSON.stringify(this.source)}`,
        );
      }
      throw new ParseError(
        `expected a bond or atom at position ${this.pos} in ${JSON.stringify(this.source)}`,
      );
    }
    this.pos += 1;
    return { kind } as const;
  }

  private ringDigit(): string {
    if (this.peek() === "%") {
      this.pos += 1;
      const digit = this.source.slice(this.pos, this.pos + 2);
      if (!/^\d\d$/.test(digit)) throw new ParseError("malformed %nn ring closure");
      this.pos += 2;
      return digit;
    }
    const d = this.peek();
    if (d === undefined || !/[0-9]/.test(d)) {
      throw new ParseError(`expected ring digit at position ${this.pos}`);
    }
    this.pos += 1;
    return d;
  }

  // -- character helpers -------------------------------------------------

  private peek(): string | undefined {
    return this.source[this.pos];
  }

  private digits(): string | undefined {
    const start = this.pos;
    while (/[0-9]/.test(this.source[this.pos] ?? "")) this.pos += 1;
    return this.pos === start ? undefined : this.source.slice(start, this.pos);
  }

  private bondStart(): boolean {
    return ["-", "=", "#", "$", ":", "/", "\\", "~"].includes(this.peek() ?? "");
  }

  private digitStart(): boolean {
    return /[0-9%]/.test(this.peek() ?? "");
  }

  private eoc(): boolean {
    const ch = this.peek();
    return ch === undefined || ch === "." || ch === ")";
  }

  private eat(char: string): boolean {
    if (this.peek() !== char) return false;
    this.pos += 1;
    return true;
  }

  private expect(char: string): void {
    if (this.peek() !== char) {
      throw new ParseError(
        `expected ${JSON.stringify(char)} at position ${this.pos} in ${JSON.stringify(this.source)}`,
      );
    }
    this.pos += 1;
  }
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// -- writer -------------------------------------------------------------

const LOWERCASE_AROMATIC = ["C", "N", "O", "S", "P", "B", "Se", "As"];
const WRITER_ORGANIC = ["B", "C", "N", "O", "P", "S", "F", "Cl", "Br", "I"];
const BOND_TOKENS: Partial<Record<BondKind, string>> = {
  single: "-",
  double: "=",
  triple: "#",
  quadruple: "$",
  aromatic: ":",
};
const CONTINUATION_BONDS: BondKind[] = ["single", "aromatic"];
const HETERO_IMPLICIT_H = ["N", "O", "S", "P", "Se", "As"];

export function writeSmiles(node: Formula | Molecule): string {
  if (node instanceof Formula) {
    return node.nodes.map((m) => writeMolecule(m as Molecule)).join(".");
  }
  return writeMolecule(node);
}

function writeMolecule(molecule: Molecule): string {
  const { atoms, edges } = buildGraph(molecule);
  // A single-atom component is valid SMILES; multiple unbonded atoms
  // are a formula, not a structure.
  if (edges.length === 0 && atoms.length > 1) {
    throw new ParseError("molecule has no bonds — a formula is not a structure");
  }

  const adjacency: Map<number, BondKind>[] = atoms.map(() => new Map());
  const directions = new Map<string, "up" | "down">();
  for (const edge of edges) {
    adjacency[edge.from].set(edge.to, edge.kind);
    adjacency[edge.to].set(edge.from, edge.kind);
    if (edge.direction !== undefined) {
      directions.set(
        [Math.min(edge.from, edge.to), Math.max(edge.from, edge.to)].join("-"),
        edge.direction,
      );
    }
  }

  const modelNeighbours: number[][] = atoms.map(() => []);
  for (const edge of edges) {
    modelNeighbours[edge.from].push(edge.to);
    modelNeighbours[edge.to].push(edge.from);
  }
  // The canonicalizer consumes the perception pass: atoms in
  // perceived aromatic rings are written lowercase and the ring
  // bonds between them carry no bond symbol, so Kekulé benzene
  // canonicalizes to `c1ccccc1`.
  const perceivedAromatic = new Set<number>();
  const perceivedRingEdges = new Set<string>();
  const perceivedHydrogens = new Map<number, number | null>();
  for (const ring of aromaticRings(atoms, edges)) {
    for (const atom of ring) {
      perceivedAromatic.add(atom);
      // Only rings perceived from Kekule bond orders get an inferred
      // count; source-aromatic atoms already state hydrogens the way
      // SMILES does ([nH]), and aromatic 1.5 bond orders do not map
      // onto heteroatom valences.
      if (atoms[atom].aromatic !== true) {
        perceivedHydrogens.set(
          atom,
          implicitHydrogens(atoms[atom], hydrogenValenceSum(atom, edges, ring, atoms)),
        );
      }
    }
    ring.forEach((atom, i) => {
      const other = ring[(i + 1) % ring.length];
      perceivedRingEdges.add([Math.min(atom, other), Math.max(atom, other)].join("-"));
    });
  }
  const writer = new DeterministicWriter(
    atoms,
    adjacency,
    directions,
    modelNeighbours,
    perceivedAromatic,
    perceivedRingEdges,
    perceivedHydrogens,
  );
  return writer.write();
}

class DeterministicWriter {
  private visited = new Set<number>();
  private digits: string[][] = [];
  private digitByEdge = new Map<string, string>();
  private nextDigit = 1;
  private treeChildren: number[][] = [];
  private closures: number[][] = [];
  private treeSize: number[] = [];

  private directions = new Map<string, "up" | "down">();
  private modelNeighbours: number[][] = [];
  private writtenOrder: number[][] = [];

  constructor(
    private readonly atoms: Atom[],
    private readonly adjacency: Map<number, BondKind>[],
    private readonly edgeDirections: Map<string, "up" | "down"> = new Map(),
    private readonly modelOrder: number[][] = [],
    private readonly perceivedAromatic: Set<number> = new Set(),
    private readonly perceivedRingEdges: Set<string> = new Set(),
    private readonly perceivedHydrogens: Map<number, number | null> = new Map(),
  ) {}

  write(): string {
    if (this.atoms.length === 0) return "";
    this.digits = this.atoms.map(() => []);
    this.buildTree(0, undefined);
    this.computeTreeSize(0);
    this.computeWrittenOrders();
    const units = this.emit(0, undefined, undefined);
    return units
      .map((unit) => {
        if (unit.kind !== "atom") return unit.text ?? "";
        const index = unit.index as number;
        return this.atomToken(index) + (this.digits[index] ?? []).join("");
      })
      .join("");
  }

  // Deterministic DFS tree: children in index order; edges to
  // already-visited atoms become ring digits. Recording the tree
  // first means a branch can never walk around a ring and swallow
  // the continuation.
  private buildTree(index: number, parent: number | undefined): void {
    this.visited.add(index);
    this.treeChildren[index] = [];
    this.closures[index] = [];
    const neighbors = [...this.adjacency[index].keys()].sort((a, b) => a - b);
    for (const nb of neighbors) {
      if (nb !== parent && this.visited.has(nb)) {
        this.closures[index].push(nb);
      } else if (!this.visited.has(nb)) {
        this.treeChildren[index].push(nb);
        this.buildTree(nb, index);
      }
    }
  }

  // The order neighbours are WRITTEN in: parent first, then ring
  // closures, then branches (rank order), then the continuation.
  // Tetrahedral parity flips with odd permutations of this order
  // against the model's reference order, so the emitted @/@@ is
  // corrected per atom (acyclic-correct; ring closures in the
  // reference order are a later slice).
  private computeWrittenOrders(): void {
    this.writtenOrder = this.atoms.map(() => []);
    const walk = (index: number, parent: number | undefined): void => {
      const order: number[] = parent !== undefined ? [parent] : [];
      order.push(...this.closures[index]);
      const ordered = [...this.treeChildren[index]].sort((a, b) =>
        this.compareContinuation(index, a, b),
      );
      if (ordered.length > 0) order.push(...ordered.slice(1), ordered[0]);
      this.writtenOrder[index] = order;
      for (const child of this.treeChildren[index]) walk(child, index);
    };
    walk(0, undefined);
  }

  private chiralityToken(index: number): string {
    const atom = this.atoms[index];
    if (!atom.chirality) return "";
    const ref: (number | "h")[] = [];
    if (atom.hydrogens) ref.push("h");
    // The reference order is the chirality marks' own:
    // Atom.ligandOrder (the SMILES semantic order) when the parser
    // recorded it, the model's creation order otherwise.
    const semantic = atom.ligandOrder;
    if (semantic !== undefined) {
      ref.push(...semantic);
      for (const neighbour of this.modelOrder[index]) {
        if (!semantic.includes(neighbour)) ref.push(neighbour);
      }
    } else {
      ref.push(...this.modelOrder[index]);
    }
    const written: (number | "h")[] = [];
    if (atom.hydrogens) written.push("h");
    written.push(...this.writtenOrder[index]);
    let inversions = 0;
    written.forEach((item, i) => {
      for (const later of written.slice(i + 1)) {
        if (ref.indexOf(item) > ref.indexOf(later)) inversions += 1;
      }
    });
    const token = atom.chirality === "TH2" || inversions % 2 === 1 ? "@@" : "@";
    return token;
  }

  private computeTreeSize(index: number): void {
    let size = 1;
    for (const child of this.treeChildren[index]) {
      this.computeTreeSize(child);
      size += this.treeSize[child];
    }
    this.treeSize[index] = size;
  }

  private emit(
    index: number,
    parent: number | undefined,
    incomingKind: BondKind | undefined,
  ): { kind: "atom" | "literal"; index?: number; text?: string }[] {
    const units: { kind: "atom" | "literal"; index?: number; text?: string }[] = [];
    if (parent !== undefined) units.push({ kind: "literal", text: this.bondToken(incomingKind!, parent, index) });
    units.push({ kind: "atom", index });
    // Ring digits attach to per-atom lists (both endpoints); no
    // literal units — they would render twice.
    for (const nb of this.closures[index]) this.ringDigitFor(index, nb);

    const children = this.treeChildren[index];
    if (children.length === 0) return units;

    const ordered = [...children].sort((a, b) => this.compareContinuation(index, a, b));
    const [continuation, ...branches] = ordered;

    for (const child of branches) {
      units.push({ kind: "literal", text: "(" });
      units.push(...this.emit(child, index, this.adjacency[index].get(child)));
      units.push({ kind: "literal", text: ")" });
    }
    units.push(...this.emit(continuation, index, this.adjacency[index].get(continuation)));
    return units;
  }

  // Single/aromatic bonds continue the chain (multiple bonds branch),
  // then larger subtrees, then the lexicographically smallest atom
  // A closure-bearing child continues the chain (SMILES writes
  // ring-closure digits at the end of a traversal — and this keeps the
  // written atom order equal to the model's), then single/aromatic
  // bonds, then larger subtrees, then the lexicographically smallest
  // atom token — order-independent, so the canonical form does not
  // depend on how the input numbered its atoms.
  private compareContinuation(index: number, a: number, b: number): number {
    const rank = (child: number): [number, number, number, string] => {
      const kind = this.adjacency[index].get(child)!;
      return [
        this.closures[child].length === 0 ? 1 : 0,
        CONTINUATION_BONDS.includes(kind) ? 0 : 1,
        -this.treeSize[child],
        this.atomToken(child),
      ];
    };
    const ra = rank(a);
    const rb = rank(b);
    return ra[0] - rb[0] || ra[1] - rb[1] || ra[2] - rb[2] || ra[3].localeCompare(rb[3]);
  }

  private ringDigitFor(a: number, b: number): string {
    const key = `${Math.min(a, b)}-${Math.max(a, b)}`;
    const existing = this.digitByEdge.get(key);
    if (existing) return existing;
    if (this.nextDigit > 9) throw new ParseError("too many ring closures for SMILES output");

    const digit = String(this.nextDigit++);
    this.digitByEdge.set(key, digit);
    this.digits[Math.min(a, b)].push(digit);
    this.digits[Math.max(a, b)].push(digit);
    return digit;
  }

  private bondToken(kind: BondKind, from: number, to: number): string {
    // A bond inside a perceived aromatic ring is implied by the
    // lowercase atoms: writing `=`/`-` there would state Kekulé
    // alternation the canonical form does not carry.
    const ringKey = [Math.min(from, to), Math.max(from, to)].join("-");
    if (this.perceivedRingEdges.has(ringKey) && this.aromatic(from) && this.aromatic(to)) {
      return "";
    }
    if (kind === "single") {
      const direction = this.edgeDirections.get(
        [Math.min(from, to), Math.max(from, to)].join("-"),
      );
      if (direction) return direction === "up" ? "/" : "\\";
      if (direction) return direction === "up" ? "/" : "\\";
      return this.aromatic(from) && this.aromatic(to) ? "-" : "";
    }
    const token = BOND_TOKENS[kind];
    if (!token) throw new ParseError(`${kind} bonds have no SMILES form (v1 subset)`);
    return this.aromatic(from) && this.aromatic(to) ? "" : token;
  }

  private atomToken(index: number): string {
    const atom = this.atoms[index];
    const aromatic = this.aromatic(index);
    const lowercase = aromatic && LOWERCASE_AROMATIC.includes(atom.element);
    const hyd = atom.hydrogens ?? this.perceivedHydrogens.get(index) ?? undefined;
    // Bare `n`/`o`/`s` imply no hydrogen: a perceived pyrrole N must be
    // written [nH].
    const heteroNeedsH =
      aromatic &&
      lowercase &&
      hyd !== undefined &&
      hyd !== null &&
      hyd > 0 &&
      HETERO_IMPLICIT_H.includes(atom.element);
    const needsBracket =
      atom.charge !== undefined ||
      atom.isotope !== undefined ||
      atom.hydrogens !== undefined ||
      atom.chirality !== undefined ||
      atom.atomMap !== undefined ||
      heteroNeedsH ||
      (!WRITER_ORGANIC.includes(atom.element) && !lowercase) ||
      (aromatic && !lowercase);
    if (!needsBracket) return lowercase ? atom.element.toLowerCase() : atom.element;

    const symbol = lowercase ? atom.element.toLowerCase() : atom.element;
    let token = "[";
    if (atom.isotope !== undefined) token += atom.isotope;
    token += symbol;
    token += this.chiralityToken(index);
    if (atom.hydrogens !== undefined || heteroNeedsH) {
      token += "H";
      if (hyd !== 1) token += String(hyd);
    }
    if (atom.charge !== undefined) token += this.chargeSuffix(atom.charge);
    if (atom.atomMap !== undefined) token += `:${atom.atomMap}`;
    return token + "]";
  }

  // The model's number-then-sign charge ("2+") → SMILES ("+2").
  private chargeSuffix(charge: string): string {
    const count = /^\d+/.exec(charge)?.[0];
    const sign = charge[charge.length - 1];
    return count && Number(count) > 1 ? `${sign}${count}` : sign;
  }

  private aromatic(index: number): boolean {
    return this.atoms[index].aromatic === true || this.perceivedAromatic.has(index);
  }
}
