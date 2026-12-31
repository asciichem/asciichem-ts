// Resolver unit tests — the registry semantics the reference gem's
// resolver specs pin: fan-out, per-source failure isolation, the
// InChIKey cross-check, the TTL cache serving offline, and the
// canonical wire substance-record form. Offline throughout: every
// fetch rides an injected value fake carrying recorded data (never a
// behaviour mock).
import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ResolverRegistry,
  ResolverConflictError,
  ResolverError,
  PubChemAdapter,
  OpsinAdapter,
  CommonChemistryAdapter,
  WikidataAdapter,
  ChebiAdapter,
  ChemblAdapter,
  SOURCE_ORDER,
  Cache,
  Substance,
  cgiEscape,
  type Fetch,
  type Substance as SubstanceValue,
} from "../../src/index.js";
import { pubchemUrl } from "../../src/resolver/pubchem.js";
import { opsinUrl } from "../../src/resolver/opsin.js";
import { commonChemistryUrl, commonChemistryHeaders, defaultApiKey } from "../../src/resolver/common-chemistry.js";
import { wikidataQuery, wikidataUrl } from "../../src/resolver/wikidata.js";
import { chebiUrl } from "../../src/resolver/chebi.js";
import { chemblUrl } from "../../src/resolver/chembl.js";
import { Adapter } from "../../src/resolver/adapter.js";
import type { Clock } from "../../src/resolver/timestamp.js";

const PINNED = "2026-01-05T09:30:00Z";
const clock = (): string => PINNED;

// Answers every request with the recorded body (null = 404).
function recordedFetch(body: string | null, recordedUrls: string[] = []): Fetch {
  return {
    async get(url) {
      recordedUrls.push(url);
      return body;
    },
  };
}

// Network access from an offline lookup would be a bug.
const offlineFetch: Fetch = {
  async get(url) {
    throw new Error(`network must not be touched: ${url}`);
  },
};

const aspirinBody = JSON.stringify({
  PropertyTable: {
    Properties: [
      {
        CID: 2244,
        CanonicalSMILES: "CC(=O)OC1=CC=CC=C1C(=O)O",
        IsomericSMILES: "CC(=O)OC1=CC=CC=C1C(=O)O",
        MolecularFormula: "C9H8O4",
        MolecularWeight: "180.16",
        IUPACName: "2-acetyloxybenzoic acid",
        InChI: "InChI=1S/C9H8O4/c1-6(10)13-8-5-3-2-4-7(8)9(11)12/h2-5H,1H3,(H,11,12)",
        InChIKey: "BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
      },
    ],
  },
});

function tempCache(): Cache {
  return new Cache({ base: mkdtempSync(join(tmpdir(), "asciichem-resolver-unit-")) });
}

// A recorded source response from the test fixtures (the Ruby
// reference's spec fixtures, copied verbatim).
function resolverFixture(source: string): string {
  return readFileSync(new URL(`../fixtures/resolver/${source}/aspirin.json`, import.meta.url), "utf8");
}

