// ChEBI source adapter (#349) — the TypeScript mirror of
// AsciiChem::Resolver::Chebi: the ChEBI backend search API
// (https://www.ebi.ac.uk/chebi/backend/api/public/es_search/).
// One search per resolution; the term matches the ChEBI name,
// accession, InChI, InChIKey, SMILES, and CAS registrations.
// CC BY 4.0 licence.
//
// Citation profile: publisher EMBL-EBI, entry link
// https://www.ebi.ac.uk/chebi/searchId.do?chebiId={accession},
// identifier "ChEBI {accession}".
import { ResolverError, Adapter, addResolverIdentifier, cgiEscape, parseStructure, toFloat, type Fetch } from "./adapter.js";
import type { Clock } from "./timestamp.js";
import { Substance, type Provenance, type ResolverIdentifier } from "./substance.js";

const BASE = "https://www.ebi.ac.uk/chebi/backend/api/public/es_search/";

const SUPPORTED_CONVENTIONS = ["name", "cas", "inchi", "inchikey", "smiles", "canonical-smiles"] as const;

// The request URL for a search term — the corpus's resolver family
// pins this string byte-exactly (shared CGI.escape table).
export function chebiUrl(value: string): string {
  return `${BASE}?term=${cgiEscape(value)}`;
}

interface ChebiSource {
  chebi_accession?: string;
  name?: string;
  ascii_name?: string;
  formula?: string;
  mass?: number | string | null;
  inchikey?: string;
  inchi?: string;
  smiles?: string;
}

interface ChebiPayload {
  results?: ({ _source?: ChebiSource | null } | null)[] | null;
}

export class ChebiAdapter extends Adapter {
  get sourceName(): string {
    return "chebi";
  }

  get supportedConventions(): readonly string[] {
    return SUPPORTED_CONVENTIONS;
  }

  attribution(): string {
    return "ChEBI (CC BY 4.0)";
  }

  async fetchRecord(
    value: string,
    convention: string,
    { fetch, clock }: { fetch: Fetch; clock: Clock },
  ): Promise<Substance | null> {
    if (!this.supports(convention)) {
      throw new ResolverError(`chebi does not support the ${convention} convention`);
    }
    const body = await fetch.get(chebiUrl(value), {});
    if (body === null) return null;

    let payload: ChebiPayload | null;
    try {
      payload = JSON.parse(body) as ChebiPayload | null;
    } catch (error) {
      throw new ResolverError(`chebi returned malformed JSON: ${(error as Error).message}`);
    }
    const source = payload?.results?.[0]?._source;
    if (source === undefined || source === null) return null;
    return substanceFromSource(source, this.defaultProvenance(clock));
  }
}

function substanceFromSource(source: ChebiSource, provenance: Provenance): Substance | null {
  const identifiers: ResolverIdentifier[] = [];
  addResolverIdentifier(identifiers, source.chebi_accession, "chebi", provenance);
  addResolverIdentifier(identifiers, source.inchikey, "inchikey", provenance);
  addResolverIdentifier(identifiers, source.inchi, "inchi", provenance);
  addResolverIdentifier(identifiers, source.smiles, "canonical-smiles", provenance);
  if (identifiers.length === 0) return null;

  return new Substance(
    source.name ?? source.ascii_name ?? null,
    [],
    source.formula ?? null,
    toFloat(source.mass),
    identifiers,
    [],
    parseStructure(source.smiles),
  );
}
