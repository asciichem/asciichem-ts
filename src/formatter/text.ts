// Canonical AsciiChem text formatter — the round-trip contract:
// parseText(s).toText() === s for any canonical s. Port of
// AsciiChem::Formatter::Text.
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
  MechanismStep,
  Molecule,
  Node,
  NucleicAcid,
  Peptide,
  Polymer,
  PolymerBlock,
  Reaction,
  ReactionCascade,
  ReactionTerm,
  Spectrum,
  StateKind,
  Text,
  Visitor,
  ZMatrix,
  registerRenderer,
  PHASE_SPELLINGS,
  POLYMER_PARAM_ORDER,
} from "../model.js";
import { STATE_GLYPHS } from "../model.js";
import { bondKinds, type KekuleKind } from "../kekule.js";

export class TextFormatter implements Visitor<string> {
  // Aromatic bonds render as their Kekulé projection when the ring
  // admits one (kekule.ts); odd rings keep the aromatic glyph (the
  // spec'd text loss, #188). Saved/restored per molecule visit.
  private kekule = new Map<Bond, KekuleKind>();

  visitFormula(formula: Formula): string {
    return formula.nodes.map((n) => this.render(n)).join(" ");
  }

  visitAdduct(adduct: Adduct): string {
    return adduct.components.map((c) => this.render(c)).join(" . ");
  }

  // The free electron (grammar v0.12.0): canonical `e^-`.
  visitElectron(electron: Electron): string {
    return `${electron.coefficient ?? ""}e^${electron.charge}`;
  }

  // One half-cell: the species joined by the phase boundary `|`.
  visitHalfCell(halfCell: HalfCell): string {
    return halfCell.species.map((s) => this.render(s)).join(" | ");
  }

  // The electrochemical cell: two half-cells joined by `||`.
  visitCell(cell: Cell): string {
    return `${this.render(cell.left)} || ${this.render(cell.right)}`;
  }

  visitMolecule(molecule: Molecule): string {
    const prefix = molecule.coefficient ?? "";
    const stereo = molecule.stereo ? `(${molecule.stereoLetter})-` : "";
    const previous = this.kekule;
    this.kekule = bondKinds(molecule);
    const body = molecule.nodes.map((n) => this.render(n)).join("");
    this.kekule = previous;
    return `${stereo}${prefix}${body}${this.phaseMark(molecule)}${this.stateMark(molecule)}${this.moleculeAnnotations(molecule)}`;
  }

  // The authored phase mark, whitespace-separated: `AgCl v` / `AgCl ^`.
  // The round-trip contract renders the glyph the grammar reads.
  private stateMark(molecule: Molecule): string {
    return molecule.state ? ` ${STATE_GLYPHS[molecule.state]}` : "";
  }

  // The authored phase, tight to the units (the grammar's mhchem form).
  private phaseMark(molecule: Molecule): string {
    return molecule.phase ? PHASE_SPELLINGS[molecule.phase] : "";
  }

  private moleculeAnnotations(molecule: Molecule): string {
    const parts: string[] = [];
    for (const n of molecule.names) parts.push(`@name("${n.content}")`);
    for (const i of molecule.identifiers) parts.push(`@${i.convention}("${i.value}")`);
    if (molecule.title !== undefined) parts.push(`@title("${molecule.title}")`);
    for (const f of molecule.formulas) if (f.concise) parts.push(`@formula("${f.concise}")`);
    for (const l of molecule.labels) if (l.value) parts.push(`@label("${l.value}")`);
    for (const p of molecule.properties)
      if (p.title && p.value) parts.push(`@${p.title}("${p.value}")`);
    for (const m of molecule.metadata) parts.push(`@meta("${m.name}","${m.content}")`);
    return parts.length === 0 ? "" : ` ${parts.join(" ")}`;
  }