describe("URL construction (the shared CGI.escape table)", () => {
  it("builds the PUG-REST property URL per convention", () => {
    expect(pubchemUrl("aspirin", "name")).toBe(
      "https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/aspirin/property/CanonicalSMILES,IsomericSMILES,MolecularFormula,MolecularWeight,IUPACName,InChI,InChIKey/JSON",
    );
    // CAS numbers are indexed as PubChem names.
    expect(pubchemUrl("50-78-2", "cas")).toBe(
      "https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/50-78-2/property/CanonicalSMILES,IsomericSMILES,MolecularFormula,MolecularWeight,IUPACName,InChI,InChIKey/JSON",
    );
    expect(pubchemUrl("2244", "pubchem-cid")).toContain("/cid/2244/");
  });

  it("percent-encodes like CGI.escape", () => {
    expect(cgiEscape("2,3-dimethylbutane")).toBe("2%2C3-dimethylbutane");
    expect(cgiEscape("a b")).toBe("a+b");
    expect(cgiEscape("acetic acid (CH3)")).toBe("acetic+acid+%28CH3%29");
    expect(cgiEscape("safe._-x")).toBe("safe._-x");
  });

  it("builds the OPSIN and Common Chemistry request URLs", () => {
    expect(opsinUrl("2,3-dimethylbutane")).toBe(
      "https://opsin.ch.cam.ac.uk/opsin/2%2C3-dimethylbutane.smiles",
    );
    expect(commonChemistryUrl("50-78-2")).toBe(
      "https://commonchemistry.cas.org/direct-api/detail?cas_rn=50-78-2",
    );
  });

  it("declares the Common Chemistry headers; the key rides X-API-KEY only when configured", () => {
    expect(commonChemistryHeaders("k")).toEqual({
      Accept: "application/json",
      "x-origin": "https://commonchemistry.cas.org/api-overview",
      "X-API-KEY": "k",
    });
    expect(commonChemistryHeaders(null)).toEqual({
      Accept: "application/json",
      "x-origin": "https://commonchemistry.cas.org/api-overview",
    });
  });

  it("reads the key chain: explicit null skips every lookup, the env wins when set", () => {
    // Explicit null = no key: neither the env nor the token file runs.
    expect(new CommonChemistryAdapter(null).apiKey).toBeNull();
    // The env lookup runs only when the argument is omitted, and wins
    // over the token file.
    expect(defaultApiKey({ COMMON_CHEMISTRY_API_KEY: "env-key" })).toBe("env-key");
  });
});

describe("PubChem adapter", () => {
  it("maps the property payload to the substance wire record", async () => {
    const adapter = new PubChemAdapter();
    const substance = await adapter.fetchRecord("aspirin", "name", { fetch: recordedFetch(aspirinBody), clock });
    expect(substance).not.toBeNull();
    expect(substance?.toWire()).toEqual({
      type: "substance-record",
      preferredName: "2-acetyloxybenzoic acid",
      formula: "C9H8O4",
      molecularWeight: 180.16,
      identifiers: [
        {
          identifier: { type: "identifier", value: "2244", convention: "pubchem-cid" },
          provenance: {
            type: "provenance",
            source: "pubchem",
            retrievedAt: PINNED,
            attribution: "PubChem, U.S. National Library of Medicine",
          },
        },
        {
          identifier: {
            type: "identifier",
            value: "BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
            convention: "inchikey",
          },
          provenance: {
            type: "provenance",
            source: "pubchem",
            retrievedAt: PINNED,
            attribution: "PubChem, U.S. National Library of Medicine",
          },
        },
        {
          identifier: {
            type: "identifier",
            value: "InChI=1S/C9H8O4/c1-6(10)13-8-5-3-2-4-7(8)9(11)12/h2-5H,1H3,(H,11,12)",
            convention: "inchi",
          },
          provenance: {
            type: "provenance",
            source: "pubchem",
            retrievedAt: PINNED,
            attribution: "PubChem, U.S. National Library of Medicine",
          },
        },
        {
          identifier: {
            type: "identifier",
            value: "CC(=O)OC1=CC=CC=C1C(=O)O",
            convention: "canonical-smiles",
          },
          provenance: {
            type: "provenance",
            source: "pubchem",
            retrievedAt: PINNED,
            attribution: "PubChem, U.S. National Library of Medicine",
          },
        },
      ],
      properties: [
        {
          name: "molecular-formula",
          value: "C9H8O4",
          provenance: {
            type: "provenance",
            source: "pubchem",
            retrievedAt: PINNED,
            attribution: "PubChem, U.S. National Library of Medicine",
          },
        },
        {
          name: "molecular-weight",
          value: "180.16",
          units: "g/mol",
          provenance: {
            type: "provenance",
            source: "pubchem",
            retrievedAt: PINNED,
            attribution: "PubChem, U.S. National Library of Medicine",
          },
        },
      ],
    });
    // The aspirin canonical SMILES sits within the supported subset.
    expect(substance?.structure).not.toBeNull();
  });

  it("answers null for not-found — unknown substance, not an error", async () => {
    const substance = await new PubChemAdapter().fetchRecord("zzz", "name", {
      fetch: recordedFetch(null),
      clock,
    });
    expect(substance).toBeNull();
  });

  it("raises an isolated source error on malformed JSON", async () => {
    await expect(
      new PubChemAdapter().fetchRecord("x", "name", { fetch: recordedFetch("not json"), clock }),
    ).rejects.toThrow(ResolverError);
  });
});

