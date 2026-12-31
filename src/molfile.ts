// Molfile (CTfile V2000) parser + writer — the TypeScript mirror of
// AsciiChem::Molfile. Coordinates are preserved on the atoms (x2/y2,
// z2); charges via M  CHG, isotopes via M  ISO; bond type 4 is
// aromatic and marks its atoms; stereo codes 1/6 become wedge/hash.
import { Atom, Bond, BondKind, Formula, Molecule, Node } from "./model.js";
import { ParseError } from "./errors.js";
import { checkLimits } from "./limits.js";
import { buildGraph, linearize, Edge } from "./structure.js";
import { layoutMolecule, LayoutGraph, Point } from "./layout.js";
import {
  synthesizeStereoWedges,
  synthesizeStereoWedgesMirrored,
} from "./formatter/structural-svg.js";

export function parseMolfile(text: string): Molecule {
  checkLimits(text, { nesting: false });
  const lines = text.split(/\r?\n/);
  if (lines.length < 5) throw new ParseError("molfile too short");

  const atomField = field(lines, 3, 0, 3);
  const bondField = field(lines, 3, 3, 3);
  if (!/^\d+$/.test(atomField) || !/^\d+$/.test(bondField)) {
    throw new ParseError(`malformed counts line: ${JSON.stringify(lines[3])}`);
  }
  const atomCount = Number(atomField);
  const bondCount = Number(bondField);

  const atoms: Atom[] = [];
  for (let i = 1; i <= atomCount; i++) {
    const line = lines[3 + i];
    if (line === undefined) {
      throw new ParseError(`truncated atom block (expected ${atomCount} atoms)`);
    }
    const x = Number(line.slice(0, 10));
    const y = Number(line.slice(10, 20));
    const z = Number(line.slice(20, 30));
    const element = line.slice(31, 34).trim();
    if (element === "") throw new ParseError(`atom ${i} has no element symbol`);
    atoms.push(new Atom(element, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, x, y, z));
  }

  const bonds: { from: number; to: number; kind: BondKind }[] = [];
  for (let i = 1; i <= bondCount; i++) {
    const line = lines[3 + atomCount + i];
    if (line === undefined) {
      throw new ParseError(`truncated bond block (expected ${bondCount} bonds)`);
    }
    const from = Number(line.slice(0, 3)) - 1;
    const to = Number(line.slice(3, 6)) - 1;
    const type = Number(line.slice(6, 9));
    const stereo = Number(line.slice(9, 12));
    if (from < 0 || to < 0 || from >= atoms.length || to >= atoms.length) {
      throw new ParseError(`bond ${i} has out-of-range atom indexes`);
    }
    bonds.push({ from, to, kind: bondKind(type, stereo) });
  }

  applyProperties(lines, atoms);

  // V2000 carries aromaticity on bonds; the model carries it on atoms
  // and bonds, so atoms touching an aromatic bond are marked.
  for (const bond of bonds) {
    if (bond.kind !== "aromatic") continue;
    setAromatic(atoms, bond.from);
    setAromatic(atoms, bond.to);
  }

  const adjacency: Map<number, BondKind>[] = atoms.map(() => new Map());
  const edges: Edge[] = [];
  for (const bond of bonds) {
    adjacency[bond.from].set(bond.to, bond.kind);
    adjacency[bond.to].set(bond.from, bond.kind);
    edges.push({
      from: Math.min(bond.from, bond.to),
      to: Math.max(bond.from, bond.to),
      kind: bond.kind,
    });
  }
  return new Molecule(linearize(atoms, edges));
}

function setAromatic(atoms: Atom[], index: number): void {
  atoms[index] = atoms[index].patch({ aromatic: true });
}

function field(lines: string[], lineIndex: number, start: number, length: number): string {
  return (lines[lineIndex] ?? "").slice(start, start + length).trim();
}

