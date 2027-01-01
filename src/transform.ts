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
  NucleicAcid,
  NucleicBase,
  NucleicDirection,
  NucleicKind,
  Node,
  ArrowKind,
  Peptide,
  PeptideDirection,
  PeptideResidue,
  Polymer,
  PolymerBlock,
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
  kind:
    | "crystal"
    | "spectrum"
    | "calculation"
    | "zmatrix"
    | "mechanism"
    | "electron-config"
    | "polymer"
    | "peptide"
    | "nucleic";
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
    case "polymer":
      return buildPolymer(c as never as RawCapture);
    case "peptide":
      return buildPeptide(c as never as RawCapture);
    case "nucleic":
      return buildNucleic(c as never as RawCapture);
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

// -- polymers and biologics (grammar v0.14.0) ---------------------------

// The Ruby BuilderHelpers#strip_value: nil, an empty array, or an
// empty/whitespace-only string all collapse to undefined.
function stripCaptureValue(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value) && value.length === 0) return undefined;
  const s = String(value).trim();
  return s === "" ? undefined : s;
}

// `key=value` params over a fixed key set (polymers and biologics):
// trimmed, authored order kept, every value required. An unknown key
// is a ParseError — never silently dropped.
function parseNamedParams(
  str: string | undefined,
  kind: string,
  allowed: readonly string[],
): Record<string, string> {
  const params: Record<string, string> = {};
  if (!str) return params;
  for (const pair of str.split(",")) {
    const text = pair.trim();
    if (text === "") continue;
    const eq = text.indexOf("=");
    const key = (eq === -1 ? text : text.slice(0, eq)).trim();
    const value = eq === -1 ? undefined : text.slice(eq + 1);
    if (key === "" || value === undefined) {
      throw new ParseError(`${kind} parameter ${JSON.stringify(text)} must be written as key=value`);
    }
    if (!allowed.includes(key)) {
      throw new ParseError(
        `${kind} parameter ${JSON.stringify(key)} is not supported (allowed: ${allowed.join(", ")})`,
      );
    }
    const trimmedValue = value.trim();
    if (trimmedValue === "") {
      throw new ParseError(`${kind} parameter ${JSON.stringify(key)} has an empty value`);
    }
    params[key] = trimmedValue;
  }
  return params;
}

const POLYMER_ALLOWED_PARAMS = ["n", "head", "tail", "dispersity", "tacticity", "type", "ratio"] as const;
const POLYMER_BLOCK_PATTERN = /^block(?:\[([^\]]*)\])?(?:\(([^)]*)\))?\{([\s\S]*)\}$/;
const POLYMER_BLOCK_SEPARATOR = " . ";

function buildPolymer(c: RawCapture): Polymer {
  const name = stripCaptureValue(c.name);
  const params = parseNamedParams(stripCaptureValue(c.params), "polymer", POLYMER_ALLOWED_PARAMS);
  const body = stripCaptureValue(c.body);
  return new Polymer(name, params, parsePolymerBlocks(body));
}

function parsePolymerBlocks(body: string | undefined): PolymerBlock[] {
  if (body === undefined) {
    throw new ParseError("polymer body is required: give a repeat unit or block[...] list");
  }
  if (body.startsWith("block")) return parsePolymerBlockList(body);
  return [new PolymerBlock(undefined, undefined, repeatUnitNodes(body))];
}

function repeatUnitNodes(body: string): Node[] {
  if (body === "") throw new ParseError("polymer repeat unit is empty");
  let captures;
  try {
    captures = parseFormulaCaptures(body);
  } catch (error) {
    if (error instanceof PargSyntaxError) throw new ParseError(error.message, error.location);
    throw error;
  }
  return buildFormula(captures).nodes;
}

function parsePolymerBlockList(body: string): PolymerBlock[] {
  return splitPolymerBlocks(body).map(parsePolymerBlock);
}

// Split the block list on the ` . ` connective only at brace depth 0,
// so a repeat unit's own braces never split a block.
function splitPolymerBlocks(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  let index = 0;
  while (index < body.length) {
    const char = body[index];
    if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
    } else if (
      depth === 0 &&
      body.slice(index, index + POLYMER_BLOCK_SEPARATOR.length) === POLYMER_BLOCK_SEPARATOR
    ) {
      parts.push(body.slice(start, index).trim());
      index += POLYMER_BLOCK_SEPARATOR.length;
      start = index;
      continue;
    }
    index += 1;
  }
  parts.push(body.slice(start).trim());
  if (parts.some((part) => part === "")) {
    throw new ParseError("polymer block list has an empty block");
  }
  return parts;
}