  visitAtom(atom: Atom): string {
    const parts: string[] = [];
    if (atom.lonePairs !== undefined) parts.push(":".repeat(atom.lonePairs));
    if (atom.isotope !== undefined) parts.push(`^${atom.isotope}`);
    if (atom.atomicNumber !== undefined) parts.push(`_${atom.atomicNumber}`);
    parts.push(atom.element);
    if (atom.subscript !== undefined) parts.push(`_${atom.subscript}`);
    if (atom.superscript !== undefined) parts.push(`^${atom.superscript}`);
    if (atom.charge !== undefined) parts.push(`^${atom.charge}`);
    if (atom.oxidationState !== undefined) parts.push(`^(${atom.oxidationState})`);
    if (atom.radicalElectrons !== undefined) parts.push(".".repeat(atom.radicalElectrons));
    if (atom.ringClosures !== undefined) parts.push(atom.ringClosures);
    parts.push(this.atomAnnotation(atom));
    return parts.join("");
  }

  private atomAnnotation(atom: Atom): string {
    const parts: string[] = [];
    if (atom.x2 !== undefined && atom.y2 !== undefined) {
      let coord = `@(${formatCoord(atom.x2)},${formatCoord(atom.y2)}`;
      if (atom.z2 !== undefined) coord += `,${formatCoord(atom.z2)}`;
      parts.push(`${coord})`);
    }
    if (atom.atomParity !== undefined) parts.push(`@${atom.atomParity}`);
    if (atom.chirality !== undefined) parts.push(`@${atom.chirality}`);
    if (atom.spinMultiplicity !== undefined) parts.push(`@m(${atom.spinMultiplicity})`);
    if (atom.atomTitle !== undefined) parts.push(`@t("${atom.atomTitle}")`);
    if (atom.xFract !== undefined && atom.yFract !== undefined && atom.zFract !== undefined) {
      parts.push(
        `@f(${formatCoord(atom.xFract)},${formatCoord(atom.yFract)},${formatCoord(atom.zFract)})`,
      );
    }
    if (atom.atomMap !== undefined) parts.push(`@map(${atom.atomMap})`);
    return parts.join("");
  }

  visitGroup(group: Group): string {
    const body = group.nodes.map((n) => this.render(n)).join("");
    const suffix = group.multiplicity !== undefined ? `_${group.multiplicity}` : "";
    return `${group.openChar}${body}${group.closeChar}${suffix}`;
  }

  visitBond(bond: Bond): string {
    // Directional single bonds spell the direction instead of the
    // plain dash (text re-parses to the same model).
    if (bond.direction === "up") return "/";
    if (bond.direction === "down") return "\\";
    const assigned = this.kekule.get(bond);
    if (assigned) return assigned === "double" ? "=" : "-";
    return bond.ascii;
  }

  visitReaction(reaction: Reaction): string {
    const left = this.renderTerms(reaction.reactants);
    const right = this.renderTerms(reaction.products);
    return `${left} ${this.renderArrowWithConditions(reaction)} ${right}`;
  }

  visitReactionCascade(cascade: ReactionCascade): string {
    if (cascade.steps.length === 0) return "";
    const head = cascade.steps[0];
    let out = `${this.renderTerms(head.reactants)} ${this.renderArrowWithConditions(head)} ${this.renderTerms(head.products)}`;
    for (const step of cascade.steps.slice(1)) {
      out += ` ${this.renderArrowWithConditions(step)} ${this.renderTerms(step.products)}`;
    }
    return out;
  }

  visitElectronConfiguration(ec: ElectronConfiguration): string {
    const parts = ec.orbitals.map(([orb, occ]) => `${orb}^${occ}`);
    if (ec.termSymbol) parts.push(ec.termSymbol.toString());
    return parts.join(" ");
  }

  visitEmbeddedMath(em: EmbeddedMath): string {
    return `\`${em.source}\``;
  }

  visitText(text: Text): string {
    return `"${text.content}"`;
  }

