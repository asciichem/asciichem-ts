// ChEMBL source adapter (#349) — the TypeScript mirror of
// AsciiChem::Resolver::Chembl: the ChEMBL molecule resource
// (https://www.ebi.ac.uk/chembl/api/data/molecule.json). One
// filtered request per resolution: pref_name for names,
// standard_inchi_key / standard_inchi for InChI keys and strings,
// canonical_smiles flexmatch for SMILES. CC BY-SA 3.0 licence.
//
// Citation profile: publisher EMBL-EBI, entry link
// https://www.ebi.ac.uk/chembl/compound_report_card/{chembl_id}/,
// identifier "ChEMBL {chembl_id}".
import { ResolverError, Adapter, addResolverIdentifier, cgiEscape, parseStructure, toFloat, type Fetch } from "./adapter.js";
import type { Clock } from "./timestamp.js";
import { Substance, type Provenance, type ResolverIdentifier } from "./substance.js";

const BASE = "https://www.ebi.ac.uk/chembl/api/data/molecule.json";

const PARAMS: Record<string, string> = {
  name: "pref_name__iexact",
  inchi: "molecule_structures__standard_inchi",
  inchikey: "molecule_structures__standard_inchi_key",
  smiles: "molecule_structures__canonical_smiles__flexmatch",
  "canonical-smiles": "molecule_structures__canonical_smiles__flexmatch",
};

const SUPPORTED_CONVENTIONS = ["name", "inchi", "inchikey", "smiles", "canonical-smiles"] as const;

// The request URL for (value, convention) — the corpus's resolver
// family pins this string byte-exactly (shared CGI.escape table).
export function chemblUrl(value: string, convention: string): string {
  const param = PARAMS[convention];
  if (param === undefined) {
    throw new ResolverError(`chembl does not support the ${convention} convention`);
  }
  return `${BASE}?${param}=${cgiEscape(value)}`;
}

interface ChemblMolecule {
  molecule_chembl_id?: string;
  pref_name?: string;
  molecule_structures?: {
    standard_inchi_key?: string;
    standard_inchi?: string;
    canonical_smiles?: string;
  } | null;
  molecule_properties?: {
    full_molformula?: string;
    full_mwt?: string | number | null;
  } | null;
}

interface ChemblPayload {
  molecules?: (ChemblMolecule | null)[] | null;
}

export class ChemblAdapter extends Adapter {
  get sourceName(): string {
    return "chembl";
  }

  get supportedConventions(): readonly string[] {
    return SUPPORTED_CONVENTIONS;
  }

  attribution(): string {
    return "ChEMBL (CC BY-SA 3.0)";
  }

  async fetchRecord(
    value: string,
    convention: string,
    { fetch, clock }: { fetch: Fetch; clock: Clock },
  ): Promise<Substance | null> {
    // chemblUrl validates the convention before any request is made.
    const body = await fetch.get(chemblUrl(value, convention), {});
    if (body === null) return null;

    let payload: ChemblPayload | null;
    try {
      payload = JSON.parse(body) as ChemblPayload | null;
    } catch (error) {
      throw new ResolverError(`chembl returned malformed JSON: ${(error as Error).message}`);
    }
    const molecule = payload?.molecules?.[0];
    if (molecule === undefined || molecule === null) return null;
    return substanceFromMolecule(molecule, this.defaultProvenance(clock));
  }
}

function substanceFromMolecule(molecule: ChemblMolecule, provenance: Provenance): Substance | null {
  const structures = molecule.molecule_structures ?? {};
  const properties = molecule.molecule_properties ?? {};
  const identifiers: ResolverIdentifier[] = [];
  addResolverIdentifier(identifiers, molecule.molecule_chembl_id, "chembl", provenance);
  addResolverIdentifier(identifiers, structures.standard_inchi_key, "inchikey", provenance);
  addResolverIdentifier(identifiers, structures.standard_inchi, "inchi", provenance);
  addResolverIdentifier(identifiers, structures.canonical_smiles, "canonical-smiles", provenance);
  if (identifiers.length === 0) return null;

  return new Substance(
    molecule.pref_name ?? null,
    [],
    properties.full_molformula ?? null,
    toFloat(properties.full_mwt),
    identifiers,
    [],
    parseStructure(structures.canonical_smiles),
  );
}