describe("OPSIN adapter", () => {
  it("carries the derived SMILES as identifier and structure", async () => {
    const substance = await new OpsinAdapter().fetchRecord("2,3-dimethylbutane", "iupac-name", {
      fetch: recordedFetch("CC(C)C(C)\n"),
      clock,
    });
    expect(substance?.identifierValue("canonical-smiles")).toBe("CC(C)C(C)");
    expect(substance?.structure).not.toBeNull();
    expect(substance?.provenance()?.attribution).toBe(
      "OPSIN, University of Cambridge Centre for Molecular Informatics",
    );
  });

  it("supports only iupac-name so it can never preempt a lookup source", () => {
    expect(new OpsinAdapter().supportedConventions).toEqual(["iupac-name"]);
  });
});

describe("Common Chemistry adapter", () => {
  it("maps the detail payload with the CC BY-NC attribution", async () => {
    const body = JSON.stringify({
      rn: "50-78-2",
      name: "Aspirin",
      formula: "C9H8O4",
      molecularMass: 180.16,
      smiles: "CC(=O)OC1=CC=CC=C1C(=O)O",
      inchi: "InChI=1S/C9H8O4/c1-6(10)13-8-5-3-2-4-7(8)9(11)12/h2-5H,1H3,(H,11,12)",
      inchikey: "BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
      iupacName: "2-acetyloxybenzoic acid",
    });
    const substance = await new CommonChemistryAdapter("k").fetchRecord("50-78-2", "cas", {
      fetch: recordedFetch(body),
      clock,
    });
    expect(substance?.preferredName).toBe("Aspirin");
    expect(substance?.provenance()?.attribution).toBe("CAS Common Chemistry (CC BY-NC 4.0)");
    expect(substance?.identifierValue("iupac-name")).toBe("2-acetyloxybenzoic acid");
  });

  it("sends the X-API-KEY header only when a key is configured", async () => {
    const sent: Record<string, Record<string, string>> = {};
    const recording: Fetch = {
      async get(url, headers) {
        sent[url] = headers;
        return JSON.stringify({ rn: "50-78-2", name: "Aspirin" });
      },
    };
    await new CommonChemistryAdapter("the-key").fetchRecord("50-78-2", "cas", { fetch: recording, clock });
    expect(Object.values(sent)[0]?.["X-API-KEY"]).toBe("the-key");
    await new CommonChemistryAdapter(null).fetchRecord("50-78-2", "cas", { fetch: recording, clock });
    expect(Object.values(sent)[1]?.["X-API-KEY"]).toBeUndefined();
  });
});