function bondKind(type: number, stereo: number): BondKind {
  if (stereo === 1) return "wedge";
  if (stereo === 6) return "hash";
  const kinds: Record<number, BondKind> = { 1: "single", 2: "double", 3: "triple", 4: "aromatic" };
  const kind = kinds[type];
  if (!kind) throw new ParseError(`unsupported molfile bond type ${type}`);
  return kind;
}

function applyProperties(lines: string[], atoms: Atom[]): void {
  for (const line of lines) {
    if (line.startsWith("M  CHG") || line.startsWith("M  ISO")) {
      const isCharge = line.startsWith("M  CHG");
      const parts = line.slice(6).trim().split(/\s+/);
      for (let i = 1; i + 1 < parts.length; i += 2) {
        const index = Number(parts[i]) - 1;
        const value = Number(parts[i + 1]);
        if (isCharge) {
          const sign = value < 0 ? "-" : "+";
          atoms[index] = atoms[index].patch({
            charge: Math.abs(value) === 1 ? sign : `${Math.abs(value)}${sign}`,
          });
        } else {
          atoms[index] = atoms[index].patch({ isotope: String(value) });
        }
      }
    }
  }
}

// -- writer ---------------------------------------------------------

const BOND_TYPES: Partial<Record<BondKind, number>> = {
  single: 1,
  double: 2,
  triple: 3,
  aromatic: 4,
  wedge: 1,
  hash: 1,
};
const BOND_STEREO: Partial<Record<BondKind, number>> = { wedge: 1, hash: 6 };

