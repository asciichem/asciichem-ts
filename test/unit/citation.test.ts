// Citation unit tests — the reference gem's citation spec semantics:
// profiles per source, the InChIKey-anchored identifier keywords, the
// provenance note (licence terms survive into the document), and the
// no-provenance rejection. The corpus's citation.json goldens gate the
// exact bytes; these tests pin the payload shapes behind them.
import { describe, expect, it } from "vitest";
import {
  Substance,
  buildBibitem,
  bibitemToXml,
  citationXml,
  citationBibtex,
  citationCslJson,
  citationRis,
  citationWrite,
  CitationError,
  CITATION_FORMATS,
} from "../../src/index.js";

const PINNED = "2026-01-05T09:30:00Z";

function pubchemAspirin(): Substance {
  return Substance.fromWire({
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
    ],
  });
}

describe("bibitem payload", () => {
  it("profiles pubchem: NCBI publisher, compound link, CID docidentifier", () => {
    const payload = buildBibitem(pubchemAspirin());
    expect(payload.bibitemType).toBe("dataset");
    expect(payload.title).toBe(
      "2-acetyloxybenzoic acid - PubChem, U.S. National Library of Medicine substance record",
    );
    expect(payload.docidentifierType).toBe("pubchem");
    expect(payload.docidentifier).toBe("PubChem CID 2244");
    expect(payload.link).toBe("https://pubchem.ncbi.nlm.nih.gov/compound/2244");
    expect(payload.accessedOn).toBe("2026-01-05");
    expect(payload.keywords).toEqual([
      "pubchem-cid=2244",
      "inchikey=BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
    ]);
    expect(payload.note).toBe("Retrieved from pubchem; PubChem, U.S. National Library of Medicine");
  });

  it("profiles common_chemistry: CAS publisher, detail link, CAS RN docidentifier", () => {
    const substance = Substance.fromWire({
      type: "substance-record",
      preferredName: "Aspirin",
      identifiers: [
        {
          identifier: { type: "identifier", value: "50-78-2", convention: "cas" },
          provenance: {
            type: "provenance",
            source: "common_chemistry",
            retrievedAt: PINNED,
            attribution: "CAS Common Chemistry (CC BY-NC 4.0)",
          },
        },
      ],
    });
    const payload = buildBibitem(substance);
    expect(payload.publisher).toBe("CAS Common Chemistry");
    expect(payload.link).toBe("https://commonchemistry.cas.org/detail?cas_rn=50-78-2");
    expect(payload.docidentifier).toBe("CAS RN 50-78-2");
    // The CC BY-NC line must survive into the rendered document.
    expect(payload.note).toBe("Retrieved from common_chemistry; CAS Common Chemistry (CC BY-NC 4.0)");
  });

  it("falls back to the substance's own provenance for unknown sources", () => {
    const substance = Substance.fromWire({
      type: "substance-record",
      identifiers: [
        {
          identifier: { type: "identifier", value: "50-78-2", convention: "cas" },
          provenance: {
            type: "provenance",
            source: "example",
            retrievedAt: PINNED,
            sourceVersion: "2026.11",
            attribution: "Example Data Source",
          },
        },
      ],
    });
    const payload = buildBibitem(substance);
    expect(payload.publisher).toBe("example");
    expect(payload.docidentifierType).toBe("example");
    expect(payload.docidentifier).toBe("cas: 50-78-2");
    expect(payload.link).toBeNull();
    expect(payload.note).toBe("Retrieved from example; version 2026.11; Example Data Source");
  });

  it("drops the note when it would say nothing beyond the source name", () => {
    const substance = Substance.fromWire({
      type: "substance-record",
      identifiers: [
        {
          identifier: { type: "identifier", value: "50-78-2", convention: "cas" },
          provenance: { type: "provenance", source: "example", retrievedAt: PINNED },
        },
      ],
    });
    expect(buildBibitem(substance).note).toBeNull();
  });

  it("rejects a substance without provenance — not citable", () => {
    const substance = new Substance("hand-built", [], "H2O", null, [], []);
    expect(() => buildBibitem(substance)).toThrow(CitationError);
    expect(() => buildBibitem(substance)).toThrow(
      "substance has no provenance - resolve it first (AsciiChem::Resolver)",
    );
  });

  it("falls back through the title base to Substance when nothing names it", () => {
    // No preferred name, no cas, no inchikey — the title base is the
    // "Substance" fallback.
    const anonymous = new Substance(
      null,
      [],
      null,
      null,
      [
        {
          value: "x",
          convention: "cid",
          provenance: { source: "example", retrievedAt: PINNED },
        },
      ],
      [],
    );
    expect(buildBibitem(anonymous).title).toContain("Substance - example substance record");
  });
});

