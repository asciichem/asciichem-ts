// AST -> semantic model, the TypeScript mirror of AsciiChem::Transform.
// The grammar encodes semantics; this layer maps capture shapes onto
// model constructors with minimal logic of its own (AtomBuilder's
// charge/oxidation disambiguation is the one deliberate exception,
// exactly as in the reference).
import {
  Adduct,
  Atom,
  Bond,
  BondKind,
  BracketKind,
  Calculation,
  CalculationProperty,
  Cell,
  Crystal,
  Electron,
  ElectronConfiguration,
  EmbeddedMath,
  Formula,
  Group,
  HalfCell,
  Identifier,
  Mechanism,
  MechanismFlow,
  MechanismStep,
  Molecule,
  MoleculeFormula,
  MoleculeLabel,
  MoleculeMeta,
  MoleculeProperty,
  Name,
  Node,
  ArrowKind,
  Reaction,
  ReactionCascade,
  ReactionConditions,
  ReactionTerm,
  Spectrum,
  SpectrumPeak,
  StateKind,
  STATES,
  PhaseKind,
  PHASE_TOKENS,
  StereoKind,
  Text,
  ZMatrix,
  ZRow,
} from "./model.js";
import { ParseError } from "./errors.js";
import { parseFormulaCaptures, PargSyntaxError } from "./parg/engine.js";
import { parseSmiles } from "./smiles.js";

// -- capture shapes (what the grammar returns) -------------------------

interface AtomCapture {
  kind: "atom";
  element: string;
  isotope: string | null;
  atomicNumber?: string | null;
  subscript?: string;
  superscript?: string;
  lonePairs?: string;
  radicalElectrons?: string;
  ringClosures?: string;
  x2?: string;
  y2?: string;
  z2?: string;
  atomParity?: string;
  chirality?: string;
  spinMultiplicity?: string;
  atomTitle?: string;
  xFract?: string;
  yFract?: string;
  zFract?: string;
  atomMap?: string;
}
interface BondCapture {
  kind: "bond";
  bondKind: BondKind;
  direction?: "up" | "down";
}
interface GroupCapture {
  kind: "group";
  open: string;
  nodes: unknown[];
  multiplicity?: string;
}
interface MoleculeCapture {
  kind: "molecule";
  stereo?: string;
  coefficient?: string;
  state?: string;
  phase?: string;
  units: (AtomCapture | BondCapture | GroupCapture)[];
}
interface AnnotatedCapture {
  kind: "annotated";
  molecule: MoleculeCapture;
  annotations: { metaKey?: string; metaValue?: string; annType?: string; annValue?: string }[];
}
interface StructureRefCapture {
  kind: "structure-ref";
  refType: string;
  refValue: string;
}
interface ElectronCapture {
  kind: "electron";
  coefficient?: string;
  charge?: string;
}
type TermCapture = MoleculeCapture | ElectronCapture;
interface CellCapture {
  kind: "cell";
  left: MoleculeCapture[];
  right: MoleculeCapture[];
}
interface ReactionCapture {
  kind: "reaction";
  reactants: TermCapture[];
  arrow: { kind: string; above?: string; below?: string };
  products: TermCapture[];
}
interface CascadeCapture {
  kind: "cascade";
  first: ReactionCapture;
  tail: { arrow: { kind: string; above?: string | null; below?: string | null }; products: TermCapture[] }[];
}
export interface FormulaCapture {
  kind: "formula";
  nodes: unknown[];
}
interface SimpleCapture {
  kind: "text" | "math";
  content?: string;
  source?: string;
}
type RawCapture = {
  kind: "crystal" | "spectrum" | "calculation" | "zmatrix" | "mechanism" | "electron-config";
  [key: string]: unknown;
};

// -- entry point --------------------------------------------------------

export function buildFormula(capture: FormulaCapture): Formula {
  return new Formula(capture.nodes.map((node) => buildNode(node as never)));
}