export function writeMolfile(molecule: Molecule | Formula, name = ""): string {
  const { atoms: modelAtoms, edges: modelEdges } = buildGraph(molecule);
  if (modelEdges.length === 0 && modelAtoms.length > 1) {
    throw new ParseError("molecule has no bonds — a formula is not a structure");
  }

  // Aromatic carriers lose their bracket H in the identity pipe: the
  // V2000 H-count column is oracle-ignored (the release engine never
  // reads it) and the valence derivation does not hand aromatic atoms
  // their H — a pyrrole's [nH] reads one hydrogen short (the Ruby
  // transport loss, asciichem-ruby#181). The explicit H atom is the
  // transport that survives, the same posture as [2H]. Non-aromatic
  // carriers are untouched: their H derive by valence everywhere, and
  // the recorded corpus molfiles pin their bytes.
  const atoms: Atom[] = [...modelAtoms];
  const edges: Edge[] = [...modelEdges];
  const hCarriers: { target: number; carrier: number; nth: number }[] = [];
  const baseAtoms = modelAtoms.length;
  for (const [index, atom] of modelAtoms.entries()) {
    if (!atom.aromatic || !atom.hydrogens) continue;
    for (let nth = 0; nth < atom.hydrogens; nth++) {
      const target = atoms.length;
      hCarriers.push({ target, carrier: index, nth });
      atoms.push(new Atom("H"));
      edges.push({ from: index, to: target, kind: "single" });
    }
  }

  const { positions } = layoutMolecule(molecule);

  const lines: (string | null)[] = [];
  lines.push(name);
  lines.push("  AsciiChem");
  lines.push("");
  lines.push(
    `${pad3(atoms.length)}${pad3(edges.length)}  0  0  0  0  0  0  0  0999 V2000`,
  );

  const coords: { x: number; y: number }[] = atoms.map((atom, index) => {
    // Materialized H atoms sit offset from their carrier (stacked when
    // several) — no layout position exists for them.
    const carrier = hCarriers.find((entry) => entry.target === index);
    let x: number;
    let y: number;
    if (carrier) {
      const from = modelAtoms[carrier.carrier];
      x = (from.x2 ?? positions[carrier.carrier]?.x ?? 0) + 0.75;
      y = (from.y2 ?? positions[carrier.carrier]?.y ?? 0) + 0.75 * carrier.nth;
    } else {
      x = atom.x2 ?? positions[index]?.x ?? 0;
      y = atom.y2 ?? positions[index]?.y ?? 0;
    }
    return { x, y };
  });

  // One wedge per chiral atom, on its first bond. The chiral atom's
  // heavy ligands sit in a trigonal triangle around it (the chemomer
  // synthesis's corpus-fitted shape) and the wedge code pairs with
  // that handedness: TH1 falls (6), TH2 rises (1). The base layout's
  // zigzag can collide ligand positions, and a degenerate drawing
  // reads no parity at all, so the stereocentre's neighbourhood is
  // synthesized deterministically.
  // Directional bonds draw the E/Z layer: a direction rides a single
  // bond adjacent to a double bond, and the substituent's SIDE of that
  // double bond is the drawn information. The layout's arbitrary
  // placement carries no side semantics (the layered layout draws
  // chains collinear), so each directional substituent is placed
  // perpendicular to the double-bond axis, anchored at its bond
  // partner, with the side read against the STRING-ORDERED axis (a→b)
  // — the chemomer lift's invariant, so `C/C=C/C` draws trans and
  // `C/C=C\C` cis regardless of which end the axis runs from.
  edges.forEach((edge) => {
    if (edge.direction === undefined) return;
    const resolved = doubleBondAxis(edges, edge);
    if (!resolved) return;
    const [axis, pIndex, uIndex] = resolved;
    const qIndex = axis.from === pIndex ? axis.to : axis.from;
    const aIndex = Math.min(pIndex, qIndex);
    const bIndex = Math.max(pIndex, qIndex);
    const { x: ax, y: ay } = coords[aIndex];
    const { x: bx, y: by } = coords[bIndex];
    const { x: px, y: py } = coords[pIndex];
    const dx = bx - ax;
    const dy = by - ay;
    const length = Math.sqrt(dx * dx + dy * dy);
    if (length < 1e-9) return;
    const nx = -dy / length;
    const ny = dx / length;
    const side = (edge.direction === "up" ? 1 : -1) * (uIndex > aIndex ? 1 : -1);
    coords[uIndex] = { x: px + nx * length * side, y: py + ny * length * side };
  });

  // The drawing convention decides the wedge claim (asciichem-rs#86):
  // a pure-laid drawing is computed in SVG orientation (y falls) and
  // EMITTED in the molfile's y-rising convention — emitting the
  // layout's y verbatim would describe the mirror drawing, and the
  // engine would read the opposite enantiomer of whatever the wedge
  // claims. Its claim runs the geometry-aware core the structural SVG
  // renderer uses. An all-authored drawing keeps its coordinates
  // verbatim and claims through the mirrored variant, which keeps
  // write∘parse∘write a byte fixed point for chiral molecules. A
  // mixed drawing keeps the zero-coordinate template (TH1 rises, TH2
  // falls): no coherent geometry exists to reason against.
  const layoutAligned = positions.length === baseAtoms;
  const pureLaid =
    layoutAligned &&
    modelAtoms.every((atom) => atom.x2 === undefined && atom.y2 === undefined);
  const allAuthored =
    layoutAligned &&
    modelAtoms.every((atom) => atom.x2 !== undefined && atom.y2 !== undefined);

  // The stereo construction (chemomer#159's writer-class fix): a
  // chiral drawing in layout mode claims its wedges through the
  // construction — the fitted hands (TH1 up, TH2 down) over the drawn
  // geometry, flipped when the drawn triangle deviates from the
  // canonical one (the deviation evaluation is geometry-exact, so
  // authored drawings claim correctly too). A pure-laid drawing also
  // REPLACES its coordinates with the chemomer synthesis's
  // oracle-anchored geometry (the string-order axis, each marked
  // centre's heavy ligands in a trigonal triangle) — the flat wedge
  // rule on an arbitrary layout drew the enantiomer on the whole
  // PubChem-anchored stereo tranche. The construction coordinates
  // emit verbatim (already in the molfile convention), which keeps
  // write∘parse∘write a byte fixed point: the re-parsed drawing
  // re-claims through the same construction over the same geometry.
  const chiral = modelAtoms.some(
    (atom) => atom.chirality === "TH1" || atom.chirality === "TH2",
  );
  const construction = layoutAligned && chiral;
  let constructionPositions: { x: number; y: number }[] | null = null;
  if (construction && pureLaid) {
    constructionPositions = synthesizeStereoPositions(atoms, edges, baseAtoms);
    for (let index = 0; index < baseAtoms; index++) {
      coords[index] = constructionPositions[index];
    }
  } else if (construction) {
    constructionPositions = coords.slice();
  }

  const wedges = new Map<number, { from: number; to: number; stereo: number }>();
  if (constructionPositions !== null) {
    constructionWedges(atoms, edges, constructionPositions, baseAtoms).forEach(
      (claim, bondIndex) => wedges.set(bondIndex, claim),
    );
  } else if (pureLaid || allAuthored) {
    const graphView = {
      atoms: modelAtoms,
      bonds: modelEdges.map((edge) => ({
        from: edge.from,
        to: edge.to,
        bond: new Bond(edge.kind),
      })),
      ringBonds: [],
    };
    const points = coords.slice(0, baseAtoms);
    const claims = pureLaid
      ? synthesizeStereoWedges(graphView, points)
      : synthesizeStereoWedgesMirrored(graphView, points);
    claims.forEach((claim, bondIndex) => {
      wedges.set(bondIndex, {
        from: claim.center,
        to: claim.neighbor,
        stereo: claim.hash ? 6 : 1,
      });
    });
  } else {
    atoms.forEach((atom, index) => {
      if (atom.chirality !== "TH1" && atom.chirality !== "TH2") return;
      const first = edges.findIndex((edge) => edge.from === index || edge.to === index);
      if (first === -1) return;
      const edge = edges[first];
      wedges.set(first, {
        from: index,
        to: edge.from === index ? edge.to : edge.from,
        stereo: atom.chirality === "TH1" ? 1 : 6,
      });
    });
  }

  const CHIRALITY_PARITY: Record<string, number> = { TH1: 1, TH2: 2 };
  atoms.forEach((atom, index) => {
    const { x, y } = coords[index];
    // Pure-laid drawings speak SVG orientation; the molfile drawing
    // convention is y rising (the flip is pure-laid only — the
    // construction coordinates already speak the molfile convention —
    // and -0 normalizes to 0).
    const flipped =
      pureLaid && constructionPositions === null ? -y : y;
    const yy = flipped === 0 ? 0 : flipped;
    const z = atom.z2 ?? 0;
    // The parity field rides every atom line (0 when achiral) and the
    // H-count column carries the stated hydrogens (+1 code) — the
    // oracle ignores both for 2D input, the wedge carries the layer.
    const parity = atom.chirality !== undefined ? (CHIRALITY_PARITY[atom.chirality] ?? 0) : 0;
    const hcount = (atom.hydrogens ?? -1) + 1;
    lines.push(
      `${fixed(x)}${fixed(yy)}${fixed(z)} ${atom.element.padEnd(3)} 0  0${pad3(parity)}${pad3(hcount)}  0  0  0  0  0  0  0  0`,
    );
  });

  edges.forEach((edge, bondIndex) => {
    const type = BOND_TYPES[edge.kind];
    if (type === undefined) throw new ParseError(`${edge.kind} bonds have no molfile V2000 type`);
    const stereo = BOND_STEREO[edge.kind] ?? 0;
    const wedge = wedges.get(bondIndex);
    const from = wedge ? wedge.from : edge.from;
    const to = wedge ? wedge.to : edge.to;
    const bondStereo = wedge ? wedge.stereo : stereo;
    lines.push(
      `${pad3(from + 1)}${pad3(to + 1)}${pad3(type)}${pad3(bondStereo)}  0  0  0  0  0  0  0`,
    );
  });

  lines.push(propertyLine("M  CHG", chargePairs(atoms)));
  lines.push(propertyLine("M  ISO", isotopePairs(atoms)));
  lines.push("M  END");
  return (
    lines
      .filter((l): l is string => l !== null)
      .join("\n") + "\n"
  );
}