  visitCrystal(crystal: Crystal): string {
    const parts = ["crystal"];
    if (crystal.name !== undefined) parts.push(`[${crystal.name}]`);
    const params: string[] = [];
    if (crystal.a !== undefined) params.push(`a=${crystal.a}`);
    if (crystal.b !== undefined) params.push(`b=${crystal.b}`);
    if (crystal.c !== undefined) params.push(`c=${crystal.c}`);
    if (crystal.alpha !== undefined) params.push(`alpha=${crystal.alpha}`);
    if (crystal.beta !== undefined) params.push(`beta=${crystal.beta}`);
    if (crystal.gamma !== undefined) params.push(`gamma=${crystal.gamma}`);
    if (crystal.spacegroup !== undefined) params.push(`sg=${crystal.spacegroup}`);
    if (params.length > 0) parts.push(`(${params.join(",")})`);
    if (crystal.atoms.length > 0) {
      parts.push(`{${crystal.atoms.map((a) => this.render(a)).join(" ")}}`);
    }
    return parts.join("");
  }

  visitSpectrum(spectrum: Spectrum): string {
    const parts = ["spectrum"];
    if (spectrum.technique !== undefined) parts.push(`[${spectrum.technique}]`);
    const params = Object.entries(spectrum.params)
      .map(([k, v]) => `${k}=${v ?? ""}`)
      .join(",");
    if (params !== "") parts.push(`(${params})`);
    if (spectrum.peaks.length > 0) {
      const body = spectrum.peaks
        .map((peak) => {
          let line = `${peak.position ?? ""}: ${peak.intensity ?? ""}`;
          if (peak.multiplicity !== undefined) line += ` ${peak.multiplicity}`;
          if (peak.assignment !== undefined) line += ` "${peak.assignment}"`;
          return line;
        })
        .join("\n  ");
      parts.push(`{\n  ${body}\n}`);
    }
    return parts.join("");
  }

  visitCalculation(calc: Calculation): string {
    const parts = ["calc"];
    const params: string[] = [];
    if (calc.method !== undefined) params.push(calc.method);
    if (calc.basis !== undefined) params.push(calc.basis);
    if (params.length > 0) parts.push(`(${params.join("/")})`);
    if (calc.properties.length > 0) {
      const lines = calc.properties
        .map((p) => {
          let line = `${p.title}: ${p.value}`;
          if (p.units !== undefined) line += ` ${p.units}`;
          return line;
        })
        .join("\n  ");
      parts.push(`{\n  ${lines}\n}`);
    }
    return parts.join("");
  }

  visitZMatrix(zm: ZMatrix): string {
    const parts = ["zmatrix"];
    if (zm.rows.length > 0) {
      const lines = zm.rows
        .map((row) => {
          const tokens: (string | undefined)[] = [row.atom];
          if (row.ref1 !== undefined) tokens.push(row.ref1, row.distance);
          if (row.ref2 !== undefined) tokens.push(row.ref2, row.angle);
          if (row.ref3 !== undefined) tokens.push(row.ref3, row.dihedral);
          return tokens.filter((t): t is string => t !== undefined).join("  ");
        })
        .join("\n  ");
      parts.push(`{\n  ${lines}\n}`);
    }
    return parts.join("");
  }

  visitMechanism(mech: Mechanism): string {
    const parts = ["mechanism"];
    if (mech.steps.length > 0 || mech.spectators.length > 0) {
      const lines = mech.steps.map((s) => `${s.label}: ${mechanismStepText(s)}`);
      for (const sp of mech.spectators) lines.push(`spectator: ${sp}`);
      parts.push(`{\n  ${lines.join("\n  ")}\n}`);
    }
    return parts.join("");
  }

  // -- polymers and biologics (asciichem-ruby#353) ----------------------

  visitPolymer(polymer: Polymer): string {
    const parts = ["polymer"];
    if (polymer.name !== undefined) parts.push(`[${polymer.name}]`);
    const params = this.polymerParamPairs(polymer).map(([key, value]) => `${key}=${value}`);
    if (params.length > 0) parts.push(`(${params.join(",")})`);
    parts.push(`{${this.polymerBodyText(polymer)}}`);
    return parts.join("");
  }

