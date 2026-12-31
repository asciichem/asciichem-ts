// Resolution turns identifiers into substance records (TODO.v2 07
// layer 2; TODO.impl 38). Multi-source by design: every answering
// source produces its own record with provenance, because the citation
// track (TODO.v2 08) emits one bibitem per (substance, source) the
// user chooses to cite.
//
// Sources are adapters (`./resolver/adapter.js`) registered in a
// `ResolverRegistry`. The Ruby module-level registry maps to an
// explicit registry value: `shippedResolverRegistry()` gives the six
// built-in sources (pubchem, opsin, common_chemistry, wikidata, chebi,
// chembl — Common Chemistry is CC BY-NC 4.0 and default-on per the
// maintainer decision of 2026-11-11, Wikidata CC0, ChEBI CC BY 4.0,
// ChEMBL CC BY-SA 3.0; callers that need NC/SA-free resolution limit
// sources explicitly), `register()` adds opt-in sources, and the
// `sources` argument narrows a call to a named subset.
//
// Source precedence: the shipped sources answer in SOURCE_ORDER
// (PubChem first — the default source), then any other registered
// sources in registration order — deterministic regardless of the
// order the registry was assembled in.
//
// Failure posture: a source-level failure (HTTP error, rejected
// request, malformed payload) skips that source — one dead or
// key-gated endpoint must not poison the others; callers see what
// answered. `ConflictError` is the exception: cross-check mode
// (`resolveChecked`, the Ruby `resolve!`) throws when more than one
// answering source provides an InChIKey and they disagree — the
// message lists the disagreement, never hidden.
import { AsciiChemError } from "./errors.js";
import type { Adapter, ResolveOptions } from "./resolver/adapter.js";
import { PubChemAdapter } from "./resolver/pubchem.js";
import { OpsinAdapter } from "./resolver/opsin.js";
import { CommonChemistryAdapter } from "./resolver/common-chemistry.js";
import { WikidataAdapter } from "./resolver/wikidata.js";
import { ChebiAdapter } from "./resolver/chebi.js";
import { ChemblAdapter } from "./resolver/chembl.js";
import type { Substance } from "./resolver/substance.js";

export { ResolverError } from "./resolver/adapter.js";

export {
  Adapter,
  NetFetch,
  cgiEscape,
  parseStructure,
  type Fetch,
  type ResolveOptions,
} from "./resolver/adapter.js";
export { Cache, DEFAULT_TTL_SECONDS, type CacheDirOptions } from "./resolver/cache.js";
export { Substance, provenanceNoteText, type Provenance, type ResolverIdentifier, type ResolverProperty } from "./resolver/substance.js";
export { PubChemAdapter, pubchemUrl } from "./resolver/pubchem.js";
export { OpsinAdapter, opsinUrl } from "./resolver/opsin.js";
export {
  CommonChemistryAdapter,
  commonChemistryUrl,
  commonChemistryHeaders,
  defaultApiKey,
} from "./resolver/common-chemistry.js";
export { WikidataAdapter, wikidataUrl, wikidataQuery } from "./resolver/wikidata.js";
export { ChebiAdapter, chebiUrl } from "./resolver/chebi.js";
export { ChemblAdapter, chemblUrl } from "./resolver/chembl.js";

// Raised when sources disagree on substance identity (cross-check
// mode). The message lists the disagreement — never hidden.
export class ResolverConflictError extends AsciiChemError {}

// The shipped sources' precedence: PubChem first (the default
// source), then OPSIN and the additional registries. Registration
// order of extension sources is preserved after these; the shipped
// order is pinned here so it never depends on how a registry was
// assembled.
export const SOURCE_ORDER: readonly string[] = [
  "pubchem",
  "opsin",
  "common_chemistry",
  "wikidata",
  "chebi",
  "chembl",
];

// Builds a source adapter. The factories (not instances) populate the
// registry because construction can consult the environment — the
// Common Chemistry key chain reads the env var and the token file at
// build time, exactly as the Ruby registry's `adapter_class.new` does.
export type AdapterFactory = () => Adapter;

// The source registry: registration order, `sources` limiting,
// extension registration.
export class ResolverRegistry {
  private readonly adapters: Map<string, AdapterFactory>;

  constructor(adapters: Map<string, AdapterFactory> = shippedAdapterFactories()) {
    this.adapters = new Map(adapters);
  }

  // The six built-in sources in shipped precedence.
  static shipped(): ResolverRegistry {
    return new ResolverRegistry();
  }

