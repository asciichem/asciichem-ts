// Model -> canonical wire JSON (asciichem-model v1). Field-for-field
// mirror of the reference WireAdapter emission, including its
// fuzz-junk guards: non-digit subscript/isotope/coefficient values
// are omitted rather than emitted (the model keeps them; the wire
// contract does not carry them).
import {
  Adduct,
  Atom,
  Bond,
  Calculation,
  Cell,
  Crystal,
  Electron,
  ElectronConfiguration,
  EmbeddedMath,
  Formula,
  Group,
  HalfCell,
  Mechanism,
  Molecule,
  Name,
  NucleicAcid,
  Node,
  Peptide,
  Polymer,
  PolymerBlock,
  Reaction,
  ReactionCascade,
  Spectrum,
  Text,
  ZMatrix,
  Visitor,
  registerRenderer,
} from "../model.js";
import { parseText } from "../parser.js";
import { ParseError } from "../errors.js";
import type {
  Atom as WireAtom,
  Bond as WireBond,
  Calculation as WireCalculation,
  Cell as WireCell,
  Crystal as WireCrystal,
  Electron as WireElectron,
  ElectronConfiguration as WireElectronConfiguration,
  EmbeddedMath as WireEmbeddedMath,
  Formula as WireFormula,
  Group as WireGroup,
  Identifier as WireIdentifier,
  Mechanism as WireMechanism,
  Molecule as WireMolecule,
  Name as WireName,
  NucleicAcid as WireNucleicAcid,
  Peptide as WirePeptide,
  Polymer as WirePolymer,
  Reaction as WireReaction,
  ReactionCascade as WireReactionCascade,
  Spectrum as WireSpectrum,
  Text as WireText,
  WireNode,
  ZMatrix as WireZMatrix,
} from "./types.js";

// Wire types declare readonly fields; emitters build them incrementally.
type Writable<T> = { -readonly [K in keyof T]: T[K] };

const digitsOrNil = (s: string | undefined): string | undefined =>
  s !== undefined && /^\d+$/.test(s) ? s : undefined;

class ToWireVisitor implements Visitor<WireNode> {
  visitFormula(node: Formula): WireNode {
    const wire: Writable<WireFormula> = {
      type: "formula",
      nodes: node.nodes.map((n) => n.toModelJSON()) as WireFormula["nodes"],
    };
    return wire;
  }

  visitAtom(node: Atom): WireNode {
    const wire: Writable<WireAtom> = { type: "atom", element: node.element };
    if (node.isotope !== undefined) wire.isotope = digitsOrNil(node.isotope);
    if (node.atomicNumber !== undefined) wire.atomicNumber = digitsOrNil(node.atomicNumber);
    if (node.charge !== undefined) wire.charge = node.charge;
    if (node.subscript !== undefined) wire.subscript = digitsOrNil(node.subscript);
    if (node.oxidationState !== undefined) wire.oxidationState = node.oxidationState;
    if (node.lonePairs !== undefined) wire.lonePairs = node.lonePairs;
    if (node.radicalElectrons !== undefined) wire.radicalElectrons = node.radicalElectrons;
    if (node.ringClosures !== undefined) wire.ringClosures = digitsOrNil(node.ringClosures);
    if (node.aromatic !== undefined) wire.aromatic = node.aromatic;
    if (node.hydrogens !== undefined) wire.hydrogens = node.hydrogens;
    if (node.chirality !== undefined) wire.chirality = node.chirality as "TH1" | "TH2";
    if (node.atomMap !== undefined) wire.atomMap = digitsOrNil(node.atomMap);
    return wire;
  }

  visitBond(node: Bond): WireNode {
    // kind is always emitted: the reference implementation does, and
    // the differential gate compares wire forms byte-wise.
    const wire: Writable<WireBond> = { type: "bond", kind: node.kind };
    if (node.direction !== undefined) wire.direction = node.direction;
    return wire;
  }

  visitGroup(node: Group): WireNode {
    const wire: Writable<WireGroup> = {
      type: "group",
      nodes: node.nodes.map((n) => n.toModelJSON()) as WireGroup["nodes"],
    };
    if (node.multiplicity !== undefined) wire.multiplicity = digitsOrNil(node.multiplicity);
    if (node.bracket !== "paren") wire.bracket = node.bracket;
    return wire;
  }