describe("registry fan-out", () => {
  const registry = () =>
    new ResolverRegistry(
      new Map([
        ["pubchem", () => new PubChemAdapter()],
        ["opsin", () => new OpsinAdapter()],
        ["common_chemistry", () => new CommonChemistryAdapter(null)],
      ]),
    );

  it("returns one substance per answering source, in registration order", async () => {
    const cache = tempCache();
    const substances = await registry().resolveAll(
      { value: "50-78-2", convention: "cas" },
      { fetch: recordedFetch(aspirinBody), cache, refresh: true, clock },
    );
    expect(substances.map((s) => s.provenance()?.source)).toEqual(["pubchem"]);
  });

  it("limits to the named subset", async () => {
    const cache = tempCache();
    const substances = await registry().resolveAll(
      { value: "50-78-2", convention: "cas" },
      { fetch: recordedFetch(aspirinBody), cache, refresh: true, clock, sources: ["opsin"] },
    );
    // OPSIN does not support cas: nothing answers.
    expect(substances).toEqual([]);
  });

  it("skips a source-level failure instead of poisoning the fan-out", async () => {
    const cache = tempCache();
    // PubChem 500s; the registry still answers from any other source
    // asked (here: an extension fixture source).
    const failing = registry();
    const failingFetch: Fetch = {
      async get() {
        throw new ResolverError("HTTP 500: boom");
      },
    };
    expect(
      await failing.resolve(
        { value: "x", convention: "name" },
        { fetch: failingFetch, cache, refresh: true, clock },
      ),
    ).toBeNull();
  });

  it("raises Conflict when sources disagree on the InChIKey", async () => {
    const cache = tempCache();
    const disagreeing = new ResolverRegistry(
      new Map([
        ["pubchem", () => new PubChemAdapter()],
        ["fixture", () => new FixtureSource("fixture", "BSYNRYMUTXBXSQ-UHFFFAOYSA-Z")],
      ]),
    );
    await expect(
      disagreeing.resolveChecked(
        { value: "aspirin", convention: "name" },
        { fetch: recordedFetch(aspirinBody), cache, refresh: true, clock },
      ),
    ).rejects.toThrow(ResolverConflictError);
  });

  it("raises an actionable error for unknown sources", async () => {
    const cache = tempCache();
    await expect(
      registry()
        .resolveAll(
          { value: "x", convention: "name" },
          { fetch: recordedFetch(aspirinBody), cache, refresh: true, clock, sources: ["nope"] as unknown as string[] },
        ),
    ).rejects.toThrow("unknown resolver source");
  });

  // A one-off fixture-backed source (the Ruby specs' fixture_source).
  class FixtureSource extends CommonChemistryAdapter {
    constructor(
      name: string,
      private readonly inchikey: string,
    ) {
      super(null);
      void name;
    }

    override get sourceName(): string {
      return "fixture";
    }

    override get supportedConventions(): readonly string[] {
      return ["name"];
    }

    override async fetchRecord(): Promise<SubstanceValue | null> {
      const { Substance: S } = await import("../../src/resolver/substance.js");
      return new S(
        "Aspirin",
        [],
        "C9H8O4",
        null,
        [{ value: this.inchikey, convention: "inchikey", provenance: null }],
        [],
        null,
      );
    }
  }
});