function buildNode(capture: unknown): Node {
  const c = capture as { kind: string } & Record<string, unknown>;
  switch (c.kind) {
    case "formula":
      return buildFormula(c as never);
    case "atom":
      return AtomBuilder.build(c as never as AtomCapture);
    case "bond":
      return new Bond(
        (c as never as BondCapture).bondKind,
        (c as never as BondCapture).direction as "up" | "down" | undefined,
      );
    case "group":
      return buildGroup(c as never as GroupCapture);
    case "molecule":
      return buildMolecule(c as never as MoleculeCapture);
    case "adduct":
      return buildAdduct(c as never as AdductCapture);
    case "electron":
      return buildElectron(c as never as ElectronCapture);
    case "cell":
      return buildCell(c as never as CellCapture);
    case "annotated":
      return buildAnnotated(c as never as AnnotatedCapture);
    case "structure-ref":
      return buildStructureReference(c as never as StructureRefCapture);
    case "reaction":
      return buildReaction(
        (c as never as ReactionCapture).reactants,
        (c as never as ReactionCapture).arrow,
        (c as never as ReactionCapture).products,
      );
    case "cascade":
      return buildCascade(c as never as CascadeCapture);
    case "electron-config":
      return new ElectronConfiguration((c.pairs as [string, string][]) ?? []);
    case "math":
      return new EmbeddedMath((c as never as SimpleCapture).source ?? "");
    case "text":
      return new Text((c as never as SimpleCapture).content ?? "");
    case "crystal":
      return buildCrystal(c as never as RawCapture);
    case "spectrum":
      return buildSpectrum(c as never as RawCapture);
    case "calculation":
      return buildCalculation(c as never as RawCapture);
    case "zmatrix":
      return buildZMatrix(c as never as RawCapture);
    case "mechanism":
      return buildMechanism(c as never as RawCapture);
    default:
      throw new ParseError(`unknown capture kind: ${String(c.kind)}`);
  }
}

// -- atoms ---------------------------------------------------------------

class AtomBuilder {
  static build(c: AtomCapture): Atom {
    const superscript = stripMarker(c.superscript);
    const charge = AtomBuilder.detectCharge(superscript);
    const oxidation = AtomBuilder.detectOxidationState(superscript);
    return new Atom(
      c.element,
      stripMarker(c.isotope),
      stripMarker(c.atomicNumber),
      stripMarker(c.subscript, "_"),
      charge || oxidation ? undefined : superscript,
      charge,
      oxidation,
      lewisCount(c.lonePairs),
      lewisCount(c.radicalElectrons),
      nonEmpty(c.ringClosures),
      undefined,
      undefined,
      floatOrNil(c.x2),
      floatOrNil(c.y2),
      floatOrNil(c.z2),
      nilToUndefined(c.atomParity),
      nilToUndefined(c.chirality),
      nilToUndefined(c.spinMultiplicity),
      nilToUndefined(c.atomTitle),
      floatOrNil(c.xFract),
      floatOrNil(c.yFract),
      floatOrNil(c.zFract),
      nilToUndefined(c.atomMap),
    );
  }

  // Exactly one of { charge, oxidationState, superscript } is set —
  // they are mutually exclusive views of the superscript position.
  // Sign-first charges are canonicalised to number-then-sign ("+2" ->
  // "2+"), matching the reference canonicaliser.
  private static detectCharge(s: string | undefined): string | undefined {
    if (!s) return undefined;
    const digitsThenSign = /^(\d*)([+-])$/.exec(s);
    if (digitsThenSign) {
      return digitsThenSign[1] === "" ? digitsThenSign[2] : digitsThenSign[1] + digitsThenSign[2];
    }
    const signThenDigits = /^([+-])(\d*)$/.exec(s);
    if (signThenDigits) {
      return signThenDigits[2] === "" ? signThenDigits[1] : signThenDigits[2] + signThenDigits[1];
    }
    return undefined;
  }

  private static detectOxidationState(s: string | undefined): string | undefined {
    if (!s) return undefined;
    return /^\(([IVXLCDM]+)\)$/.exec(s)?.[1];
  }
}