describe("bibitem XML", () => {
  it("serializes the relaton element order through the leptris engine", async () => {
    const xml = await bibitemToXml(buildBibitem(pubchemAspirin()));
    // Byte-exact against the corpus golden (citation.json pins the
    // full string; these assertions pin the load-bearing shape).
    expect(xml.startsWith('<bibitem id="PubChemCID2244" type="dataset" schema-version="v1.5.6">')).toBe(true);
    const positions = [
      xml.indexOf("<title"),
      xml.indexOf("<uri"),
      xml.indexOf("<docidentifier"),
      xml.indexOf("<date"),
      xml.indexOf("<contributor"),
      xml.indexOf("<note"),
      xml.indexOf("<keyword"),
    ];
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(xml.endsWith("</bibitem>")).toBe(true);
    expect(xml.endsWith("\n")).toBe(false);
  });

  it("derives the bibitem id like relaton (word characters only)", async () => {
    const xml = await bibitemToXml(
      buildBibitem(
        Substance.fromWire({
          type: "substance-record",
          identifiers: [
            {
              identifier: { type: "identifier", value: "50-78-2", convention: "cas" },
              provenance: { type: "provenance", source: "example", retrievedAt: PINNED },
            },
          ],
        }),
      ),
    );
    expect(xml.startsWith('<bibitem id="cas50782"')).toBe(true);
  });

  it("escapes engine-side and keeps leaves inline", async () => {
    const xml = await bibitemToXml(
      buildBibitem(
        Substance.fromWire({
          type: "substance-record",
          identifiers: [
            {
              identifier: { type: "identifier", value: "a&b<c", convention: "cas" },
              provenance: { type: "provenance", source: "example", retrievedAt: PINNED },
            },
          ],
        }),
      ),
    );
    expect(xml).toContain("<vocab>cas=a&amp;b&lt;c</vocab>");
    expect(xml).toContain("  <docidentifier");
  });

  it("rejects a provenance-less substance at the XML door too", () => {
    const substance = new Substance("hand-built", [], "H2O", null, [], []);
    expect(() => buildBibitem(substance)).toThrow(CitationError);
  });
});

// A one-identifier substance carrying a provenance record (the shape
// the format-writer tests build on).
function singleIdentifierSubstance(
  value: string,
  convention: string,
  provenance: { source: string; retrievedAt: string; sourceVersion?: string; attribution?: string },
  preferredName: string | null = null,
): Substance {
  return new Substance(
    preferredName,
    [],
    null,
    null,
    [{ value, convention, provenance }],
    [],
    null,
  );
}