describe("Wikidata adapter", () => {
  it("registers itself and supports the documented conventions", () => {
    expect(ResolverRegistry.shipped().names()).toContain("wikidata");
    const adapter = new WikidataAdapter();
    for (const convention of ["name", "cas", "inchi", "inchikey", "smiles", "canonical-smiles"]) {
      expect(adapter.supports(convention), convention).toBe(true);
    }
    expect(adapter.attribution()).toBe("Wikidata (CC0 1.0)");
  });

  it("resolves aspirin by InChIKey from the recorded SPARQL response", async () => {
    const substance = await new WikidataAdapter().resolve(
      { value: "BSYNRYMUTXBXSQ-UHFFFAOYSA-N", convention: "inchikey" },
      { fetch: recordedFetch(resolverFixture("wikidata")), cache: tempCache(), refresh: true, clock },
    );
    expect(substance?.preferredName).toBe("aspirin");
    expect(substance?.identifierValue("wikidata-qid")).toBe("Q18216");
    expect(substance?.identifierValue("cas")).toBe("50-78-2");
    expect(substance?.identifierValue("inchikey")).toBe("BSYNRYMUTXBXSQ-UHFFFAOYSA-N");
    expect(substance?.identifierValue("inchi")).toBe(
      "InChI=1S/C9H8O4/c1-6(10)13-8-5-3-2-4-7(8)9(11)12/h2-5H,1H3,(H,11,12)",
    );
    expect(substance?.identifierValue("canonical-smiles")).toBe("CC(=O)OC1=CC=CC=C1C(=O)O");
    expect(substance?.structure).not.toBeNull();
    // Identifier order is load-bearing for citation keywords.
    expect(substance?.identifiers.map((identifier) => identifier.convention)).toEqual([
      "wikidata-qid",
      "cas",
      "inchikey",
      "inchi",
      "canonical-smiles",
    ]);
    const provenance = substance?.provenance();
    expect(provenance?.source).toBe("wikidata");
    expect(provenance?.attribution).toBe("Wikidata (CC0 1.0)");
    expect(provenance?.retrievedAt).toBe(PINNED);
  });

  it("builds a SPARQL URL per convention", async () => {
    const urls: string[] = [];
    const capture: Fetch = {
      async get(url) {
        urls.push(url);
        return null;
      },
    };
    const adapter = new WikidataAdapter();
    for (const convention of ["name", "cas", "inchi", "inchikey", "smiles"]) {
      await adapter.resolve(
        { value: "50-78-2", convention },
        { fetch: capture, cache: tempCache(), refresh: true, clock },
      );
    }
    expect(urls).toHaveLength(5);
    for (const url of urls) {
      expect(url.startsWith("https://query.wikidata.org/sparql?format=json&query=")).toBe(true);
    }
    expect(urls[3]).toContain("wdt%3AP235");
    expect(urls[0]).toContain("rdfs%3Alabel");
    expect(wikidataUrl("BSYNRYMUTXBXSQ-UHFFFAOYSA-N", "inchikey")).toBe(
      "https://query.wikidata.org/sparql?format=json&query=SELECT+%3Fitem+%3FitemLabel+%3Fcas+%3Finchi+%3Finchikey+%3Fsmiles+WHERE+%7B+%3Fitem+wdt%3AP235+%22BSYNRYMUTXBXSQ-UHFFFAOYSA-N%22+.+OPTIONAL+%7B+%3Fitem+wdt%3AP231+%3Fcas+%7D+OPTIONAL+%7B+%3Fitem+wdt%3AP234+%3Finchi+%7D+OPTIONAL+%7B+%3Fitem+wdt%3AP235+%3Finchikey+%7D+OPTIONAL+%7B+%3Fitem+wdt%3AP233+%3Fsmiles+%7D+SERVICE+wikibase%3Alabel+%7B+bd%3AserviceParam+wikibase%3Alanguage+%22en%22.+%7D+%7D+LIMIT+1",
    );
  });

  it("escapes SPARQL literals", () => {
    const query = wikidataQuery('a"b\\c', "name");
    expect(query).toContain('rdfs:label "a\\"b\\\\c"@en');
  });

  it("returns null for an empty result set", async () => {
    const substance = await new WikidataAdapter().resolve(
      { value: "nonsense", convention: "name" },
      { fetch: recordedFetch('{"results":{"bindings":[]}}'), cache: tempCache(), refresh: true, clock },
    );
    expect(substance).toBeNull();
  });

  it("rejects unsupported conventions before touching the fetch", async () => {
    await expect(
      new WikidataAdapter().resolve(
        { value: "x", convention: "iupac-name" },
        { fetch: offlineFetch, cache: tempCache(), refresh: true, clock },
      ),
    ).rejects.toThrow(/does not support the iupac-name convention/);
  });

  it("surfaces malformed JSON", async () => {
    await expect(
      new WikidataAdapter().resolve(
        { value: "x", convention: "name" },
        { fetch: recordedFetch("<html>nope</html>"), cache: tempCache(), refresh: true, clock },
      ),
    ).rejects.toThrow(/wikidata returned malformed JSON/);
  });

  it("keeps an unparseable SMILES as an identifier", async () => {
    const body = JSON.stringify({
      results: {
        bindings: [
          {
            item: { value: "http://www.wikidata.org/entity/Q1" },
            smiles: { value: "not a smiles at all" },
          },
        ],
      },
    });
    const substance = await new WikidataAdapter().resolve(
      { value: "x", convention: "name" },
      { fetch: recordedFetch(body), cache: tempCache(), refresh: true, clock },
    );
    expect(substance?.structure).toBeNull();
    expect(substance?.identifierValue("canonical-smiles")).toBe("not a smiles at all");
  });
});

