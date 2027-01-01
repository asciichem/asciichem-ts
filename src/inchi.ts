// Local identity derivation seam (TODO.v2 10; TODO.impl 48).
//
// The InChI algorithm is never reimplemented: engines wrap an InChI
// implementation (a WASM build of the IUPAC library in this
// environment). Engines are opt-in — without one, derivation raises
// EngineMissingError with guidance; no silent fallback.
import { Molecule, Node, NucleicAcid, Peptide, Polymer } from "./model.js";
import { AsciiChemError } from "./errors.js";
import { TextFormatter } from "./formatter/text.js";
import { writeHelm } from "./helm.js";
import { expandBiologic } from "./biologic-expansion.js";
import { sha256Hex } from "./sha256.js";

/** Derived identity of a structure: the standard InChI string and its
 * InChIKey. Biologic nodes (polymer, peptide, nucleic-acid) carry a
 * sequence-level identity instead (asciichem-ruby#373): the SHA-256 of
 * the canonical text (`sequenceSha256`) and, where the HELM exchange
 * edge can express the node, the canonical HELM string (`helm`; null
 * for a polymer). With expansion opted in, the expanded structure's
 * InChI/InChIKey are also populated. */
export interface InchiIdentity {
  readonly inchi?: string;
  readonly inchikey?: string;
  readonly sequenceSha256?: string;
  readonly helm?: string | null;
}

export interface InchiEngine {
  identity(molecule: Molecule): InchiIdentity;
}

// The molfile leg of the pipe: the identity of a WRITTEN molfile. The
// conformance truth gate reads a runtime's own written bytes through
// it (asciichem-tests#54) — a writer's stereo hand lives or dies on
// what the engine reads back, never on the bytes alone.
export interface MolfileIdentityEngine {
  identityOfMolfile(molfile: string): InchiIdentity;
}

export const INSTALL_GUIDE =
  "install an InChI engine for asciichem-ts (WASM build of the IUPAC " +
  "library, TODO.impl/48) and register it via setInchiEngine";

export class EngineMissingError extends AsciiChemError {
  constructor(message = `no InChI engine configured — ${INSTALL_GUIDE}`) {
    super(message);
  }
}

let engine: InchiEngine | undefined;

export function setInchiEngine(selected: InchiEngine | undefined): void {
  engine = selected;
}

export function inchiEngine(): InchiEngine | undefined {
  return engine;
}

// Node kinds with no InChI form (asciichem-ruby#353): a polymer
// (unspecified degree of polymerization, block copolymers) has no
// InChI layer; peptides and nucleic acids derive identity from the
// sequence digest, not a forged InChI. Rejection is by explicit
// error, never a silent nil or a fabricated string.

// The documented kind name when the node has no InChI form
// ("polymer", "peptide", "nucleic-acid"), else undefined.
export function notInchiAbleKind(node: Node): string | undefined {
  if (node instanceof Polymer) return "polymer";
  if (node instanceof Peptide) return "peptide";
  if (node instanceof NucleicAcid) return "nucleic-acid";
  return undefined;
}

// Raises the `not InChI-able: <kind>` error for nodes that have no
// InChI form; a no-op for InChI-able nodes.
export function rejectNotInchiAble(node: Node): void {
  const kind = notInchiAbleKind(node);
  if (kind !== undefined) throw new AsciiChemError(`not InChI-able: ${kind}`);
}

// Derives the identity of one structure. Molecules derive InChI/InChIKey
// through the configured engine (falling back to the engine passed in;
// raises EngineMissingError when neither exists). Biologic nodes return
// a sequence-level identity: the SHA-256 of the canonical text
// (`sequenceSha256`) plus `helm` for peptides and nucleic acids (null
// for a polymer). With `expand` true, the node is first expanded to a
// discrete molecule (BiologicExpansion) and its InChI/InChIKey are
// added to the identity.
export function identityFor(
  node: Node,
  selected?: InchiEngine,
  expand = false,
): InchiIdentity {
  if (notInchiAbleKind(node) !== undefined) return biologicIdentity(node, selected, expand);

  const chosen = selected ?? engine;
  if (!chosen) throw new EngineMissingError();
  return chosen.identity(node as Molecule);
}

// The identity of a WRITTEN molfile through the engine's molfile
// leg — the same engine selection and missing-engine contract as
// {identityFor}.
export function molfileIdentityFor(molfile: string, selected?: InchiEngine): InchiIdentity {
  const chosen = selected ?? engine;
  if (!chosen) throw new EngineMissingError();
  if (!("identityOfMolfile" in chosen)) {
    throw new AsciiChemError(
      "the registered InChI engine reads models only — it cannot read a written molfile",
    );
  }
  return (chosen as MolfileIdentityEngine).identityOfMolfile(molfile);
}

// The sequence-level identity of a biologic node (polymer, peptide, or
// nucleic-acid). Works without an InChI engine; with `expand` true the
// node is expanded to a discrete molecule and the engine derives its
// InChI/InChIKey.
export function biologicIdentity(
  node: Node,
  selected?: InchiEngine,
  expand = false,
): InchiIdentity {
  if (notInchiAbleKind(node) === undefined) {
    throw new AsciiChemError(
      `biologic identity needs a polymer, peptide, or nucleic-acid node, got ${rubyClassName(node)}`,
    );
  }
  const canonical = node.accept(new TextFormatter());
  const digest = sha256Hex(canonical);
  const helm =
    node instanceof Peptide || node instanceof NucleicAcid ? writeHelm(node) : null;
  if (!expand) return { sequenceSha256: digest, helm };

  const molecule = expandBiologic(node);
  const derived = identityFor(molecule, selected);
  return {
    inchi: derived.inchi,
    inchikey: derived.inchikey,
    sequenceSha256: digest,
    helm,
  };
}

function rubyClassName(node: Node): string {
  return `AsciiChem::Model::${node.constructor.name}`;
}