// Strip leading marker chars (`^` or `_`) from a captured value.
function stripMarker(value: string | undefined | null, marker?: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  let s = value;
  if (marker && s.startsWith(marker)) s = s.slice(1);
  if (s.startsWith("^") || s.startsWith("_")) s = s.slice(1);
  return s === "" ? undefined : s;
}

function lewisCount(value: string | undefined): number | undefined {
  if (value === undefined || value === null) return undefined;
  return value.length > 0 ? value.length : undefined;
}

function floatOrNil(value: string | undefined): number | undefined {
  return value === undefined || value === null ? undefined : Number(value);
}

function nonEmpty(s: string | undefined | null): string | undefined {
  return s && s.length > 0 ? s : undefined;
}

// The capture layer uses null (not undefined) for absent optionals;
// the model speaks undefined.
function nilToUndefined<T>(v: T | null | undefined): T | undefined {
  return v ?? undefined;
}

// -- molecules and groups --------------------------------------------------

const STATE_MAP: Record<string, StateKind> = STATES;

const STEREO_MAP: Record<string, StereoKind> = {
  R: "R",
  S: "S",
  E: "E",
  Z: "Z",
  a: "alpha",
  alpha: "alpha",
  "α": "alpha",
  b: "beta",
  beta: "beta",
  "β": "beta",
};

interface AdductCapture {
  kind: "adduct";
  molecule: MoleculeCapture;
  components: { dot?: string; molecule: MoleculeCapture }[];
}

function buildAdduct(c: AdductCapture): Adduct {
  return new Adduct([
    buildMolecule(c.molecule),
    ...c.components.map((component) => buildMolecule(component.molecule)),
  ]);
}

// The free electron (grammar v0.12.0): `e^-` / `e^+`, optionally
// coefficiented (`2e^-`).
function buildElectron(c: ElectronCapture): Electron {
  return new Electron(
    nilToUndefined(c.coefficient),
    c.charge === "+" ? "+" : "-",
  );
}

// A reaction term: a molecule or a free electron.
function buildTerm(c: TermCapture): ReactionTerm {
  return c.kind === "electron" ? buildElectron(c) : buildMolecule(c);
}

// The electrochemical cell: two half-cells of `|`-separated species.
function buildCell(c: CellCapture): Cell {
  return new Cell(
    new HalfCell(c.left.map((m) => buildMolecule(m))),
    new HalfCell(c.right.map((m) => buildMolecule(m))),
  );
}

function buildMolecule(c: MoleculeCapture): Molecule {
  return new Molecule(
    c.units.map((unit) => buildNode(unit) as Node),
    nilToUndefined(c.coefficient),
    c.stereo ? STEREO_MAP[c.stereo] : undefined,
    c.state ? STATE_MAP[c.state] : undefined,
    c.phase ? PHASE_TOKENS[c.phase] : undefined,
  );
}

function buildAnnotated(c: AnnotatedCapture): Molecule {
  const molecule = buildMolecule(c.molecule);
  for (const ann of c.annotations) applyAnnotation(molecule, ann);
  return molecule;
}

// The standalone structure reference (grammar v0.6.0, asciichem-rs#45):
// `@smiles("...")` standing alone is an ingest edge — the annotation
// carries the structure in, the model is the molecule this runtime's
// own SMILES reader produces. The attached form
// (`molecule @smiles(...)`) never reaches here: there the value rides
// applyAnnotation as the identifier annotation it has always been.
function buildStructureReference(c: StructureRefCapture): Node {
  if (c.refType !== "smiles") {
    throw new ParseError(
      `the structure reference carries no ${c.refType} source yet (v1 carries smiles)`,
    );
  }
  const formula = parseSmiles(c.refValue);
  if (formula.nodes.length !== 1) {
    throw new ParseError(
      "the structure reference carries one connected structure (write dot-disconnected components as separate references)",
    );
  }
  return formula.nodes[0];
}