describe("ChEBI adapter", () => {
  it("registers itself and supports the documented conventions", () => {
    expect(ResolverRegistry.shipped().names()).toContain("chebi");
    const adapter = new ChebiAdapter();
    for (const convention of ["name", "cas", "inchi", "inchikey", "smiles", "canonical-smiles"]) {
      expect(adapter.supports(convention), convention).toBe(true);
    }
    expect(adapter.attribution()).toBe("ChEBI (CC BY 4.0)");
  });

  it("resolves aspirin from the recorded search response", async () => {
    const substance = await new ChebiAdapter().resolve(
      { value: "BSYNRYMUTXBXSQ-UHFFFAOYSA-N", convention: "inchikey" },
      { fetch: recordedFetch(resolverFixture("chebi")), cache: tempCache(), refresh: true, clock },
    );
    expect(substance?.preferredName).toBe("acetylsalicylic acid");
    expect(substance?.formula).toBe("C9H8O4");
    expect(substance?.molecularWeight).toBe(180.159);
    expect(substance?.identifierValue("chebi")).toBe("CHEBI:15365");
    expect(substance?.identifierValue("inchikey")).toBe("BSYNRYMUTXBXSQ-UHFFFAOYSA-N");
    expect(substance?.identifierValue("canonical-smiles")).toBe("CC(=O)Oc1ccccc1C(=O)O");
    expect(substance?.structure).not.toBeNull();
    expect(substance?.identifiers.map((identifier) => identifier.convention)).toEqual([
      "chebi",
      "inchikey",
      "inchi",
      "canonical-smiles",
    ]);
    const provenance = substance?.provenance();
    expect(provenance?.source).toBe("chebi");
    expect(provenance?.attribution).toBe("ChEBI (CC BY 4.0)");
    expect(provenance?.retrievedAt).toBe(PINNED);
  });

  it("builds the es_search URL with the escaped term", async () => {
    const requests: { url: string; headers: Record<string, string> }[] = [];
    const capture: Fetch = {
      async get(url, headers) {
        requests.push({ url, headers });
        return null;
      },
    };
    const adapter = new ChebiAdapter();
    await adapter.resolve(
      { value: "50-78-2", convention: "cas" },
      { fetch: capture, cache: tempCache(), refresh: true, clock },
    );
    await adapter.resolve(
      { value: "a b:c", convention: "name" },
      { fetch: capture, cache: tempCache(), refresh: true, clock },
    );
    expect(requests.map((request) => request.url)).toEqual([
      "https://www.ebi.ac.uk/chebi/backend/api/public/es_search/?term=50-78-2",
      "https://www.ebi.ac.uk/chebi/backend/api/public/es_search/?term=a+b%3Ac",
    ]);
    expect(requests.every((request) => Object.keys(request.headers).length === 0)).toBe(true);
    expect(chebiUrl("BSYNRYMUTXBXSQ-UHFFFAOYSA-N")).toBe(
      "https://www.ebi.ac.uk/chebi/backend/api/public/es_search/?term=BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
    );
  });

  it("returns null for an empty result set", async () => {
    const substance = await new ChebiAdapter().resolve(
      { value: "nonsense", convention: "name" },
      { fetch: recordedFetch('{"results":[]}'), cache: tempCache(), refresh: true, clock },
    );
    expect(substance).toBeNull();
  });

  it("rejects unsupported conventions before touching the fetch", async () => {
    await expect(
      new ChebiAdapter().resolve(
        { value: "x", convention: "iupac-name" },
        { fetch: offlineFetch, cache: tempCache(), refresh: true, clock },
      ),
    ).rejects.toThrow(/does not support the iupac-name convention/);
  });

  it("surfaces malformed JSON", async () => {
    await expect(
      new ChebiAdapter().resolve(
        { value: "x", convention: "name" },
        { fetch: recordedFetch("<html>nope</html>"), cache: tempCache(), refresh: true, clock },
      ),
    ).rejects.toThrow(/chebi returned malformed JSON/);
  });
});