function parsePolymerBlock(part: string): PolymerBlock {
  const match = POLYMER_BLOCK_PATTERN.exec(part);
  if (!match) {
    throw new ParseError(
      `malformed polymer block ${JSON.stringify(part)} (expected block[NAME](n=COUNT){REPEAT UNIT})`,
    );
  }
  return new PolymerBlock(
    stripCaptureValue(match[1]),
    parsePolymerBlockCount(match[2]),
    repeatUnitNodes(match[3].trim()),
  );
}

// Block params: only `n=<count>` is supported (the linter validates
// the count value); any other key is rejected.
function parsePolymerBlockCount(str: string | undefined): string | undefined {
  const s = stripCaptureValue(str);
  if (s === undefined) return undefined;
  let count: string | undefined;
  for (const [key, value] of Object.entries(parseParams(s))) {
    if (key !== "n") {
      throw new ParseError(`polymer block parameter ${JSON.stringify(key)} is not supported (allowed: n)`);
    }
    if (value === undefined || value === "") {
      throw new ParseError('polymer block parameter "n" has no value');
    }
    count = value;
  }
  return count;
}

const PEPTIDE_ALLOWED_PARAMS = ["direction", "N", "C"] as const;

function buildPeptide(c: RawCapture): Peptide {
  const name = stripCaptureValue(c.name);
  const params = parseNamedParams(stripCaptureValue(c.params), "peptide", PEPTIDE_ALLOWED_PARAMS);
  const rawDirection = params["direction"] ?? Peptide.DEFAULT_DIRECTION;
  if (!(Peptide.DIRECTIONS as readonly string[]).includes(rawDirection)) {
    throw new ParseError(
      `peptide direction ${JSON.stringify(rawDirection)} is not supported ` +
        `(allowed: ${Peptide.DIRECTIONS.join(", ")})`,
    );
  }
  const direction = rawDirection as PeptideDirection;
  return new Peptide(name, direction, params["N"], params["C"], parsePeptideResidues(stripCaptureValue(c.body)));
}

function parsePeptideResidues(str: string | undefined): PeptideResidue[] {
  if (str === undefined) {
    throw new ParseError("peptide body is required: give a residue sequence");
  }
  const tokens = str.split("-").map((raw, index) => {
    const token = raw.trim();
    if (token === "") {
      throw new ParseError(`peptide sequence has an empty residue token (position ${index + 1})`);
    }
    return token;
  });
  const residues: PeptideResidue[] = [];
  let pendingPrefix: string | undefined;
  for (let index = 0; index < tokens.length; index += 1) {
    pendingPrefix = consumePeptideToken(tokens[index], tokens[index + 1], residues, pendingPrefix);
  }
  if (pendingPrefix !== undefined) {
    throw new ParseError(`peptide residue modifier ${JSON.stringify(pendingPrefix)} has no residue`);
  }
  if (residues.length === 0) throw new ParseError("peptide sequence is empty");
  return residues;
}

// A one-letter residue token maps to its canonical three-letter code.
// `D` and `L` double as prefix modifiers, so they are resolved in
// consumePeptideToken before reaching this lookup.
function peptideResidueCode(token: string | undefined): string | undefined {
  if (token === undefined) return undefined;
  if (Peptide.RESIDUE_CODES.includes(token)) return token;
  if (Object.prototype.hasOwnProperty.call(Peptide.ONE_LETTER_CODES, token)) {
    return Peptide.ONE_LETTER_CODES[token];
  }
  return undefined;
}

// One-letter `D` and `L` are both amino-acid codes (Asp, Leu) and
// prefix modifiers. A modifier reading wins only when the next token is
// a three-letter residue token (`D-Ala`) or another prefix modifier
// (`D-Ac-Ala`), preserving the existing modifier syntax; before a
// one-letter residue token (or at the end) the token is the one-letter
// residue, so one-letter sequences may use D and L freely (`D-A-G` is
// Asp-Ala-Gly).
function peptidePrefixModifierToken(token: string, nextToken: string | undefined): boolean {
  if (!Peptide.PREFIX_MODIFIERS.includes(token)) return false;
  if (!Object.prototype.hasOwnProperty.call(Peptide.ONE_LETTER_CODES, token)) return true;
  return (
    (nextToken !== undefined && Peptide.RESIDUE_CODES.includes(nextToken)) ||
    (nextToken !== undefined && Peptide.PREFIX_MODIFIERS.includes(nextToken))
  );
}

