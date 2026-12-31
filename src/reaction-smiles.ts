// Reaction SMILES (`reactants>agents>products`) ingestion and
// emission — the TypeScript mirror of AsciiChem::Smiles::ReactionParser
// and ReactionWriter (#348).
//
// Agents land in the reaction's above-arrow condition text as the
// canonical AsciiChem spelling of the agent molecules joined by the
// adduct connective ` . `, so `CCO>O>C=O` gives an above condition
// `O` that round-trips through the model.
import {
  Adduct,
  Formula,
  Molecule,
  Node,
  Reaction,
  ReactionConditions,
  ReactionTerm,
} from "./model.js";
import { ParseError } from "./errors.js";
import { checkLimits } from "./limits.js";
import { parseSmiles, writeSmiles } from "./smiles.js";
import { parseText } from "./parser.js";

// Parses a reaction SMILES into a forward Reaction.
export function parseReactionSmiles(source: string): Reaction {
  checkLimits(source, { nesting: false });
  const parts = source.split(">");
  if (parts.length !== 3) {
    throw new ParseError(
      `reaction SMILES needs two '>' separators (reactants>agents>products): ${JSON.stringify(source)}`,
    );
  }
  const reactants = reactionSide(parts[0], "reactant");
  const agents = reactionSide(parts[1], "agent");
  const products = reactionSide(parts[2], "product");
  if (reactants.length === 0 || products.length === 0) {
    throw new ParseError(
      `reaction SMILES needs at least one reactant and one product: ${JSON.stringify(source)}`,
    );
  }
  const conditions =
    agents.length === 0
      ? undefined
      : new ReactionConditions(agents.map((agent) => agent.toText()).join(" . "));
  return new Reaction(reactants, products, "forward", conditions);
}

function reactionSide(segment: string, label: string): Molecule[] {
  const text = segment.trim();
  if (text === "") return [];
  const formula = parseSmiles(text);
  return formula.nodes.map((node) => {
    if (!(node instanceof Molecule)) {
      throw new ParseError(
        `reaction SMILES ${label} ${JSON.stringify(text)} did not parse to a molecule`,
      );
    }
    return node;
  });
}

// Emits reaction SMILES for a forward Reaction (or a Formula holding
// one). The above-arrow condition is read back as molecules (the agent
// molecules); below-arrow conditions, non-forward arrows,
// stoichiometric coefficients, and phase or state marks have no
// reaction SMILES form and raise.
export function writeReactionSmiles(node: Node): string {
  let reaction: Node = node;
  if (node instanceof Formula) {
    if (node.nodes.length !== 1) {
      throw new ParseError("formula is not a single reaction");
    }
    reaction = node.nodes[0];
  }
  if (!(reaction instanceof Reaction)) {
    throw new ParseError(`${reaction.constructor.name} has no reaction SMILES form`);
  }
  if (reaction.arrow !== "forward") {
    throw new ParseError(
      `${reaction.arrow} arrows have no reaction SMILES form (forward only)`,
    );
  }
  const conditions = reaction.conditions;
  const below = conditions?.below;
  if (below !== undefined && below.trim() !== "") {
    throw new ParseError("conditions below the arrow have no reaction SMILES form");
  }
  const agents = agentSmiles(conditions?.above);
  return `${reactionSideSmiles(reaction.reactants, "reactant")}>${agents}>${reactionSideSmiles(reaction.products, "product")}`;
}

function reactionSideSmiles(terms: readonly ReactionTerm[], label: string): string {
  return terms.map((term) => termSmiles(term, label)).join(".");
}

function termSmiles(term: Node, label: string): string {
  if (!(term instanceof Molecule)) {
    throw new ParseError(
      `${term.constructor.name} has no reaction SMILES form as a ${label} (molecules only)`,
    );
  }
  if (term.stoichiometricCoefficient() !== 1) {
    throw new ParseError(
      `stoichiometric coefficient ${term.coefficient} has no reaction SMILES form`,
    );
  }
  if (term.state || term.phase || term.stereo || term.coefficient) {
    throw new ParseError(
      `${label} ${JSON.stringify(term.toText())} carries a coefficient, stereo, phase, or state mark with no reaction SMILES form`,
    );
  }
  return writeSmiles(term);
}

// The above condition text is the canonical AsciiChem text of the
// agent molecules joined by the adduct connective. Parse it back: a
// molecule is one agent, an adduct is its components.
function agentSmiles(above: string | undefined): string {
  const text = (above ?? "").trim();
  if (text === "") return "";
  let formula: Formula;
  try {
    formula = parseText(text);
  } catch (error) {
    if (error instanceof ParseError) {
      throw new ParseError(
        `agent condition ${JSON.stringify(text)} has no reaction SMILES form (${error.message})`,
      );
    }
    throw error;
  }
  const molecules: Molecule[] = [];
  for (const node of formula.nodes) collectConditionMolecules(node, text, molecules);
  if (molecules.length === 0) {
    throw new ParseError(`agent condition ${JSON.stringify(text)} names no molecule`);
  }
  return molecules.map((molecule) => termSmiles(molecule, "agent")).join(".");
}

function collectConditionMolecules(node: Node, text: string, out: Molecule[]): void {
  if (node instanceof Molecule) {
    out.push(node);
    return;
  }
  if (node instanceof Adduct) {
    for (const component of node.components) {
      collectConditionMolecules(component, text, out);
    }
    return;
  }
  throw new ParseError(
    `agent condition ${JSON.stringify(text)} contains ${node.type}, which has no reaction SMILES form`,
  );
}