const SCALE = 60.0;
const SLOTS = [90.0, 210.0, 330.0];

// The stereo construction's positions (the chemomer synthesis's
// oracle-anchored convention, chemomer#159): the string-order axis,
// then each marked centre's heavy ligands in a trigonal triangle. A
// ligand another centre's triangle placed — or a marked centre itself
// (ring-adjacent centres bond each other) — is never moved.
function synthesizeStereoPositions(
  atoms: Atom[],
  edges: Edge[],
  baseAtoms: number,
): { x: number; y: number }[] {
  const positions = atoms.map((_, index) => ({ x: index * SCALE, y: 0 }));
  const chiral: number[] = [];
  for (let index = 0; index < baseAtoms; index++) {
    if (atoms[index].chirality === "TH1" || atoms[index].chirality === "TH2") {
      chiral.push(index);
    }
  }
  const placed = new Set<number>();
  for (const center of chiral) {
    const neighbors: number[] = [];
    for (const edge of edges) {
      if (edge.from === center) neighbors.push(edge.to);
      else if (edge.to === center) neighbors.push(edge.from);
    }
    if (neighbors.length < 2) continue;
    neighbors.slice(0, 3).forEach((neighbor, slot) => {
      if (chiral.includes(neighbor) || placed.has(neighbor)) return;
      const radians = (SLOTS[slot] * Math.PI) / 180;
      positions[neighbor] = {
        x: positions[center].x + SCALE * Math.cos(radians),
        y: SCALE * Math.sin(radians),
      };
      placed.add(neighbor);
    });
  }
  return positions;
}