const IDENTIFIER_TYPES = new Set(["inchi", "smiles", "cas", "iupac", "cid", "chebi"]);

function applyAnnotation(
  molecule: Molecule,
  ann: { metaKey?: string; metaValue?: string; annType?: string; annValue?: string },
): void {
  if (ann.metaKey !== undefined) {
    molecule.metadata.push(new MoleculeMeta(ann.metaKey, ann.metaValue ?? ""));
    return;
  }
  const type = ann.annType ?? "";
  const value = ann.annValue ?? "";
  if (type === "name") {
    molecule.names.push(new Name(value));
  } else if (type === "title") {
    molecule.title = value;
  } else if (type === "formula") {
    molecule.formulas.push(new MoleculeFormula(value));
  } else if (type === "label") {
    molecule.labels.push(new MoleculeLabel(value));
  } else if (IDENTIFIER_TYPES.has(type)) {
    molecule.identifiers.push(new Identifier(value, type));
  } else {
    molecule.properties.push(new MoleculeProperty(type, value));
  }
}

const BRACKET_BY_CHAR: Record<string, BracketKind> = {
  "(": "paren",
  "[": "square",
  "{": "brace",
};

function buildGroup(c: GroupCapture): Group {
  return new Group(
    c.nodes.map((node) => buildNode(node) as Node),
    nilToUndefined(c.multiplicity),
    BRACKET_BY_CHAR[c.open] ?? "paren",
  );
}

// -- reactions ---------------------------------------------------------------

const ARROW_BY_TOKEN: Record<string, ArrowKind> = {
  "<=>+": "donation",
  "<=>-": "removal",
  "<=>": "equilibrium",
  "<->": "resonance",
  "->": "forward",
  "<-": "reverse",
};

function buildReaction(
  reactants: TermCapture[],
  arrow: { kind: string; above?: string | null; below?: string | null },
  products: TermCapture[],
): Reaction {
  const above = nilToUndefined(arrow.above);
  const below = nilToUndefined(arrow.below);
  const conditions = above || below ? new ReactionConditions(above, below) : undefined;
  return new Reaction(
    reactants.map((m) => buildTerm(m)),
    products.map((m) => buildTerm(m)),
    ARROW_BY_TOKEN[arrow.kind] ?? "forward",
    conditions,
  );
}

function buildCascade(c: CascadeCapture): ReactionCascade {
  const steps: Reaction[] = [buildReaction(c.first.reactants, c.first.arrow, c.first.products)];
  for (const leg of c.tail) {
    const previousProducts = steps[steps.length - 1].products;
    steps.push(
      new Reaction(
        previousProducts,
        leg.products.map((m) => buildTerm(m)),
        ARROW_BY_TOKEN[leg.arrow.kind] ?? "forward",
        nilToUndefined(leg.arrow.above) || nilToUndefined(leg.arrow.below)
          ? new ReactionConditions(
              nilToUndefined(leg.arrow.above),
              nilToUndefined(leg.arrow.below),
            )
          : undefined,
      ),
    );
  }
  return new ReactionCascade(steps);
}

// -- beyond-formulas builders (parse raw body strings) -------------------

// The parameter map: pairs trimmed, split at the FIRST `=` (the value
// keeps any further `=`), keys trimmed, empty keys skipped. A pair
// without `=` keeps an undefined value (the reference's nil), while
// `k=` keeps the empty string.
function parseParams(str: string | undefined): Record<string, string | undefined> {
  const params: Record<string, string | undefined> = {};
  if (!str) return params;
  for (const raw of str.split(",")) {
    const pair = raw.trim();
    const eq = pair.indexOf("=");
    const key = (eq === -1 ? pair : pair.slice(0, eq)).trim();
    if (!key) continue;
    params[key] = eq === -1 ? undefined : pair.slice(eq + 1).trim();
  }
  return params;
}

function trimmed(s: string | null | undefined): string | undefined {
  const t = s?.trim();
  return t !== undefined && t.length > 0 ? t : undefined;
}