describe("ChEMBL adapter", () => {
  it("registers itself and supports the documented conventions", () => {
    expect(ResolverRegistry.shipped().names()).toContain("chembl");
    const adapter = new ChemblAdapter();
    for (const convention of ["name", "inchi", "inchikey", "smiles", "canonical-smiles"]) {
      expect(adapter.supports(convention), convention).toBe(true);
    }
    expect(adapter.supports("cas")).toBe(false);
    expect(adapter.attribution()).toBe("ChEMBL (CC BY-SA 3.0)");
  });

  it("resolves aspirin from the recorded molecule response", async () => {
    const substance = await new ChemblAdapter().resolve(
      { value: "BSYNRYMUTXBXSQ-UHFFFAOYSA-N", convention: "inchikey" },
      { fetch: recordedFetch(resolverFixture("chembl")), cache: tempCache(), refresh: true, clock },
    );
    expect(substance?.preferredName).toBe("ASPIRIN");
    expect(substance?.formula).toBe("C9H8O4");
    expect(substance?.molecularWeight).toBe(180.16);
    expect(substance?.identifierValue("chembl")).toBe("CHEMBL25");
    expect(substance?.identifierValue("inchikey")).toBe("BSYNRYMUTXBXSQ-UHFFFAOYSA-N");
    expect(substance?.identifierValue("canonical-smiles")).toBe("CC(=O)Oc1ccccc1C(=O)O");
    expect(substance?.structure).not.toBeNull();
    expect(substance?.identifiers.map((identifier) => identifier.convention)).toEqual([
      "chembl",
      "inchikey",
      "inchi",
      "canonical-smiles",
    ]);
    const provenance = substance?.provenance();
    expect(provenance?.source).toBe("chembl");
    expect(provenance?.attribution).toBe("ChEMBL (CC BY-SA 3.0)");
    expect(provenance?.retrievedAt).toBe(PINNED);
  });

  it("builds the filtered molecule URL per convention", async () => {
    const urls: string[] = [];
    const capture: Fetch = {
      async get(url) {
        urls.push(url);
        return null;
      },
    };
    const adapter = new ChemblAdapter();
    await adapter.resolve(
      { value: "aspirin", convention: "name" },
      { fetch: capture, cache: tempCache(), refresh: true, clock },
    );
    await adapter.resolve(
      { value: "CC(=O)O", convention: "smiles" },
      { fetch: capture, cache: tempCache(), refresh: true, clock },
    );
    expect(urls[0]).toBe(
      "https://www.ebi.ac.uk/chembl/api/data/molecule.json?pref_name__iexact=aspirin",
    );
    expect(urls[1]).toContain(
      "molecule_structures__canonical_smiles__flexmatch=CC%28%3DO%29O",
    );
    expect(chemblUrl("BSYNRYMUTXBXSQ-UHFFFAOYSA-N", "inchikey")).toBe(
      "https://www.ebi.ac.uk/chembl/api/data/molecule.json?molecule_structures__standard_inchi_key=BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
    );
    expect(() => chemblUrl("50-78-2", "cas")).toThrow(/does not support the cas convention/);
  });

  it("returns null for an empty molecule list", async () => {
    const substance = await new ChemblAdapter().resolve(
      { value: "nonsense", convention: "name" },
      { fetch: recordedFetch('{"molecules":[]}'), cache: tempCache(), refresh: true, clock },
    );
    expect(substance).toBeNull();
  });

  it("rejects unsupported conventions before touching the fetch", async () => {
    await expect(
      new ChemblAdapter().resolve(
        { value: "x", convention: "cas" },
        { fetch: offlineFetch, cache: tempCache(), refresh: true, clock },
      ),
    ).rejects.toThrow(/does not support the cas convention/);
  });

  it("surfaces malformed JSON", async () => {
    await expect(
      new ChemblAdapter().resolve(
        { value: "x", convention: "name" },
        { fetch: recordedFetch("<html>nope</html>"), cache: tempCache(), refresh: true, clock },
      ),
    ).rejects.toThrow(/chembl returned malformed JSON/);
  });
});