// The 3D parity lift (the chemomer canonical/stereo atom_parity): the
// heavy ligands lift to normalized 3D — the wedge bond's target
// carries z = ± its drawn length — the implicit hydrogen closes the
// tetrahedron at −(sum), and the bit is the triple product's sign
// (negative = odd), inverted once because the H was appended last.
// null for degenerate geometry.
function constructionAtomParity(
  positions: { x: number; y: number }[],
  edges: Edge[],
  wedgeIndex: number,
  ligands: number[],
  code: number,
): number | null {
  const wedge = edges[wedgeIndex];
  const { x: cx, y: cy } = positions[wedge.from];
  const sign = code === 1 ? -1.0 : 1.0;
  const coord: [number, number, number][] = [];
  for (const atom of ligands.slice(0, 3)) {
    const { x, y } = positions[atom];
    const dx = x - cx;
    const dy = y - cy;
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len < 1e-9) return null;
    const z = atom === wedge.to ? sign * len : 0.0;
    coord.push([dx / len, dy / len, z / len]);
  }
  const hydrogen = [0, 1, 2].map((axis) =>
    -coord.reduce((sum, entry) => sum + entry[axis], 0),
  );
  const v1 = [0, 1, 2].map((axis) => coord[1][axis] - coord[0][axis]);
  const v2 = [0, 1, 2].map((axis) => coord[2][axis] - coord[0][axis]);
  const v3 = [0, 1, 2].map((axis) => hydrogen[axis] - coord[0][axis]);
  const cross = [
    v1[1] * v2[2] - v1[2] * v2[1],
    v1[2] * v2[0] - v1[0] * v2[2],
    v1[0] * v2[1] - v1[1] * v2[0],
  ];
  const triple = cross.reduce((sum, value, axis) => sum + value * v3[axis], 0);
  if (Math.abs(triple) < 1e-12) return null;
  return (triple < 0.0 ? 1 : 0) ^ 1;
}

// The construction's wedge claims: one per chiral atom on its first
// bond to a LATER atom, oriented centre-first, TH1 up / TH2 down —
// flipped when the drawn triangle deviates from the canonical one
// (both deviation evaluations read the same provisional code, so the
// difference is purely geometric). A centre whose ligand set cannot
// complete a tetrahedron is not drawable — the laid path declines.
/** The permutation parity between the centre's semantic ligand order
 * (Atom.ligandOrder) and the bond order the construction realizes; 0
 * when the model carries no semantic order (every non-SMILES path —
 * the identity convention) or the two orders agree. */