function consumePeptideToken(
  token: string,
  nextToken: string | undefined,
  residues: PeptideResidue[],
  pendingPrefix: string | undefined,
): string | undefined {
  if (pendingPrefix !== undefined) {
    const code = peptideResidueCode(token);
    if (code !== undefined) {
      residues.push(new PeptideResidue(code, pendingPrefix));
      return undefined;
    }
    if (Peptide.PREFIX_MODIFIERS.includes(token)) {
      throw new ParseError(
        `peptide residue modifier ${JSON.stringify(pendingPrefix)} ` +
          `has no residue before ${JSON.stringify(token)}`,
      );
    }
    if (Peptide.SUFFIX_MODIFIERS.includes(token)) {
      attachPeptideSuffix(residues, token);
      return pendingPrefix;
    }
    throw unknownPeptideResidue(token);
  }
  if (peptidePrefixModifierToken(token, nextToken)) return token;
  const code = peptideResidueCode(token);
  if (code !== undefined) {
    residues.push(new PeptideResidue(code));
    return undefined;
  }
  if (Peptide.SUFFIX_MODIFIERS.includes(token)) {
    attachPeptideSuffix(residues, token);
    return undefined;
  }
  throw unknownPeptideResidue(token);
}

function unknownPeptideResidue(token: string): ParseError {
  return new ParseError(
    `unknown peptide residue ${JSON.stringify(token)} ` +
      "(expected a three-letter IUPAC code such as Ala, Gly, Ser, " +
      "a one-letter code such as A, G, S, " +
      `or a modifier ${[...Peptide.PREFIX_MODIFIERS, ...Peptide.SUFFIX_MODIFIERS].join(", ")})`,
  );
}

function attachPeptideSuffix(residues: PeptideResidue[], token: string): void {
  const previous = residues[residues.length - 1];
  if (previous === undefined) {
    throw new ParseError(`peptide suffix modifier ${JSON.stringify(token)} has no preceding residue`);
  }
  if (previous.modification !== undefined) {
    throw new ParseError(
      `peptide residue ${previous.code} already carries modification ` +
        `${JSON.stringify(previous.modification)}; cannot also attach suffix ${JSON.stringify(token)}`,
    );
  }
  previous.modification = token;
}

const NUCLEIC_ALLOWED_PARAMS = ["direction", "N", "C"] as const;
const NUCLEIC_TOKEN_PATTERN = /^([ACGTU])(?:\(([^()]+)\))?$/;

function buildNucleic(c: RawCapture): NucleicAcid {
  const name = stripCaptureValue(c.name);
  const params = parseNamedParams(stripCaptureValue(c.params), "nucleic", NUCLEIC_ALLOWED_PARAMS);
  const rawDirection = params["direction"] ?? NucleicAcid.DEFAULT_DIRECTION;
  if (!(NucleicAcid.DIRECTIONS as readonly string[]).includes(rawDirection)) {
    throw new ParseError(
      `nucleic direction ${JSON.stringify(rawDirection)} is not supported ` +
        `(allowed: ${NucleicAcid.DIRECTIONS.join(", ")})`,
    );
  }
  const direction = rawDirection as NucleicDirection;
  const bases = parseNucleicBases(stripCaptureValue(c.body));
  const kind = NucleicAcid.inferKind(name, bases.map((base) => base.code));
  validateNucleicBases(bases, kind, name);
  return new NucleicAcid(name, kind, direction, params["N"], params["C"], bases);
}

function parseNucleicBases(str: string | undefined): NucleicBase[] {
  if (str === undefined) {
    throw new ParseError("nucleic body is required: give a base sequence");
  }
  const bases = str.split("-").map((raw, index) => parseNucleicBase(raw.trim(), index));
  if (bases.length === 0) throw new ParseError("nucleic acid sequence is empty");
  return bases;
}

function parseNucleicBase(token: string, index: number): NucleicBase {
  if (token === "") {
    throw new ParseError(`nucleic acid sequence has an empty base token (position ${index + 1})`);
  }
  const match = NUCLEIC_TOKEN_PATTERN.exec(token);
  if (!match) {
    throw new ParseError(
      `invalid nucleic acid base token ${JSON.stringify(token)} ` +
        "(expected A, C, G, T or U, optionally with a modification such as C(m6A))",
    );
  }
  let modification: string | undefined = match[2]?.trim();
  if (modification === "") modification = undefined;
  return new NucleicBase(match[1], modification);
}

function validateNucleicBases(bases: NucleicBase[], kind: NucleicKind, name: string | undefined): void {
  for (const base of bases) {
    if (NucleicAcid.baseAllowed(kind, base.code)) continue;
    const allowed = NucleicAcid.BASES[kind].join(", ");
    const label = name !== undefined ? `nucleic[${name}]` : "nucleic";
    if (base.code === NucleicAcid.OTHER_BASE[kind]) {
      throw new ParseError(
        `${label} does not accept base ${base.code} (mixed alphabets: ${kind} accepts ${allowed})`,
      );
    }
    throw new ParseError(`${label} has invalid base ${JSON.stringify(base.code)} (allowed: ${allowed})`);
  }
}