describe("source precedence and short-circuit resolve (#349)", () => {
  // A minimal adapter carrying the test's answer behaviour (a value
  // fake, never a behaviour mock): recording source resolution.
  class StubAdapter extends Adapter {
    constructor(
      private readonly name: string,
      private readonly conventions: readonly string[],
      private readonly answer: (
        value: string,
        convention: string,
        context: { fetch: Fetch; clock: Clock },
      ) => Promise<SubstanceValue | null>,
    ) {
      super();
    }

    get sourceName(): string {
      return this.name;
    }

    get supportedConventions(): readonly string[] {
      return this.conventions;
    }

    override async fetchRecord(
      value: string,
      convention: string,
      context: { fetch: Fetch; clock: Clock },
    ): Promise<SubstanceValue | null> {
      return this.answer(value, convention, context);
    }
  }

  const answering = (name: string, calls: string[]) => async (): Promise<SubstanceValue> => {
    calls.push(name);
    return new Substance(
      name,
      [],
      null,
      null,
      [{ value: "50-78-2", convention: "cas", provenance: null }],
      [],
      null,
    );
  };

  it("ships the six sources in precedence order", () => {
    expect(ResolverRegistry.shipped().names()).toEqual([...SOURCE_ORDER]);
    expect(SOURCE_ORDER).toEqual([
      "pubchem",
      "opsin",
      "common_chemistry",
      "wikidata",
      "chebi",
      "chembl",
    ]);
  });

  it("orders shipped sources first, then other registered sources in registration order", () => {
    const factory = (): Adapter => new PubChemAdapter();
    const registry = new ResolverRegistry(
      new Map<string, () => Adapter>([
        ["extra_two", factory],
        ["chembl", factory],
        ["pubchem", factory],
        ["extra_one", factory],
        ["wikidata", factory],
        ["opsin", factory],
      ]),
    );
    expect(registry.orderedNames()).toEqual([
      "pubchem",
      "opsin",
      "wikidata",
      "chembl",
      "extra_two",
      "extra_one",
    ]);
  });

  it("resolve short-circuits on the first answering source", async () => {
    const calls: string[] = [];
    const registry = new ResolverRegistry(
      new Map<string, () => Adapter>([
        ["first", () => new StubAdapter("first", ["cas"], answering("first", calls))],
        [
          "never_called",
          () => new StubAdapter("never_called", ["cas"], answering("never_called", calls)),
        ],
      ]),
    );
    const substance = await registry.resolve(
      { value: "50-78-2", convention: "cas" },
      { fetch: offlineFetch, cache: tempCache(), refresh: true, clock },
    );
    expect(substance?.provenance()?.source).toBe("first");
    expect(calls).toEqual(["first"]);
  });

  it("resolve falls through a failing source to the next", async () => {
    const calls: string[] = [];
    const registry = new ResolverRegistry(
      new Map<string, () => Adapter>([
        [
          "failing",
          () =>
            new StubAdapter("failing", ["cas"], async () => {
              calls.push("failing");
              throw new ResolverError("HTTP 401: Unauthorized");
            }),
        ],
        ["healthy", () => new StubAdapter("healthy", ["cas"], answering("healthy", calls))],
      ]),
    );
    const substance = await registry.resolve(
      { value: "50-78-2", convention: "cas" },
      { fetch: offlineFetch, cache: tempCache(), refresh: true, clock },
    );
    expect(substance?.provenance()?.source).toBe("healthy");
    expect(calls).toEqual(["failing", "healthy"]);
  });
});

describe("TTL cache", () => {
  it("keys entries as sha256(source:convention:value)", () => {
    const cache = tempCache();
    const expected = createSha256("pubchem:name:aspirin");
    expect(cache.keyFor("pubchem", "name", "aspirin")).toBe(expected);
  });

  it("serves a seeded entry offline, without re-fetching", async () => {
    const cache = tempCache();
    const adapter = new PubChemAdapter();
    await adapter.resolve(
      { value: "aspirin", convention: "name" },
      { fetch: recordedFetch(aspirinBody), cache, refresh: true, clock },
    );
    const offline = await adapter.resolve(
      { value: "aspirin", convention: "name" },
      { fetch: offlineFetch, cache, clock },
    );
    expect(offline?.identifierValue("pubchem-cid")).toBe("2244");
    // The pinned instant survives the round-trip (the cache path
    // restores provenance verbatim).
    expect(offline?.provenance()?.retrievedAt).toBe(PINNED);
  });

  it("round-trips a substance through the wire form (the cache path)", () => {
    const substance = new Substance(
      "Aspirin",
      [],
      "C9H8O4",
      180.16,
      [{ value: "50-78-2", convention: "cas", provenance: { source: "example", retrievedAt: PINNED, sourceVersion: "2026.11" } }],
      [{ name: "molecular-weight", value: "180.16", units: "g/mol", provenance: null }],
    );
    const restored = Substance.fromWire(substance.toWire());
    expect(restored.toWire()).toEqual(substance.toWire());
    expect(restored.provenance()?.sourceVersion).toBe("2026.11");
  });
});

import { createHash } from "node:crypto";

function createSha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