  // Registers an opt-in source (OCP — adding a source is one factory).
  register(name: string, factory: AdapterFactory): this {
    this.adapters.set(name, factory);
    return this;
  }

  names(): string[] {
    return [...this.adapters.keys()];
  }

  // The resolution order: shipped sources first in SOURCE_ORDER, then
  // any other registered sources in registration order.
  orderedNames(): string[] {
    const shipped = SOURCE_ORDER.filter((name) => this.adapters.has(name));
    const others = [...this.adapters.keys()].filter((name) => !SOURCE_ORDER.includes(name));
    return [...shipped, ...others];
  }

  private build(name: string): Adapter {
    const factory = this.adapters.get(name);
    if (factory === undefined) {
      throw new AsciiChemError(
        `unknown resolver source ${JSON.stringify(name)} (registered: ${this.names().sort().join(", ")})`,
      );
    }
    return factory();
  }

  // Resolves against every registered source (or the selected subset),
  // returning one Substance per source that answers (null entries
  // dropped). Sources answer in orderedNames() order (the selected
  // subset's own order when `sources` is given). A source-level
  // failure skips that source — one dead or key-gated endpoint must
  // not poison the others.
  async resolveAll(
    { value, convention }: { value: string; convention: string },
    options: ResolveOptions & { sources?: readonly string[] } = {},
  ): Promise<Substance[]> {
    const selected = options.sources ?? this.orderedNames();
    const answered: Substance[] = [];
    for (const source of selected) {
      const adapter = this.build(source);
      if (!adapter.supports(convention)) continue;
      try {
        const substance = await adapter.resolve({ value, convention }, withoutSources(options));
        if (substance !== null) answered.push(substance);
      } catch (error) {
        if (!(error instanceof AsciiChemError)) throw error;
        // source-level failure: isolated, the fan-out continues.
      }
    }
    return answered;
  }

  // First answering source wins, in orderedNames() order: stops at the
  // first hit so a single-source lookup does not query every other
  // registered source. A source-level failure still falls through to
  // the next source.
  async resolve(
    args: { value: string; convention: string },
    options: ResolveOptions & { sources?: readonly string[] } = {},
  ): Promise<Substance | null> {
    const selected = (options.sources ?? this.orderedNames()).map((source) => this.build(source));
    const inner = withoutSources(options);
    for (const adapter of selected) {
      if (!adapter.supports(args.convention)) continue;
      try {
        const substance = await adapter.resolve(args, inner);
        if (substance !== null) return substance;
      } catch (error) {
        if (!(error instanceof AsciiChemError)) throw error;
        // source-level failure: falls through to the next source.
      }
    }
    return null;
  }

  // Cross-check mode: all sources must agree on the primary key
  // (InChIKey) when more than one source provides one.
  async resolveChecked(
    args: { value: string; convention: string },
    options: ResolveOptions & { sources?: readonly string[] } = {},
  ): Promise<Substance | null> {
    const substances = await this.resolveAll(args, options);
    const keys = [...new Set(substances.map((s) => s.identifierValue("inchikey")).filter((k) => k !== undefined))];
    if (keys.length > 1) {
      throw new ResolverConflictError(
        `sources disagree on substance identity (InChIKeys: ${keys.join(" vs ")})`,
      );
    }
    return substances[0] ?? null;
  }
}

function withoutSources(options: ResolveOptions & { sources?: readonly string[] }): ResolveOptions {
  const { sources: _sources, ...rest } = options;
  return rest;
}

// The shipped factories. The default clock rides per-call (live
// resolution stamps the real instant; replay pins its own).
function shippedAdapterFactories(): Map<string, AdapterFactory> {
  return new Map<string, AdapterFactory>([
    ["pubchem", () => new PubChemAdapter()],
    ["opsin", () => new OpsinAdapter()],
    ["common_chemistry", () => new CommonChemistryAdapter()],
    ["wikidata", () => new WikidataAdapter()],
    ["chebi", () => new ChebiAdapter()],
    ["chembl", () => new ChemblAdapter()],
  ]);
}

// The default registry (the Ruby `Resolver` module-level shape).
export const defaultResolverRegistry = new ResolverRegistry();

// Convenience one-shot over the default registry: first answering
// source wins.
export function resolveSubstance(
  args: { value: string; convention: string },
  options: ResolveOptions & { sources?: readonly string[] } = {},
): Promise<Substance | null> {
  return defaultResolverRegistry.resolve(args, options);
}