  // A block renders its own `block[NAME](n=COUNT){BODY}` form when
  // named or counted; a polymer whose single block is plain emits the
  // repeat unit directly (see polymerBodyText).
  visitPolymerBlock(block: PolymerBlock): string {
    const parts = ["block"];
    if (block.name !== undefined) parts.push(`[${block.name}]`);
    if (block.count !== undefined) parts.push(`(n=${block.count})`);
    parts.push(`{${this.renderBlockNodes(block)}}`);
    return parts.join("");
  }

  visitPeptide(peptide: Peptide): string {
    const params = [`direction=${peptide.direction}`];
    if (peptide.nCap !== undefined) params.push(`N=${peptide.nCap}`);
    if (peptide.cCap !== undefined) params.push(`C=${peptide.cCap}`);
    const residues = peptide.residues.map((residue) => Peptide.residueLabel(residue));
    return `${namedPrefix("peptide", peptide.name)}(${params.join(",")}){${residues.join("-")}}`;
  }

  visitNucleicAcid(node: NucleicAcid): string {
    const params = [`direction=${node.direction}`];
    if (node.nCap !== undefined) params.push(`N=${node.nCap}`);
    if (node.cCap !== undefined) params.push(`C=${node.cCap}`);
    const bases = node.bases.map((base) => NucleicAcid.baseLabel(base));
    return `${namedPrefix("nucleic", node.name)}(${params.join(",")}){${bases.join("-")}}`;
  }

  // Canonical parameter order: authored keys ordered through
  // POLYMER_PARAM_ORDER, then any extra authored keys (defensive:
  // never silently drop).
  private polymerParamPairs(polymer: Polymer): [string, string][] {
    const params = polymer.params ?? {};
    const known: [string, string][] = [];
    for (const key of POLYMER_PARAM_ORDER) {
      if (Object.prototype.hasOwnProperty.call(params, key)) known.push([key, params[key]]);
    }
    const extra = Object.entries(params).filter(
      ([key]) => !(POLYMER_PARAM_ORDER as readonly string[]).includes(key),
    );
    return [...known, ...extra];
  }

  // A single plain block (no name, no count) is the repeat unit
  // itself; every other polymer joins its blocks with ` . `.
  private polymerBodyText(polymer: Polymer): string {
    const blocks = polymer.blocks ?? [];
    if (blocks.length === 1 && blocks[0].name === undefined && blocks[0].count === undefined) {
      return this.renderBlockNodes(blocks[0]);
    }
    return blocks.map((block) => this.render(block)).join(" . ");
  }

  private renderBlockNodes(block: PolymerBlock): string {
    return block.nodes.map((node) => this.render(node)).join(" ");
  }

  render(node: Node): string {
    return node.accept(this);
  }

  private renderTerms(terms: ReactionTerm[]): string {
    return terms.map((n) => this.render(n)).join(" + ");
  }

  private renderArrowWithConditions(reaction: Reaction): string {
    let arrow = reaction.arrowAscii;
    const conds = reaction.conditions;
    if (conds) {
      if (conds.below !== undefined) {
        // Below-only keeps the empty above bracket: a single [below]
        // bracket parses as the above condition.
        arrow += `[${conds.above ?? ""}][${conds.below}]`;
      } else if (conds.above !== undefined) {
        arrow += `[${conds.above}]`;
      }
    }
    return arrow;
  }
}

function formatCoord(value: number): string {
  return Number.isInteger(value) ? String(value) : String(value);
}

registerRenderer<string>("text", (node) => node.accept(new TextFormatter()));

function mechanismStepText(step: MechanismStep): string {
  if (step.flows.length === 0) return step.reaction;
  const arrows = step.flows.map((f) => `${f.source} > ${f.target}`).join("; ");
  return `${step.reaction} | flow: ${arrows}`;
}

function namedPrefix(keyword: string, name: string | undefined): string {
  return name !== undefined ? `${keyword}[${name}]` : keyword;
}
