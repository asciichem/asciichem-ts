// asciichem — TypeScript implementation of the AsciiChem contract.
//
// Public API:
//   import { parse, fromModelJSON } from "asciichem";
//   parse("H_2O").toText();          // canonical text
//   parse("C1CCCCC1").toStructuralSvg(); // 2D structural diagram
//   parse("H_2O").toModelJSON();     // asciichem-model v1 wire form
import { parseText } from "./parser.js";
import { fromModelJSON } from "./wire/from-wire.js";
import { ParseError } from "./errors.js";
import { parseSmiles, writeSmiles, parseSmarts } from "./smiles.js";
import { parseReactionSmiles, writeReactionSmiles } from "./reaction-smiles.js";
import { parseSdf, writeSdf } from "./sdf.js";
import { parseXyz, writeXyz } from "./xyz.js";
import { parseMolfile, writeMolfile } from "./molfile.js";
import { parseCif, writeCif } from "./cif.js";
import { parseJcamp } from "./jcamp.js";
import { parseMhchem, translateMhchem } from "./mhchem.js";
import { parseHelm, writeHelm } from "./helm.js";
import { formulaToCml, parseCmlToFormula, initCml, CmlError, CML_NAMESPACE, ACI_NAMESPACE } from "./cml.js";
import { registerRenderer } from "./model.js";
import { Formula, Molecule } from "./model.js";

// Formatter registration happens as a side effect of these imports.
import "./formatter/text.js";
import "./formatter/svg.js";
import "./formatter/mathml.js";
import "./formatter/html.js";
import "./formatter/latex.js";
import "./formatter/omml.js";
import "./formatter/jats.js";
import "./wire/to-wire.js";

// Linter check registration happens as a side effect of this import
// (the same pattern as the formatter registrations).
import "./linter/checks.js";

registerRenderer<string>("smiles", (node) => {
  if (node instanceof Formula || node instanceof Molecule) return writeSmiles(node);
  throw new ParseError("only molecules and formulas of molecules have a SMILES form");
});
registerRenderer<string>("molfile", (node) => {
  if (node instanceof Molecule) return writeMolfile(node);
  throw new ParseError("only molecules have a molfile form");
});
registerRenderer<string>("cif", (node) => writeCif(node));
registerRenderer<string>("cml", (node) => {
  if (node instanceof Formula) return formulaToCml(node);
  throw new ParseError("only formulas have a CML form");
});

export { parseText as parse } from "./parser.js";
export { fromModelJSON } from "./wire/from-wire.js";
export { ParseError, AsciiChemError, LimitError, FormatError } from "./errors.js";
export {
  MAX_INPUT_BYTES,
  MAX_NESTING_DEPTH,
  MAX_RESPONSE_BYTES,
  MAX_REDIRECTS,
  checkLimits,
  nestingDepth,
} from "./limits.js";
export * from "./model.js";
export type * as Wire from "./wire/types.js";
export { TextFormatter } from "./formatter/text.js";
export { SvgFormatter } from "./formatter/svg.js";
export { StructuralSvgFormatter } from "./formatter/structural-svg.js";
export { MathmlFormatter, renderMathml } from "./formatter/mathml.js";
export { HtmlFormatter } from "./formatter/html.js";
export { LatexFormatter } from "./formatter/latex.js";
export { renderOmml } from "./formatter/omml.js";
export { renderJats, initJats } from "./formatter/jats.js";
export { parseSmiles, writeSmiles, parseSmarts, parseMolfile, writeMolfile };
export { parseReactionSmiles, writeReactionSmiles };
export { parseSdf, writeSdf };
export { parseXyz, writeXyz };
export { parseCif, writeCif };
export { parseJcamp };
export { parseMhchem, translateMhchem };
export { parseHelm, writeHelm };
export { renderSpectrumPlot } from "./formatter/spectrum-plot.js";
export {
  formulaToCml,
  parseCmlToFormula,
  initCml,
  CmlError,
  CML_NAMESPACE,
  ACI_NAMESPACE,
};
export * as Perception from "./perception.js";
export {
  QuantitiesError,
  balance,
  mass,
  oxidation,
  formatMass,
  formatOxidation,
  speciesComposition,
  formulaComposition,
  type CompositionResult,
  type CompositionRow,
  type MassResult,
  type OxidationAtom,
  type OxidationElement,
  type OxidationResult,
} from "./quantities.js";
export { parseText };
export {
  mechanismGraph,
  type MechanismGraphStep,
  type MechanismGraphLink,
  type MechanismStepGraph,
} from "./mechanism-graph.js";
export {
  EngineMissingError as InchiEngineMissingError,
  identityFor as inchiIdentityFor,
  biologicIdentity,
  setInchiEngine,
  notInchiAbleKind,
  rejectNotInchiAble,
  type InchiEngine,
  type InchiIdentity,
} from "./inchi.js";
export {
  expandBiologic,
  atomCount as biologicAtomCount,
  MAX_ATOMS as BIOLOGIC_MAX_ATOMS,
} from "./biologic-expansion.js";
export { chemomerAvailable, registerChemomerEngine } from "./inchi-chemomer.js";
export { plurimathAvailable, registerPlurimathMath, registerPlurimathMathFromModule, ommlForSource } from "./math-plurimath.js";
export { initBrowserEngine } from "./parg/engine.js";
export {
  runLinter,
  hasLintErrors,
  checkNames,
  Diagnostic,
  type Severity,
  type LintCheck,
  type LintOptions,
} from "./linter.js";
export {
  knownConvention,
  validIdentifier,
  identifierDiagnostic,
  validatorFor,
  type Validator,
} from "./identifiers.js";
export {
  ResolverRegistry,
  ResolverConflictError,
  ResolverError,
  resolveSubstance,
  defaultResolverRegistry,
  NetFetch,
  cgiEscape,
  Cache,
  DEFAULT_TTL_SECONDS,
  SOURCE_ORDER,
  Substance,
  provenanceNoteText,
  PubChemAdapter,
  OpsinAdapter,
  CommonChemistryAdapter,
  WikidataAdapter,
  ChebiAdapter,
  ChemblAdapter,
  defaultApiKey,
  type Adapter,
  type Fetch,
  type ResolveOptions,
  type Provenance,
  type ResolverIdentifier,
  type ResolverProperty,
} from "./resolver.js";
export {
  buildBibitem,
  bibitemToXml,
  citationXml,
  citationBibtex,
  citationCslJson,
  citationRis,
  citationWrite,
  CitationError,
  CITATION_FORMATS,
  CITATION_PROFILES,
  type BibitemPayload,
  type CitationProfile,
} from "./citation.js";