describe("citation format writers (#349)", () => {
  it("writes a BibTeX @misc entry with deterministic InChIKey key, note, and URL", () => {
    const bibtex = citationBibtex(pubchemAspirin());
    expect(bibtex.startsWith("@misc{BSYNRYMUTXBXSQ-UHFFFAOYSA-N,")).toBe(true);
    expect(bibtex).toContain(
      "  title = {2-acetyloxybenzoic acid - PubChem, U.S. National Library of Medicine substance record},",
    );
    expect(bibtex).toContain("  year = {2026},");
    expect(bibtex).toContain(
      "  howpublished = {\\url{https://pubchem.ncbi.nlm.nih.gov/compound/2244}},",
    );
    expect(bibtex).toContain(
      "  note = {PubChem CID 2244; source: pubchem; retrieved: 2026-01-05; Retrieved from pubchem; PubChem, U.S. National Library of Medicine}",
    );
    expect(bibtex.endsWith("}")).toBe(true);
    expect(bibtex.endsWith("\n")).toBe(false);
  });

  it("escapes LaTeX special characters in BibTeX field values", () => {
    const substance = singleIdentifierSubstance("50-78-2", "cas", {
      source: "common_chemistry",
      retrievedAt: PINNED,
      attribution: "CAS Common Chemistry (CC BY-NC 4.0)",
    });
    const bibtex = citationBibtex(substance);
    expect(bibtex).toContain("common\\_chemistry");
    expect(bibtex.startsWith("@misc{common_chemistry:cas:50-78-2,")).toBe(true);
  });

  it("escapes every BibTeX special character", () => {
    const substance = singleIdentifierSubstance(
      "X",
      "cas",
      { source: "example", retrievedAt: PINNED },
      "A\\B{C}D&E%F$G#H_I~J^K",
    );
    const bibtex = citationBibtex(substance);
    const expected =
      "A\\textbackslash{}B\\{C\\}D\\&E\\%F\\$G\\#H\\_I\\textasciitilde{}J\\textasciicircum{}K";
    expect(bibtex).toContain(
      `  title = {${expected} - example substance record},`,
    );
  });

  it("falls back to a sanitized source:convention:value entry key", () => {
    const substance = singleIdentifierSubstance("a b/c", "cas", {
      source: "example",
      retrievedAt: PINNED,
    });
    expect(citationBibtex(substance).startsWith("@misc{example:cas:a_b_c,")).toBe(true);
  });

  it("writes a CSL-JSON dataset item (compact, fixed key order)", () => {
    const csl = citationCslJson(pubchemAspirin());
    const item = JSON.parse(csl) as Record<string, unknown>;
    expect(item.id).toBe("BSYNRYMUTXBXSQ-UHFFFAOYSA-N");
    expect(item.type).toBe("dataset");
    expect(item.title).toBe(
      "2-acetyloxybenzoic acid - PubChem, U.S. National Library of Medicine substance record",
    );
    expect(item.publisher).toBe("PubChem, U.S. National Library of Medicine");
    expect(item.URL).toBe("https://pubchem.ncbi.nlm.nih.gov/compound/2244");
    expect(item.accessed).toEqual({ "date-parts": [[2026, 1, 5]] });
    expect(item.note).toBe(
      "PubChem CID 2244; source: pubchem; retrieved: 2026-01-05; Retrieved from pubchem; PubChem, U.S. National Library of Medicine",
    );
    expect(item.keyword).toBe(
      "pubchem-cid=2244, inchikey=BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
    );
    expect(Object.keys(item)).toEqual([
      "id",
      "type",
      "title",
      "publisher",
      "URL",
      "accessed",
      "note",
      "keyword",
    ]);
    expect(csl.startsWith('{"id":"BSYNRYMUTXBXSQ-UHFFFAOYSA-N","type":"dataset",')).toBe(true);
    expect(csl.endsWith("\n")).toBe(false);
  });

  it("omits the CSL-JSON URL and RIS UR field when the source has no link", () => {
    const substance = singleIdentifierSubstance("50-78-2", "cas", {
      source: "example",
      retrievedAt: PINNED,
    });
    const item = JSON.parse(citationCslJson(substance)) as Record<string, unknown>;
    expect(item).not.toHaveProperty("URL");
    expect(Object.keys(item)).toEqual([
      "id",
      "type",
      "title",
      "publisher",
      "accessed",
      "note",
      "keyword",
    ]);
    const ris = citationRis(substance);
    expect(ris).not.toContain("UR  - ");
    expect(ris.endsWith("\nER  - ")).toBe(true);
  });

  it("writes a RIS DATA record with the documented fields", () => {
    const ris = citationRis(pubchemAspirin());
    const lines = ris.split("\n");
    expect(lines[0]).toBe("TY  - DATA");
    expect(lines[1]?.startsWith("TI  - 2-acetyloxybenzoic acid - ")).toBe(true);
    expect(lines[2]).toBe("AU  - PubChem, U.S. National Library of Medicine");
    expect(lines[3]).toBe("PY  - 2026");
    expect(lines[4]).toBe("UR  - https://pubchem.ncbi.nlm.nih.gov/compound/2244");
    expect(lines[5]?.startsWith("N1  - PubChem CID 2244; source: pubchem;")).toBe(true);
    expect(lines[6]).toBe("ID  - BSYNRYMUTXBXSQ-UHFFFAOYSA-N");
    expect(lines).toContain("KW  - inchikey=BSYNRYMUTXBXSQ-UHFFFAOYSA-N");
    expect(lines.at(-1)).toBe("ER  - ");
    expect(ris.endsWith("\n")).toBe(false);
  });

  it("dispatches through citationWrite with relaton as the default", async () => {
    const substance = pubchemAspirin();
    const xml = await citationXml(substance);
    expect(await citationWrite(substance)).toBe(xml);
    expect(await citationWrite(substance, "relaton")).toBe(xml);
    expect(await citationWrite(substance, "bibtex")).toBe(citationBibtex(substance));
    for (const alias of ["csl", "csl-json", "csl_json"]) {
      expect(await citationWrite(substance, alias)).toBe(citationCslJson(substance));
    }
    expect(await citationWrite(substance, "ris")).toBe(citationRis(substance));
    await expect(citationWrite(substance, "endnote")).rejects.toThrow(CitationError);
    await expect(citationWrite(substance, "endnote")).rejects.toThrow(/unknown citation format/);
    await expect(citationWrite(substance, "endnote")).rejects.toThrow(
      /formats: relaton, bibtex, csl, ris/,
    );
    expect(CITATION_FORMATS).toEqual(["relaton", "bibtex", "csl", "ris"]);
  });

  it.each([
    [
      "wikidata",
      "wikidata-qid",
      "Q18216",
      "Wikidata, Wikimedia Foundation",
      "https://www.wikidata.org/wiki/Q18216",
      "Wikidata Q18216",
    ],
    [
      "chebi",
      "chebi",
      "CHEBI:15365",
      "ChEBI, European Bioinformatics Institute (EMBL-EBI)",
      "https://www.ebi.ac.uk/chebi/searchId.do?chebiId=CHEBI:15365",
      "ChEBI CHEBI:15365",
    ],
    [
      "chembl",
      "chembl",
      "CHEMBL25",
      "ChEMBL, European Bioinformatics Institute (EMBL-EBI)",
      "https://www.ebi.ac.uk/chembl/compound_report_card/CHEMBL25/",
      "ChEMBL CHEMBL25",
    ],
  ])(
    "profiles %s: publisher, link, and docidentifier",
    (source, convention, value, publisher, link, identifier) => {
      const substance = singleIdentifierSubstance(value, convention, {
        source,
        retrievedAt: PINNED,
      });
      const payload = buildBibitem(substance);
      expect(payload.publisher).toBe(publisher);
      expect(payload.link).toBe(link);
      expect(payload.docidentifier).toBe(identifier);
      expect(payload.docidentifierType).toBe(source);
    },
  );

  it.each([citationBibtex, citationCslJson, citationRis])(
    "rejects substances without provenance",
    (writer) => {
      const bare = new Substance(
        null,
        [],
        null,
        null,
        [{ value: "50-78-2", convention: "cas", provenance: null }],
        [],
        null,
      );
      expect(() => writer(bare)).toThrow(CitationError);
      expect(() => writer(bare)).toThrow(/no provenance/);
    },
  );
});
