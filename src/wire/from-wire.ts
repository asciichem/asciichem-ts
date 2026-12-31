// Canonical wire JSON -> semantic model. Ingests the lossless core
// set (the same set the reference WireAdapter ingests); beyond-core
// node types are rejected explicitly rather than silently dropped.
import {
  Atom,
  Bond,
  BondKind,
  BracketKind,
  Cell,
  Crystal,
  Electron,
  ElectronConfiguration,
  EmbeddedMath,
  Formula,
  Group,
  HalfCell,
  Identifier,
  Adduct, Molecule,
  ArrowKind,
  Reaction,
  ReactionCascade,
  ReactionTerm,
  Mechanism,
  MechanismFlow,
  MechanismStep,
  NucleicAcid,
  NucleicBase,
  NucleicDirection,
  NucleicKind,
  Peptide,
  PeptideDirection,
  PeptideResidue,
  Polymer,
  PolymerBlock,
  ReactionConditions,
  TermSymbol,
  Text,
  Node,
} from "../model.js";
import { TextFormatter } from "../formatter/text.js";
import { ParseError } from "../errors.js";
import type { WireNode } from "./types.js";

type AnyWire = Record<string, unknown> & { type: string };

const CORE_INGEST_TYPES = new Set([
  "formula",
  "atom",
  "molecule",
  "group",
  "bond",
  "reaction",
  "reaction-cascade",
  "electron-configuration",
  "embedded-math",
  "text",
  "mechanism",
  "crystal",
  "electron",
  "cell",
  "polymer",
  "peptide",
  "nucleic-acid",
]);

export function fromModelJSON(json: string | WireNode): Formula {
  const wire: AnyWire = typeof json === "string" ? (JSON.parse(json) as AnyWire) : (json as AnyWire);
  if (wire.type !== "formula") {
    throw new ParseError(`expected a formula node, got ${JSON.stringify(wire.type)}`);
  }
  return fromFormula(wire);
}