function buildCrystal(c: RawCapture): Crystal {
  const params = parseParams(c.params as string | undefined);
  const atoms = parseCrystalAtoms(c.body as string | undefined);
  // The cell parameters keep the authored strings (the RS
  // authoritative model keeps the raw captures; the wire cast is the
  // wire layer's job). An empty value (`a=`) stays as "", an absent
  // pair is undefined.
  return new Crystal(
    trimmed(c.name as string | undefined),
    params["a"],
    params["b"],
    params["c"],
    params["alpha"],
    params["beta"],
    params["gamma"],
    params["sg"],
    atoms,
  );
}

function parseCrystalAtoms(body: string | undefined): Atom[] {
  const source = body?.trim();
  if (!source) return [];
  let captures;
  try {
    captures = parseFormulaCaptures(source);
  } catch (error) {
    if (error instanceof PargSyntaxError) {
      throw new ParseError(error.message, error.location);
    }
    throw error;
  }
  const formula = buildFormula(captures);
  const atoms: Atom[] = [];
  for (const node of formula.nodes) {
    if (node instanceof Molecule) {
      for (const child of node.nodes) if (child instanceof Atom) atoms.push(child);
    }
  }
  return atoms;
}

function buildSpectrum(c: RawCapture): Spectrum {
  const body = c.body as string | undefined;
  const peaks: SpectrumPeak[] = [];
  if (body) {
    validateColonLines(body, "spectrum peak");
    for (let line of body.split("\n")) {
      line = line.trim();
      if (!line) continue;
      peaks.push(parsePeak(line));
    }
  }
  // Spectrum params keep the authored key even without a value; a
  // pair without `=` reads as the empty string (the reference's nil
  // renders `k=`).
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(parseParams(c.params as string | undefined))) {
    params[key] = value ?? "";
  }
  return new Spectrum(trimmed(c.type as string | undefined), params, peaks);
}

function parsePeak(line: string): SpectrumPeak {
  let assignment: string | undefined;
  const quoted = /"([^"]*)"/.exec(line);
  if (quoted) {
    assignment = quoted[1];
    line = line.replace(/"[^"]*"/, "").trim();
  }
  // The reference splits the remaining line at its first `:`; when the
  // quoted assignment consumed the only colon, the whole remainder is
  // the position and there is no intensity
  // (`spectrum[ir]{3300": 100 "O-H}` -> position `3300O-H`).
  const sep = line.indexOf(":");
  const position = sep === -1 ? line : line.slice(0, sep);
  const restText = sep === -1 ? "" : line.slice(sep + 1).trim();
  const tokens = restText === "" ? [] : restText.split(/\s+/);
  return new SpectrumPeak(position.trim(), tokens[0], tokens[1], assignment);
}

function buildCalculation(c: RawCapture): Calculation {
  const params = trimmed(c.params as string | undefined);
  let method: string | undefined;
  let basis: string | undefined;
  if (params) {
    // Split at the FIRST `/`: the basis keeps any further `/`, and an
    // empty side stays as "" (the reference's `calc(/)`).
    const slash = params.indexOf("/");
    if (slash === -1) {
      method = params.trim();
    } else {
      method = params.slice(0, slash).trim();
      basis = params.slice(slash + 1).trim();
    }
  }
  const body = c.body as string | undefined;
  const properties: CalculationProperty[] = [];
  if (body) {
    validateColonLines(body, "calculation property");
    for (let line of body.split("\n")) {
      line = line.trim();
      if (!line) continue;
      const [key, rest] = splitOnce(line, ":");
      if (rest === undefined) continue;
      const tokens = rest.trim() === "" ? [] : rest.trim().split(/\s+/);
      properties.push(new CalculationProperty(key!.trim(), tokens[0] ?? "", tokens[1]));
    }
  }
  return new Calculation(method, basis, properties);
}