function orderDeltaFor(atom: Atom, neighbors: number[]): number {
  const semantic = atom.ligandOrder;
  if (semantic === undefined) return 0;
  const positions: number[] = [];
  for (const ligand of neighbors) {
    const position = semantic.indexOf(ligand);
    if (position === -1) return 0;
    positions.push(position);
  }
  if (new Set(positions).size !== neighbors.length) return 0;
  let inversions = 0;
  for (let i = 0; i < positions.length; i++) {
    for (const later of positions.slice(i + 1)) {
      if (positions[i] > later) inversions += 1;
    }
  }
  return inversions % 2;
}

function constructionWedges(
  atoms: Atom[],
  edges: Edge[],
  positions: { x: number; y: number }[],
  baseAtoms: number,
): Map<number, { from: number; to: number; stereo: number }> {
  const wedges = new Map<number, { from: number; to: number; stereo: number }>();
  const chiral: number[] = [];
  for (let index = 0; index < baseAtoms; index++) {
    if (atoms[index].chirality === "TH1" || atoms[index].chirality === "TH2") {
      chiral.push(index);
    }
  }
  for (const center of chiral) {
    const neighbors: number[] = [];
    for (const edge of edges) {
      if (edge.from === center) neighbors.push(edge.to);
      else if (edge.to === center) neighbors.push(edge.from);
    }
    const statedH = (atoms[center].hydrogens ?? 0) > 0;
    const distinct = new Set(neighbors);
    if (distinct.size !== neighbors.length || neighbors.length + (statedH ? 1 : 0) !== 4) {
      continue;
    }
    const bonds: [number, number][] = [];
    edges.forEach((edge, index) => {
      if (edge.from === center) bonds.push([index, edge.to]);
      else if (edge.to === center) bonds.push([index, edge.from]);
    });
    const claim = bonds.find(([, neighbor]) => neighbor > center);
    if (claim === undefined) continue;
    const wedgeIndex = claim[0];
    if (edges[wedgeIndex].from !== center) {
      const other = edges[wedgeIndex].from;
      edges[wedgeIndex].from = center;
      edges[wedgeIndex].to = other;
    }
    const scratch = positions.slice();
    const { x: cx } = positions[center];
    neighbors.slice(0, 3).forEach((neighbor, slot) => {
      const radians = (SLOTS[slot] * Math.PI) / 180;
      scratch[neighbor] = { x: cx + SCALE * Math.cos(radians), y: SCALE * Math.sin(radians) };
    });
    let stereo = atoms[center].chirality === "TH1" ? 1 : 6;
    let flip: boolean;
    if (statedH) {
      const canonical = constructionAtomParity(scratch, edges, wedgeIndex, neighbors, 1);
      const actual = constructionAtomParity(positions, edges, wedgeIndex, neighbors, 1);
      // The marks are defined over the SMILES semantic ligand order
      // (Atom.ligandOrder, set by the SMILES parser at marked centres);
      // the recipe's slots and the perception's composition run in
      // bond order. The reordering's parity flips the hand the mark
      // asks for exactly when a ring bond closed late — fold it into
      // the code with the geometric deviation (the chemomer#159
      // ring-closure class).
      const deviates = canonical !== null && actual !== null && canonical !== actual;
      const orderDelta = orderDeltaFor(atoms[center], neighbors);
      flip = deviates !== (orderDelta === 1);
    } else {
      // Four heavy ligands: the tetrahedron closes on the FOURTH REAL
      // LIGAND, not on a phantom hydrogen — the H-closing lift
      // describes a different tetrahedron and never detects the hand
      // this class draws (the bromochlorofluoromethane golden class).
      // The realized bit is the reference-ordered triple product over
      // the drawn coordinates; the SMILES mark demands TH1 = positive.
      const requiredPositive = stereo === 1;
      const realized = constructionFourLigandParity(
        positions, edges[wedgeIndex], stereo, atoms[center], neighbors,
      );
      flip = realized !== null && realized !== requiredPositive;
    }
    if (flip) {
      stereo = stereo === 1 ? 6 : 1;
    }
    wedges.set(wedgeIndex, { from: center, to: edges[wedgeIndex].to, stereo });
  }
  return wedges;
}

