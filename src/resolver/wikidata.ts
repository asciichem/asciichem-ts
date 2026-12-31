// Wikidata source adapter (#349) — the TypeScript mirror of
// AsciiChem::Resolver::Wikidata: entity lookup over the Wikidata Query
// Service (SPARQL). One query per resolution, keyed by the chemical
// properties: P231 CAS, P233 canonical SMILES, P234 InChI, P235
// InChIKey; names match the English label. CC0 licence.
//
// Citation profile: publisher Wikimedia Foundation, entity link
// https://www.wikidata.org/wiki/{qid}, identifier "Wikidata {qid}".
import { ResolverError, Adapter, addResolverIdentifier, cgiEscape, parseStructure, type Fetch } from "./adapter.js";
import type { Clock } from "./timestamp.js";
import { Substance, type Provenance, type ResolverIdentifier } from "./substance.js";

const BASE = "https://query.wikidata.org/sparql";

const FILTERS: Record<string, string> = {
  name: '?item rdfs:label "%<value>s"@en .',
  cas: '?item wdt:P231 "%<value>s" .',
  inchi: '?item wdt:P234 "%<value>s" .',
  inchikey: '?item wdt:P235 "%<value>s" .',
  smiles: '?item wdt:P233 "%<value>s" .',
  "canonical-smiles": '?item wdt:P233 "%<value>s" .',
};

const QUERY =
  "SELECT ?item ?itemLabel ?cas ?inchi ?inchikey ?smiles WHERE { %<filter>s " +
  "OPTIONAL { ?item wdt:P231 ?cas } OPTIONAL { ?item wdt:P234 ?inchi } " +
  "OPTIONAL { ?item wdt:P235 ?inchikey } OPTIONAL { ?item wdt:P233 ?smiles } " +
  'SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } } LIMIT 1';

function escapeLiteral(value: string): string {
  return value.replace(/["\\]/g, (char) => `\\${char}`);
}

// The SPARQL query for (convention, value). Escaped literal values and
// filter clauses are substituted with replacer functions so `$` in a
// value is never interpreted as a replacement pattern.
export function wikidataQuery(value: string, convention: string): string {
  const filter = FILTERS[convention];
  if (filter === undefined) {
    throw new ResolverError(`wikidata does not support the ${convention} convention`);
  }
  const filterClause = filter.replace("%<value>s", () => escapeLiteral(value));
  return QUERY.replace("%<filter>s", () => filterClause);
}

// The request URL for (value, convention) — the corpus's resolver
// family pins this string byte-exactly (shared CGI.escape table).
export function wikidataUrl(value: string, convention: string): string {
  return `${BASE}?format=json&query=${cgiEscape(wikidataQuery(value, convention))}`;
}

type SparqlBinding = Record<string, { value?: string } | undefined>;

interface SparqlResponse {
  results?: { bindings?: SparqlBinding[] } | null;
}

function valueOf(binding: SparqlBinding, key: string): string | undefined {
  return binding[key]?.value;
}

export class WikidataAdapter extends Adapter {
  get sourceName(): string {
    return "wikidata";
  }

  get supportedConventions(): readonly string[] {
    return ["name", "cas", "inchi", "inchikey", "smiles", "canonical-smiles"];
  }

  attribution(): string {
    return "Wikidata (CC0 1.0)";
  }

  async fetchRecord(
    value: string,
    convention: string,
    { fetch, clock }: { fetch: Fetch; clock: Clock },
  ): Promise<Substance | null> {
    // urlFor validates the convention before any request is made.
    const body = await fetch.get(wikidataUrl(value, convention), {});
    if (body === null) return null;

    let payload: SparqlResponse | null;
    try {
      payload = JSON.parse(body) as SparqlResponse | null;
    } catch (error) {
      throw new ResolverError(`wikidata returned malformed JSON: ${(error as Error).message}`);
    }
    const binding = payload?.results?.bindings?.[0];
    if (binding === undefined) return null;
    return substanceFromBinding(binding, this.defaultProvenance(clock));
  }
}

function substanceFromBinding(binding: SparqlBinding, provenance: Provenance): Substance | null {
  const item = valueOf(binding, "item");
  const qid = item === undefined || item === "" ? undefined : item.split("/").at(-1);
  const identifiers: ResolverIdentifier[] = [];
  addResolverIdentifier(identifiers, qid, "wikidata-qid", provenance);
  addResolverIdentifier(identifiers, valueOf(binding, "cas"), "cas", provenance);
  addResolverIdentifier(identifiers, valueOf(binding, "inchikey"), "inchikey", provenance);
  addResolverIdentifier(identifiers, valueOf(binding, "inchi"), "inchi", provenance);
  const smiles = valueOf(binding, "smiles");
  addResolverIdentifier(identifiers, smiles, "canonical-smiles", provenance);
  if (identifiers.length === 0) return null;

  return new Substance(
    valueOf(binding, "itemLabel") ?? null,
    [],
    null,
    null,
    identifiers,
    [],
    parseStructure(smiles),
  );
}