  visitAdduct(node: Adduct): WireNode {
    const wire = {
      type: "adduct" as const,
      components: node.components.map((c) => c.toModelJSON()) as unknown as Adduct["components"],
    };
    return wire as unknown as WireNode;
  }

  visitElectron(node: Electron): WireNode {
    const wire = { type: "electron" } as Writable<WireElectron>;
    if (node.coefficient !== undefined) wire.coefficient = digitsOrNil(node.coefficient);
    wire.charge = node.charge;
    return wire;
  }

  visitHalfCell(_node: HalfCell): WireNode {
    throw new ParseError("half-cell is not a wire node (cell carries its species arrays)");
  }

  visitCell(node: Cell): WireNode {
    const wire: Writable<WireCell> = {
      type: "cell",
      left: node.left.species.map((m) => m.toModelJSON() as WireMolecule),
      right: node.right.species.map((m) => m.toModelJSON() as WireMolecule),
    };
    return wire;
  }

  visitMolecule(node: Molecule): WireNode {
    const wire: Writable<WireMolecule> = {
      type: "molecule",
      nodes: node.nodes.map((n) => n.toModelJSON()) as WireMolecule["nodes"],
    };
    if (node.coefficient !== undefined) wire.coefficient = digitsOrNil(node.coefficient);
    if (node.stereo !== undefined) wire.stereo = node.stereo;
    if (node.state !== undefined) wire.state = node.state;
    if (node.phase !== undefined) wire.phase = node.phase;
    if (node.identifiers.length > 0) {
      wire.identifiers = node.identifiers.map((i) => {
        const w: Writable<WireIdentifier> = {
          type: "identifier",
          value: i.value,
          convention: i.convention as WireIdentifier["convention"],
        };
        if (i.dictRef !== undefined) w.dictRef = i.dictRef;
        return w;
      });
    }
    return wire;
  }

  visitName(node: Name): WireNode {
    const wire: Writable<WireName> = { type: "name", content: node.content };
    if (node.convention !== undefined) wire.convention = node.convention;
    if (node.dictRef !== undefined) wire.dictRef = node.dictRef;
    return wire;
  }

  visitReaction(node: Reaction): WireNode {
    const wire: Writable<WireReaction> = {
      type: "reaction",
      reactants: node.reactants.map((m) => m.toModelJSON()) as unknown as WireReaction["reactants"],
      products: node.products.map((m) => m.toModelJSON()) as unknown as WireReaction["products"],
    };
    if (node.arrow !== "forward") wire.arrow = node.arrow;
    if (node.conditions && (node.conditions.above || node.conditions.below)) {
      wire.conditions = {
        ...(node.conditions.above !== undefined ? { above: node.conditions.above } : {}),
        ...(node.conditions.below !== undefined ? { below: node.conditions.below } : {}),
      };
    }
    return wire;
  }

  visitReactionCascade(node: ReactionCascade): WireNode {
    const wire: Writable<WireReactionCascade> = {
      type: "reaction-cascade",
      steps: node.steps.map((s) => s.toModelJSON() as WireReaction),
    };
    return wire;
  }

  visitElectronConfiguration(node: ElectronConfiguration): WireNode {
    const wire: Writable<WireElectronConfiguration> = {
      type: "electron-configuration",
      orbitals: node.orbitals.map(([orbital, occupancy]) => ({
        orbital,
        occupancy: digitsOrNil(occupancy) ?? occupancy,
      })),
    };
    if (node.termSymbol) {
      wire.termSymbol = {};
      if (node.termSymbol.multiplicity !== undefined)
        wire.termSymbol.multiplicity = node.termSymbol.multiplicity;
      if (node.termSymbol.letter !== undefined) wire.termSymbol.letter = node.termSymbol.letter;
      if (node.termSymbol.jValue !== undefined) wire.termSymbol.jValue = node.termSymbol.jValue;
    }
    return wire;
  }