// The four-heavy-ligand lift: the reference-ordered triple product over
// the drawn coordinates. The wedge target lifts by the drawn code's
// sign (1 = −z, 6 = +z, the construction's own convention); the other
// three stay in-plane. True when the realized bit is positive — TH1's
// requirement over the SMILES reference order (Atom.ligandOrder, bond
// order as the fallback). Null for degenerate geometry or an order
// that misses the drawn ligands.
function constructionFourLigandParity(
  positions: { x: number; y: number }[],
  wedge: Edge,
  code: number,
  atom: Atom,
  neighbors: number[],
): boolean | null {
  const order = atom.ligandOrder ?? neighbors;
  if (order.length !== 4 || order.some((index) => !neighbors.includes(index))) {
    return null;
  }
  const { x: cx, y: cy } = positions[wedge.from];
  const coords: [number, number, number][] = [];
  for (const atomIndex of order) {
    const { x, y } = positions[atomIndex];
    const dx = x - cx;
    const dy = y - cy;
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len < 1e-9) return null;
    const z = atomIndex === wedge.to ? (code === 1 ? -len : len) : 0.0;
    coords.push([dx / len, dy / len, z / len]);
  }
  const v1 = [0, 1, 2].map((axis) => coords[1][axis] - coords[0][axis]);
  const v2 = [0, 1, 2].map((axis) => coords[2][axis] - coords[0][axis]);
  const v3 = [0, 1, 2].map((axis) => coords[3][axis] - coords[0][axis]);
  const cross = [
    v1[1] * v2[2] - v1[2] * v2[1],
    v1[2] * v2[0] - v1[0] * v2[2],
    v1[0] * v2[1] - v1[1] * v2[0],
  ];
  const triple = cross.reduce((sum, value, axis) => sum + value * v3[axis], 0);
  if (Math.abs(triple) < 1e-12) return null;
  return triple > 0.0;
}

function fixed(n: number): string {
  return n.toFixed(4).padStart(10);
}

function pad3(n: number): string {
  return String(n).padStart(3);
}

function chargePairs(atoms: Atom[]): [number, number][] {
  const pairs: [number, number][] = [];
  atoms.forEach((atom, i) => {
    if (atom.charge === undefined) return;
    const count = Number(/^\d+/.exec(atom.charge)?.[0] ?? 1);
    pairs.push([i + 1, atom.charge.endsWith("-") ? -count : count]);
  });
  return pairs;
}

function isotopePairs(atoms: Atom[]): [number, number][] {
  const pairs: [number, number][] = [];
  atoms.forEach((atom, i) => {
    if (atom.isotope !== undefined) pairs.push([i + 1, Number(atom.isotope)]);
  });
  return pairs;
}

function propertyLine(prefix: string, pairs: [number, number][]): string | null {
  if (pairs.length === 0) return null;
  let line = `${prefix}${pad3(pairs.length)}`;
  for (const [idx, value] of pairs) line += `${pad4(idx)}${pad4(value)}`;
  return line;
}

function pad4(n: number): string {
  return String(n).padStart(4);
}

// The double-bond axis a directional bond borders: which end of the
// single bond touches a kind-2 bond's atom, with that endpoint, the
// substituent (the other end), and the double-bond edge.
function doubleBondAxis(edges: Edge[], single: Edge): [Edge, number, number] | undefined {
  for (const [atom, other] of [
    [single.from, single.to],
    [single.to, single.from],
  ]) {
    const axis = edges.find(
      (candidate) =>
        candidate.kind === "double" &&
        ((candidate.from === atom && candidate.to !== other) ||
          (candidate.to === atom && candidate.from !== other)),
    );
    if (axis) {
      const substituent = single.from === atom ? single.to : single.from;
      return [axis, atom, substituent];
    }
  }
  return undefined;
}