function buildZMatrix(c: RawCapture): ZMatrix {
  const body = c.body as string | undefined;
  const rows: ZRow[] = [];
  if (body) {
    for (let line of body.split("\n")) {
      line = line.trim();
      if (!line) continue;
      const t = line.split(/\s+/);
      rows.push(new ZRow(t[0], t[1], t[2], t[3], t[4], t[5], t[6]));
    }
  }
  return new ZMatrix(rows);
}

function buildMechanism(c: RawCapture): Mechanism {
  const body = (c.body as string | undefined)?.trim();
  const steps: MechanismStep[] = [];
  const spectators: string[] = [];
  if (body) {
    validateColonLines(body, "mechanism entry");
    for (let line of body.split("\n")) {
      line = line.trim();
      if (!line) continue;
      const [key, value] = splitOnce(line, ":");
      if (value === undefined) continue;
      const label = key!.trim();
      if (label === "spectator") {
        for (const token of value.trim().split(/\s+/)) {
          if (token) spectators.push(token);
        }
      } else {
        const { reaction, flows } = splitMechanismStep(label, value.trim());
        steps.push(new MechanismStep(label, reaction, flows));
      }
    }
  }
  return new Mechanism(steps, spectators);
}

// A step value is its reaction, optionally followed by
// `| flow: SOURCE > TARGET` clauses (semicolon-separated). Unknown
// clause kinds are rejected, never dropped. Trailing empty clauses
// (`A |`) drop like Ruby's String#split; an interior empty clause is
// rejected as unknown.
function splitMechanismStep(
  label: string,
  value: string,
): { reaction: string; flows: MechanismFlow[] } {
  const raw = value.split("|");
  while (raw.length > 0 && raw[raw.length - 1] === "") raw.pop();
  const parts = raw.map((part) => part.trim());
  const reaction = parts[0] ?? "";
  const clauses = parts.slice(1);
  const flows: MechanismFlow[] = [];
  for (const clause of clauses) {
    const colon = clause.indexOf(":");
    const kind = colon >= 0 ? clause.slice(0, colon).trim() : "";
    if (kind !== "flow" || colon < 0) {
      throw new ParseError(
        `mechanism step ${JSON.stringify(label)} has an unknown clause: ${JSON.stringify(clause)} ` +
          '(supported: "flow: SOURCE > TARGET")',
      );
    }
    for (const arrow of clause.slice(colon + 1).split(";")) {
      const trimmed = arrow.trim();
      if (!trimmed) continue;
      const gt = trimmed.indexOf(">");
      const source = gt >= 0 ? trimmed.slice(0, gt).trim() : "";
      const target = gt >= 0 ? trimmed.slice(gt + 1).trim() : "";
      if (!source || !target) {
        throw new ParseError(
          `mechanism step ${JSON.stringify(label)} has a malformed flow: ${JSON.stringify(trimmed)} ` +
            '(expected "SOURCE > TARGET")',
        );
      }
      const [sourceText, sourceMap] = parseFlowEndpoint(source);
      const [targetText, targetMap] = parseFlowEndpoint(target);
      flows.push(new MechanismFlow(sourceText, targetText, sourceMap, targetMap));
    }
  }
  return { reaction, flows };
}

// `:N` is an atom-map reference (digit string); any other endpoint
// stays verbatim text with no map.
function parseFlowEndpoint(text: string): [string, string | undefined] {
  const match = /^:(\d+)$/.exec(text);
  return match ? [`:${match[1]}`, match[1]] : [text, undefined];
}

function validateColonLines(body: string, what: string): void {
  body.split("\n").forEach((raw, idx) => {
    const line = raw.trim();
    if (!line || line.includes(":")) return;
    throw new ParseError(`${what} on line ${idx + 1} is missing ':' separator: ${JSON.stringify(line)}`);
  });
}

function splitOnce(s: string, sep: string): [string | undefined, string | undefined] {
  const i = s.indexOf(sep);
  return i === -1 ? [undefined, undefined] : [s.slice(0, i), s.slice(i + 1)];
}