function fromNode(wire: AnyWire): Node {
  if (!CORE_INGEST_TYPES.has(wire.type)) {
    throw new ParseError(
      `"${wire.type}" is not in the ingestible core set (emission covers it; round-trip acceptance lands with its corpus level)`,
    );
  }
  switch (wire.type) {
    case "formula":
      return fromFormula(wire);
    case "atom":
      return new Atom(
        wire.element as string,
        optionalString(wire.isotope),
        optionalString((wire as { atomicNumber?: string }).atomicNumber),
        optionalString(wire.subscript),
        optionalString(wire.superscript),
        optionalString(wire.charge),
        optionalString(wire.oxidationState),
        optionalNumber(wire.lonePairs),
        optionalNumber(wire.radicalElectrons),
        optionalString(wire.ringClosures),
        wire.aromatic === true,
        optionalNumber(wire.hydrogens),
        undefined, // x2
        undefined, // y2
        undefined, // z2
        undefined, // atomParity (the wire carries derived R/S, not stored parity)
        optionalString(wire.chirality),
        undefined, // spinMultiplicity
        undefined, // atomTitle
        undefined, // xFract
        undefined, // yFract
        undefined, // zFract
        optionalString(wire.atomMap),
      );
    case "bond":
      return new Bond(
        (wire.kind as BondKind) ?? "single",
        (wire.direction as "up" | "down" | undefined) ?? undefined,
      );
    case "group":
      return new Group(
        (wire.nodes as AnyWire[]).map(fromNode),
        optionalString(wire.multiplicity),
        (wire.bracket as BracketKind) ?? "paren",
      );
    case "adduct": {
      const adductWire = wire as unknown as {
        components: AnyWire[];
      };
      const components = (adductWire.components as AnyWire[]).map(fromNode);
      return new Adduct(
        components.map((component) => {
          if (!(component instanceof Molecule)) {
            throw new ParseError("adduct component is not a molecule");
          }
          return component;
        }),
      );
    }
    case "electron":
      return new Electron(
        optionalString(wire.coefficient),
        wire.charge === "+" ? "+" : "-",
      );
    case "cell": {
      const halfCell = (species: unknown): HalfCell => {
        const list = ((species as AnyWire[] | undefined) ?? []).map(fromNode);
        return new HalfCell(
          list.map((component) => {
            if (!(component instanceof Molecule)) {
              throw new ParseError("cell half-cell species is not a molecule");
            }
            return component;
          }),
        );
      };
      return new Cell(halfCell(wire.left), halfCell(wire.right));
    }
    case "molecule": {
      const molecule = new Molecule(
        (wire.nodes as AnyWire[]).map(fromNode),
        optionalString(wire.coefficient),
        wire.stereo as Molecule["stereo"],
        (wire as { state?: Molecule["state"] }).state,
        (wire as { phase?: Molecule["phase"] }).phase,
      );
      for (const identifier of (wire.identifiers as AnyWire[] | undefined) ?? []) {
        molecule.identifiers.push(
          new Identifier(
            identifier.value as string,
            identifier.convention as string,
            optionalString(identifier.dictRef),
          ),
        );
      }
      return molecule;
    }
    case "reaction": {
      const conditions = wire.conditions as AnyWire | undefined;
      return new Reaction(
        (wire.reactants as AnyWire[]).map(fromNode) as ReactionTerm[],
        (wire.products as AnyWire[]).map(fromNode) as ReactionTerm[],
        (wire.arrow as ArrowKind) ?? "forward",
        conditions
          ? new ReactionConditions(
              optionalString(conditions.above),
              optionalString(conditions.below),
            )
          : undefined,
      );
    }
    case "reaction-cascade":
      return new ReactionCascade((wire.steps as AnyWire[]).map(fromNode) as Reaction[]);
    case "electron-configuration":
      return new ElectronConfiguration(
        (wire.orbitals as AnyWire[]).map((o) => [o.orbital as string, o.occupancy as string]),
        wire.termSymbol
          ? new TermSymbol(
              optionalString((wire.termSymbol as AnyWire).multiplicity),
              optionalString((wire.termSymbol as AnyWire).letter),
              optionalString((wire.termSymbol as AnyWire).jValue),
            )
          : undefined,
      );
    case "embedded-math":
      return new EmbeddedMath(wire.source as string);
    case "text":
      return new Text(wire.content as string);
    case "mechanism": {
      // The model keeps a step's reaction as TEXT; the wire carries the
      // typed node, so ingestion renders it back through the canonical
      // text form. The slots are typed (the v1 mechanism schema refs
      // reaction.yaml / molecule.yaml): a cascade step has no wire
      // form and is rejected, never flattened — the reference's exact
      // posture.
      const formatter = new TextFormatter();
      const steps = ((wire.steps as AnyWire[] | undefined) ?? []).map((s) => {
        const reactionWire = s.reaction as AnyWire | undefined;
        if (reactionWire?.type !== "reaction") {
          throw new ParseError(
            `mechanism step reaction must be a reaction node, got ${wireTypeOf(reactionWire)}`,
          );
        }
        const flows = ((s.flows as AnyWire[] | undefined) ?? []).map(
          (f) =>
            new MechanismFlow(
              f.source as string,
              f.target as string,
              optionalString(f.sourceAtomMap),
              optionalString(f.targetAtomMap),
            ),
        );
        return new MechanismStep(
          s.label as string,
          formatter.render(fromNode(reactionWire)),
          flows,
        );
      });
      const spectators = ((wire.spectators as AnyWire[] | undefined) ?? []).map((sp) => {
        const spectatorWire = sp as AnyWire;
        if (spectatorWire?.type !== "molecule") {
          throw new ParseError(
            `mechanism spectator must be a molecule node, got ${wireTypeOf(spectatorWire)}`,
          );
        }
        return formatter.render(fromNode(spectatorWire));
      });
      return new Mechanism(steps, spectators);
    }
    case "crystal":
      return new Crystal(
        optionalString(wire.name),
        // The wire's numbers render back through the plain float text
        // (90 -> "90", 5.64 -> "5.64") — the reference's exact cast.
        optionalNumber(wire.a)?.toString(),
        optionalNumber(wire.b)?.toString(),
        optionalNumber(wire.c)?.toString(),
        optionalNumber(wire.alpha)?.toString(),
        optionalNumber(wire.beta)?.toString(),
        optionalNumber(wire.gamma)?.toString(),
        optionalString(wire.spacegroup),
        ((wire.atoms as AnyWire[] | undefined) ?? []).map((a) => {
          const node = fromNode(a);
          if (!(node instanceof Atom)) {
            throw new ParseError(`crystal atoms array carries a non-atom node: ${wireTypeOf(a)}`);
          }
          return node;
        }),
      );
    case "polymer": {
      const params: Record<string, string> = {};
      const rawParams = wire.params as Record<string, unknown> | undefined;
      if (rawParams) {
        for (const [key, value] of Object.entries(rawParams)) {
          params[key] = value === null || value === undefined ? "" : String(value);
        }
      }
      const blocks = ((wire.blocks as AnyWire[] | undefined) ?? []).map((block) => {
        const nodes = ((block.nodes as AnyWire[] | undefined) ?? []).map(fromNode);
        return new PolymerBlock(optionalString(block.name), optionalString(block.count), nodes);
      });
      return new Polymer(optionalString(wire.name), params, blocks);
    }
    case "peptide": {
      const residues = ((wire.residues as AnyWire[] | undefined) ?? []).map(
        (residue) => new PeptideResidue(residue.code as string, optionalString(residue.modification)),
      );
      return new Peptide(
        optionalString(wire.name),
        (optionalString(wire.direction) ?? "N->C") as PeptideDirection,
        optionalString(wire.N),
        optionalString(wire.C),
        residues,
      );
    }
    case "nucleic-acid": {
      const bases = ((wire.bases as AnyWire[] | undefined) ?? []).map(
        (base) => new NucleicBase(base.code as string, optionalString(base.modification)),
      );
      return new NucleicAcid(
        optionalString(wire.name),
        (optionalString(wire.kind) ?? "DNA") as NucleicKind,
        (optionalString(wire.direction) ?? "5->3") as NucleicDirection,
        optionalString(wire.N),
        optionalString(wire.C),
        bases,
      );
    }
    default:
      throw new ParseError(`unhandled wire type: ${wire.type}`);
  }
}

function fromFormula(wire: AnyWire): Formula {
  return new Formula(((wire.nodes as AnyWire[] | undefined) ?? []).map(fromNode));
}

function optionalString(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

function optionalNumber(v: unknown): number | undefined {
  return typeof v === "number" ? v : undefined;
}

function wireTypeOf(wire: AnyWire | undefined): string {
  return JSON.stringify(wire?.type ?? wire);
}