  visitEmbeddedMath(node: EmbeddedMath): WireNode {
    const wire: Writable<WireEmbeddedMath> = { type: "embedded-math", source: node.source };
    return wire;
  }

  visitText(node: Text): WireNode {
    return { type: "text", content: node.content };
  }

  visitCrystal(node: Crystal): WireNode {
    const wire: Writable<WireCrystal> = { type: "crystal" };
    if (node.name !== undefined) wire.name = node.name;
    // The model's authored strings cast to the wire's numbers (the
    // shared v1 crystal schema's `type: number`); a non-numeric
    // capture is a malformed record, not a silent null — the same
    // posture as the reference wire adapter.
    const cell = (value: string | undefined): number | undefined => {
      if (value === undefined) return undefined;
      const trimmed = value.trim();
      const parsed = Number(trimmed);
      if (trimmed === "" || Number.isNaN(parsed)) {
        throw new ParseError(`crystal cell param ${JSON.stringify(value)} is not a number`);
      }
      return parsed;
    };
    const a = cell(node.a);
    if (a !== undefined) wire.a = a;
    const b = cell(node.b);
    if (b !== undefined) wire.b = b;
    const c = cell(node.c);
    if (c !== undefined) wire.c = c;
    const alpha = cell(node.alpha);
    if (alpha !== undefined) wire.alpha = alpha;
    const beta = cell(node.beta);
    if (beta !== undefined) wire.beta = beta;
    const gamma = cell(node.gamma);
    if (gamma !== undefined) wire.gamma = gamma;
    if (node.spacegroup !== undefined) wire.spacegroup = node.spacegroup;
    if (node.atoms.length > 0) {
      wire.atoms = node.atoms.map((atom) => atom.toModelJSON() as WireAtom);
    }
    return wire;
  }

  visitSpectrum(node: Spectrum): WireNode {
    const wire: Writable<WireSpectrum> = { type: "spectrum" };
    if (node.technique !== undefined) wire.technique = node.technique;
    if (Object.keys(node.params).length > 0) {
      wire.params = { ...node.params } as WireSpectrum["params"];
    }
    if (node.peaks.length > 0) {
      wire.peaks = node.peaks.map((p) => {
        const peak: Writable<NonNullable<WireSpectrum["peaks"]>[number]> = {
          position: p.position ?? "",
        };
        if (p.intensity !== undefined) peak.intensity = p.intensity;
        if (p.multiplicity !== undefined) peak.multiplicity = p.multiplicity;
        if (p.assignment !== undefined) peak.assignment = p.assignment;
        return peak;
      });
    }
    return wire;
  }

  visitCalculation(node: Calculation): WireNode {
    const wire: Writable<WireCalculation> = { type: "calculation" };
    if (node.method !== undefined) wire.method = node.method;
    if (node.basis !== undefined) wire.basis = node.basis;
    if (node.properties.length > 0) {
      wire.properties = node.properties.map((p) => ({
        title: p.title,
        value: p.value,
        ...(p.units !== undefined ? { units: p.units } : {}),
      }));
    }
    return wire;
  }

  visitZMatrix(node: ZMatrix): WireNode {
    const wire: Writable<WireZMatrix> = { type: "zmatrix" };
    if (node.rows.length > 0) {
      wire.rows = node.rows.map((r) => ({
        atom: r.atom,
        ...(r.ref1 !== undefined ? { ref1: r.ref1 } : {}),
        ...(r.distance !== undefined ? { distance: r.distance } : {}),
        ...(r.ref2 !== undefined ? { ref2: r.ref2 } : {}),
        ...(r.angle !== undefined ? { angle: r.angle } : {}),
        ...(r.ref3 !== undefined ? { ref3: r.ref3 } : {}),
        ...(r.dihedral !== undefined ? { dihedral: r.dihedral } : {}),
      }));
    }
    return wire;
  }

  visitMechanism(node: Mechanism): WireNode {
    const wire: Writable<WireMechanism> = { type: "mechanism" };
    if (node.steps.length > 0) {
      wire.steps = node.steps.map((s) => {
        const step: Writable<NonNullable<typeof wire.steps>[number]> = {
          label: s.label,
          reaction: wireReactionFromString(s.reaction),
        };
        if (s.flows.length > 0) {
          step.flows = s.flows.map((f) => ({
            source: f.source,
            target: f.target,
            ...(f.sourceMap !== undefined ? { sourceAtomMap: f.sourceMap } : {}),
            ...(f.targetMap !== undefined ? { targetAtomMap: f.targetMap } : {}),
          }));
        }
        return step;
      });
    }
    if (node.spectators.length > 0) {
      wire.spectators = node.spectators.map((s) => wireMoleculeFromString(s));
    }
    return wire;
  }

  // -- polymers and biologics (asciichem-ruby#353) ----------------------

  visitPolymer(node: Polymer): WireNode {
    const params = node.params ?? {};
    const wire: Writable<WirePolymer> = {
      type: "polymer",
      ...(node.name !== undefined ? { name: node.name } : {}),
      ...(Object.keys(params).length > 0
        ? {
            params: Object.fromEntries(
              Object.entries(params).map(([key, value]) => [key, String(value)]),
            ) as WirePolymer["params"],
          }
        : {}),
      blocks: node.blocks.map(polymerBlockToWire),
    };
    return wire;
  }

  visitPolymerBlock(node: PolymerBlock): WireNode {
    // Polymer blocks are never standalone wire nodes; they ride inside
    // the polymer's blocks array.
    return polymerBlockToWire(node) as unknown as WireNode;
  }

  visitPeptide(node: Peptide): WireNode {
    const wire: Writable<WirePeptide> = {
      type: "peptide",
      ...(node.name !== undefined ? { name: node.name } : {}),
      direction: node.direction,
      ...(node.nCap !== undefined ? { N: node.nCap } : {}),
      ...(node.cCap !== undefined ? { C: node.cCap } : {}),
      residues: node.residues.map((residue) => ({
        code: residue.code,
        ...(residue.modification !== undefined ? { modification: residue.modification } : {}),
      })),
    };
    return wire;
  }

  visitNucleicAcid(node: NucleicAcid): WireNode {
    const wire: Writable<WireNucleicAcid> = {
      type: "nucleic-acid",
      ...(node.name !== undefined ? { name: node.name } : {}),
      kind: node.kind,
      direction: node.direction,
      ...(node.nCap !== undefined ? { N: node.nCap } : {}),
      ...(node.cCap !== undefined ? { C: node.cCap } : {}),
      bases: node.bases.map((base) => ({
        code: base.code,
        ...(base.modification !== undefined ? { modification: base.modification } : {}),
      })),
    };
    return wire;
  }
}

function polymerBlockToWire(block: PolymerBlock): WirePolymer["blocks"][number] {
  return {
    ...(block.name !== undefined ? { name: block.name } : {}),
    ...(block.count !== undefined ? { count: block.count } : {}),
    nodes: block.nodes.map((child) => child.toModelJSON()) as unknown as WirePolymer["blocks"][number]["nodes"],
  };
}

// Mechanism bodies hold raw capture strings (round-trip fidelity); the
// wire contract requires real nodes. Re-enter the parser — the same
// pattern the reference uses for crystal bodies.
function wireReactionFromString(source: string): WireReaction {
  const formula = parseToFormula(source);
  const node = formula.nodes[0];
  if (!(node instanceof Reaction) || formula.nodes.length !== 1) {
    throw new ParseError(`mechanism step body is not a reaction: ${JSON.stringify(source)}`);
  }
  return node.toModelJSON() as WireReaction;
}

function wireMoleculeFromString(source: string): WireMolecule {
  const formula = parseToFormula(source);
  const node = formula.nodes[0];
  if (!(node instanceof Molecule) || formula.nodes.length !== 1) {
    throw new ParseError(`mechanism spectator is not a molecule: ${JSON.stringify(source)}`);
  }
  return node.toModelJSON() as WireMolecule;
}

function parseToFormula(source: string): Formula {
  return parseText(source);
}

export function toWireNode(node: Node): WireNode {
  return node.accept(new ToWireVisitor());
}

registerRenderer<WireNode>("wire", toWireNode);
