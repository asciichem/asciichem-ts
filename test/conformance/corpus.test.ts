// Shared-corpus conformance: runs the asciichem-tests fixtures against
// this implementation. Claimed levels (verified in CI with the corpus
// cloned next to this repo):
//   L0 emission + schema validation, L1 Text round-trip, L2 MathML
//   golden, SMILES + molfile ingestion, the identifier validators, L4
//   linter diagnostics (engine-postured), the CML round-trip family,
//   the rinchi reaction-identity oracle (engine-postured), and the
//   parity families: resolver replay, citation bytes, and the
//   CLI (the offline command set, dispatched in-process).
//
// Family selection mirrors the reference runner: each fixture belongs
// to exactly one family, keyed by its distinguishing property
// (input/lint/convention/request/invocation), so families never double
// gate the same case.
import { describe, expect, it, beforeAll } from "vitest";
import { existsSync, readFileSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { parseText } from "../../src/parser.js";
import { ParseError } from "../../src/errors.js";
import {
  parseSmiles,
  parseMolfile,
  writeMolfile,
  parseCif,
  writeCif,
  parseJcamp,
  parseMhchem,
  parseReactionSmiles,
  writeReactionSmiles,
  parseSmarts,
  parseSdf,
  writeSdf,
  parseXyz,
  writeXyz,
} from "../../src/index.js";
import { renderMathml } from "../../src/formatter/mathml.js";
import { initJats } from "../../src/formatter/jats.js";
import { buildGraph } from "../../src/structure.js";
import { validIdentifier } from "../../src/identifiers.js";
import { runLinter, type Diagnostic } from "../../src/linter.js";
import { inchiEngine, molfileIdentityFor } from "../../src/inchi.js";
import { initCml, parseCmlToFormula } from "../../src/cml.js";
import { runCli } from "../../src/cli.js";
import { chemomerAvailable, registerChemomerEngine, rinchiChemomer, type RinchiSurface } from "../../src/inchi-chemomer.js";
import { plurimathAvailable, registerPlurimathMath } from "../../src/math-plurimath.js";
import {
  ResolverRegistry,
  PubChemAdapter,
  OpsinAdapter,
  CommonChemistryAdapter,
  WikidataAdapter,
  ChebiAdapter,
  ChemblAdapter,
  Cache,
  DEFAULT_TTL_SECONDS,
  Substance,
  ResolverError,
  CitationError,
  citationXml,
  citationBibtex,
  citationCslJson,
  citationRis,
  type Fetch,
  type Adapter,
} from "../../src/index.js";
import "../../src/index.js";
import { wireValidator, substanceRecordValidator } from "./schemas.js";

interface LintExpectation {
  severity: string;
  messageIncludes: string;
  node?: string;
}

interface ResolverExpectation {
  substance: Record<string, unknown> | null;
  structureParses?: boolean;
  outcome?: "resolved" | "skipped";
  cache?: { ttlSeconds?: number; keyFormula?: string; servesOffline?: boolean };
}

interface Fixture {
  id: string;
  input?: string;
  text?: string;
  smiles?: string;
  molfile?: string;
  parses?: boolean;
  roundTrip?: boolean;
  smilesRoundTrip?: boolean;
  // structure-interchange family
  reactionSmiles?: string;
  smarts?: string;
  sdf?: string;
  xyz?: string;
  texts?: string[];
  writtenReactionSmiles?: string;
  writtenSdf?: string;
  writtenXyz?: string;
  errorIncludes?: string[];
  canonicalSmiles?: string;
  inchi?: string;
  molfileRoundTrip?: boolean;
  cmlRoundTrip?: boolean;
  text?: string;
  mathml?: string;
  html?: string;
  latex?: string;
  omml?: string;
  jats?: string;
  jatsIncludes?: string[];
  jatsOmits?: string[];
  referenceRender?: boolean;
  svg?: string;
  writtenMolfile?: string;
  atoms?: number;
  bonds?: number;
  // identifiers family
  convention?: string;
  value?: string;
  valid?: boolean;
  // linter family
  lint?: LintExpectation[];
  engine?: "none" | "inchi";
  pending?: string[];
  // resolver family
  source?: string;
  request?: { url: string; headers: Record<string, string> };
  response?: { status: number; body?: unknown };
  expectation?: ResolverExpectation;
  // citation family
  substance?: Record<string, unknown>;
  bibitem?: string;
  bibtex?: string;
  csl?: string;
  ris?: string;
  rejected?: boolean;
  // cli family
  invocation?: string[];
  exit?: number;
  stdout?: string;
  stdoutIncludes?: string[];
  stdoutJson?: unknown;
  stderrIncludes?: string[];
  // rinchi family
  rinchi?: string;
  rauxinfo?: string;
  rinchikey?: string;
  longKey?: string;
  webKey?: string;
  rxnfile?: string;
  rdfile?: string;
  forceEquilibrium?: boolean;
  components?: { reactants: string[]; products: string[]; agents: string[] };
  [key: string]: unknown;
}

function corpusDir(): string {
  return process.env.ASCIICHEM_CORPUS ?? join(process.cwd(), "..", "asciichem-tests");
}

function loadFixtures(): Fixture[] {
  const dir = join(corpusDir(), "corpus", "fixtures");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .flatMap((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as Fixture[]);
}

const available = existsSync(join(corpusDir(), "corpus", "fixtures"));

describe.skipIf(!available)("asciichem-tests corpus", () => {
  const fixtures = loadFixtures();
  const validate = wireValidator();
  const validateSubstance = substanceRecordValidator();

  // Family selection (the reference runner's exact split): parser
  // cases (input, minus the families owning their keys), the
  // identifier validators, L4 lint, the CML round-trip family, the
  // rinchi reaction-identity oracle, and the parity families
  // (resolver, citation, CLI), plus the structure families (SMILES,
  // molfile, perception — the last also gated in detail by
  // perception.test.ts).
  const parserCases = fixtures.filter(
    (f) =>
      typeof f.input === "string" &&
      f.lint === undefined &&
      f.convention === undefined &&
      f.cmlRoundTrip === undefined &&
      // The structure-reference family owns the input+smiles cases
      // (the standalone ingest edge); plain parser fixtures never
      // carry a smiles source.
      f.smiles === undefined &&
      // The spectrum-svg family owns the spectrum plot goldens.
      f.spectrumSvg === undefined,
  );
  const identifierCases = fixtures.filter(
    (f) => typeof f.convention === "string" && typeof f.value === "string" && typeof f.valid === "boolean",
  );
  const lintCases = fixtures.filter((f) => Array.isArray(f.lint));
  const cmlCases = fixtures.filter((f) => f.cmlRoundTrip !== undefined);
  const resolverCases = fixtures.filter(
    (f) => typeof f.source === "string" && f.request !== undefined && f.expectation !== undefined,
  );
  const citationCases = fixtures.filter((f) => f.substance !== undefined && typeof f.bibitem === "string");
  const cliCases = fixtures.filter((f) => Array.isArray(f.invocation));
  const perceptionCases = fixtures.filter((f) => f.perception !== undefined);
  const smilesCases = fixtures.filter(
    (f) => typeof f.smiles === "string" && f.perception === undefined && f.input === undefined,
  );
  const referenceCases = fixtures.filter(
    (f) =>
      typeof f.input === "string" &&
      typeof f.smiles === "string" &&
      f.perception === undefined &&
      f.svg === undefined &&
      f.writtenMolfile === undefined,
  );
  // The depiction family owns the svg-golden rows (the enantiomer-pair
  // visual rows, asciichem-rs#82); the molfile-write family owns the
  // writtenMolfile rows (the cross-runtime writer contract).
  const depictionCases = fixtures.filter((f) => typeof f.svg === "string");
  const writeCases = fixtures.filter((f) => typeof f.writtenMolfile === "string");
  const molfileCases = fixtures.filter((f) => typeof f.molfile === "string");
  const cifCases = fixtures.filter((f) => typeof f.cif === "string" && typeof f.parses === "boolean");
  const jcampCases = fixtures.filter((f) => typeof f.jcamp === "string" && typeof f.parses === "boolean");
  const spectrumSvgCases = fixtures.filter((f) => typeof f.spectrumSvg === "string");
  const mhchemCases = fixtures.filter((f) => typeof f.mhchem === "string" && typeof f.parses === "boolean");
  const rinchiCases = fixtures.filter((f) => typeof f.rinchi === "string");
  const structureInterchangeCases = fixtures.filter(
    (f) =>
      typeof f.reactionSmiles === "string" ||
      typeof f.smarts === "string" ||
      typeof f.sdf === "string" ||
      typeof f.xyz === "string",
  );

  it("has fixtures to run", () => {
    expect(fixtures.length).toBeGreaterThan(200);
  });

  it("every fixture lands in exactly one family", () => {
    const families = [
      parserCases,
      identifierCases,
      lintCases,
      cmlCases,
      resolverCases,
      citationCases,
      cliCases,
      perceptionCases,
      smilesCases,
      referenceCases,
      depictionCases,
      writeCases,
      molfileCases,
      cifCases,
      jcampCases,
      spectrumSvgCases,
      mhchemCases,
      rinchiCases,
      structureInterchangeCases,
    ];
    const total = families.reduce((sum, list) => sum + list.length, 0);
    expect(total, "unclassified fixtures exist").toBe(fixtures.length);
    const seen = new Set<string>();
    for (const list of families) {
      for (const fixture of list) {
        expect(seen.has(fixture.id), `${fixture.id} classified twice`).toBe(false);
        seen.add(fixture.id);
      }
    }
  });

  describe("parse/reject contract", () => {
    for (const fixture of parserCases) {
      it(`${fixture.id}: ${JSON.stringify(fixture.input).slice(0, 60)}`, () => {
        if (fixture.parses) {
          expect(() => parseText(fixture.input as string), fixture.id).not.toThrow();
        } else {
          expect(() => parseText(fixture.input as string), fixture.id).toThrow(ParseError);
        }
      });
    }
  });

  describe("L1 text round-trip", () => {
    for (const fixture of parserCases.filter((f) => f.roundTrip)) {
      it(fixture.id, () => {
        expect(parseText(fixture.input as string).toText()).toBe(fixture.input);
      });
    }
  });

  describe("L0 emission + schema validation", () => {
    for (const fixture of parserCases.filter((f) => f.parses)) {
      it(fixture.id, () => {
        const wire = parseText(fixture.input as string).toModelJSON();
        const result = validate(wire);
        expect(result, `${fixture.id}: ${result}`).toBe(true);
      });
    }
  });

  // Structure interchange (TODO.v2 09): distinct keys, opt-in levels.
  // The depiction family's golden bytes (asciichem-rs#82): every
  // row's structural SVG re-renders byte-exactly — the enantiomer-pair
  // rows are the wedge-synthesis visual acceptance.
  describe.skipIf(depictionCases.length === 0)("depiction golden renders", () => {
    for (const fixture of depictionCases) {
      it(fixture.id, () => {
        expect(parseText(fixture.input as string).toStructuralSvg()).toBe(fixture.svg);
      });
    }
  });

  // The molfile-write family's golden bytes (the cross-runtime writer
  // contract): every row's laid molfile re-emits byte-exactly — the
  // enantiomer pairs are the identity-facing acceptance (the drawn
  // hand pairs with the wedge code).
  describe.skipIf(writeCases.length === 0)("molfile-write golden writes", () => {
    for (const fixture of writeCases) {
      it(fixture.id, () => {
        const molecule = parseSmiles(fixture.smiles as string).nodes[0];
        expect(writeMolfile(molecule, "")).toBe(fixture.writtenMolfile);
      });
    }
  });

  // The write family's truth column (asciichem-tests#56): the identity
  // of this runtime's OWN written molfile must be the recorded truth of
  // the row's SMILES. The byte pin alone is self-referential — a writer
  // could flip a stereocentre's hand and stay green against a golden
  // recorded from itself; this row reads the hand back. Engine-postured
  // like the SMILES identity: without the chemomer extra the rows
  // skip and report.
  describe.skipIf(writeCases.length === 0)("molfile-write truth", () => {
    const posture: "none" | "inchi" = chemomerAvailable() ? "inchi" : "none";
    beforeAll(async () => {
      if (posture === "inchi") await registerChemomerEngine();
    });

    for (const fixture of writeCases) {
      it.runIf(posture === "inchi")(fixture.id, () => {
        const molecule = parseSmiles(fixture.smiles as string).nodes[0];
        expect(
          molfileIdentityFor(writeMolfile(molecule, "")).inchi,
          fixture.id,
        ).toBe(fixture.inchi);
      });
    }
  });

  // The structure-reference family's recorded text column
  // (asciichem-tests#31): where the canonical text was recorded, the
  // runtime produces exactly that string (cross-runtime text parity
  // of the ingest edge). skipIf: a corpus release without the family
  // leaves the suite empty, and vitest refuses empty suites.
  const referenceTextCases = fixtures.filter(
    (f) => typeof f.input === "string" && typeof f.text === "string",
  );
  describe.skipIf(referenceTextCases.length === 0)("structure-reference recorded text", () => {
    for (const fixture of referenceTextCases) {
      it(fixture.id, () => {
        expect(parseText(fixture.input as string).toText()).toBe(fixture.text);
      });
    }
  });

  // The smiles family's recorded text column (the branch-projection
  // text, asciichem-ruby#208's recording): the smiles-ingested model's
  // canonical text matches the cross-runtime recording byte-for-byte.
  const smilesTextCases = fixtures.filter(
    (f) => typeof f.smiles === "string" && typeof f.text === "string" && f.parses,
  );
  describe.skipIf(smilesTextCases.length === 0)("smiles recorded text", () => {
    for (const fixture of smilesTextCases) {
      it(fixture.id, () => {
        expect(parseSmiles(fixture.smiles as string).toText()).toBe(fixture.text);
      });
    }
  });

  describe("SMILES ingestion", () => {
    for (const fixture of [...smilesCases, ...perceptionCases]) {
      it(fixture.id, () => {
        if (fixture.parses) {
          expect(() => parseSmiles(fixture.smiles as string), fixture.id).not.toThrow();
          if (fixture.smilesRoundTrip) {
            expect(
              parseSmiles(fixture.smiles as string).toSmiles(),
              fixture.id,
            ).toBe(fixture.smiles);
          }
        } else {
          expect(() => parseSmiles(fixture.smiles as string), fixture.id).toThrow(ParseError);
        }
      });
    }
  });

  // The recorded identity intersection (asciichem-tests#29): the
  // engine derives exactly the recorded InChI. Engine-postured like
  // the L4 family — the chemomer extra is never a hard dependency,
  // and cases carry no column outside the recorded intersection.
  describe("SMILES recorded identity", () => {
    const identityCases = fixtures.filter(
      (f) => typeof f.smiles === "string" && typeof f.inchi === "string" && f.perception === undefined,
    );
    const posture: "none" | "inchi" = chemomerAvailable() ? "inchi" : "none";
    beforeAll(async () => {
      if (posture === "inchi") await registerChemomerEngine();
    });

    for (const fixture of identityCases) {
      it.runIf(posture === "inchi")(fixture.id, () => {
        const formula = parseSmiles(fixture.smiles as string);
        const molecule = formula.nodes[0];
        expect(molecule, `${fixture.id}: no molecule component`).toBeDefined();
        expect(inchiEngine(), `${fixture.id}: engine not registered`).not.toBeNull();
        expect(inchiEngine()!.identity(molecule!).inchi, fixture.id).toBe(fixture.inchi);
      });
    }

    it("reports the posture", () => {
      // The skip is the report: the recorded intersection is whatever
      // the pinned corpus carries (it grows when the recording
      // re-runs), and every case in it runs exactly in the inchi
      // posture.
      expect(identityCases.length).toBe(
        fixtures.filter(
          (f) => typeof f.smiles === "string" && typeof f.inchi === "string" && f.perception === undefined,
        ).length,
      );
    });
  });

  describe("molfile ingestion", () => {
    for (const fixture of molfileCases) {
      it(fixture.id, () => {
        if (fixture.parses) {
          const molecule = parseMolfile(fixture.molfile as string);
          const { atoms, edges } = buildGraph(molecule);
          expect(atoms.length, fixture.id).toBe(fixture.atoms);
          expect(edges.length, fixture.id).toBe(fixture.bonds);
          if (fixture.molfileRoundTrip) {
            const shape = edges.map((e) => [e.from, e.to, e.kind]).sort();
            const reparsed = parseMolfile(writeMolfile(molecule));
            const again = buildGraph(reparsed);
            expect(again.atoms.length, fixture.id).toBe(atoms.length);
            expect(again.edges.map((e) => [e.from, e.to, e.kind]).sort(), fixture.id).toEqual(shape);
          }
        } else {
          expect(() => parseMolfile(fixture.molfile as string), fixture.id).toThrow(ParseError);
        }
      });
    }
  });

  if (cifCases.length > 0) {
    describe("CIF interchange", () => {
      for (const fixture of cifCases) {
        it(fixture.id, () => {
          const source = fixture.cif as string;
          if (fixture.parses) {
            const formula = parseCif(source);
            expect(formula.toText(), fixture.id).toBe(fixture.text);
            if (typeof fixture.writtenCif === "string") {
              expect(writeCif(formula), fixture.id).toBe(fixture.writtenCif);
            }
            if (fixture.cifRoundTrip) {
              const reimported = parseCif(writeCif(formula));
              expect(reimported.toText(), fixture.id).toBe(fixture.text);
              expect(reimported.toModelJSON(), fixture.id).toEqual(formula.toModelJSON());
            }
          } else {
            let message = "";
            try {
              parseCif(source);
            } catch (error) {
              expect(error, fixture.id).toBeInstanceOf(ParseError);
              message = (error as Error).message;
            }
            expect(message, fixture.id).not.toBe("");
            for (const fragment of (fixture.errorIncludes as string[] | undefined) ?? []) {
              expect(message, fixture.id).toContain(fragment);
            }
          }
        });
      }
    });
  }

  if (jcampCases.length > 0) {
    describe("JCAMP-DX ingestion", () => {
      for (const fixture of jcampCases) {
        it(fixture.id, () => {
          const source = fixture.jcamp as string;
          if (fixture.parses) {
            expect(parseJcamp(source).toText(), fixture.id).toBe(fixture.text);
          } else {
            let message = "";
            try {
              parseJcamp(source);
            } catch (error) {
              expect(error, fixture.id).toBeInstanceOf(ParseError);
              message = (error as Error).message;
            }
            expect(message, fixture.id).not.toBe("");
            for (const fragment of (fixture.errorIncludes as string[] | undefined) ?? []) {
              expect(message, fixture.id).toContain(fragment);
            }
          }
        });
      }
    });
  }

  if (spectrumSvgCases.length > 0) {
    describe("spectrum stick-plot SVG", () => {
      for (const fixture of spectrumSvgCases) {
        it(fixture.id, () => {
          expect(parseText(fixture.input as string).toSvg(), fixture.id).toBe(fixture.spectrumSvg);
        });
      }
    });
  }

  if (mhchemCases.length > 0) {
    describe("mhchem ingestion", () => {
      for (const fixture of mhchemCases) {
        it(fixture.id, () => {
          const source = fixture.mhchem as string;
          if (fixture.parses) {
            const parsed = parseMhchem(source);
            expect(parsed.toText(), fixture.id).toBe(fixture.text);
            if (fixture.roundTrip) {
              const latex = parsed.toLatex();
              const reimported = parseMhchem(latex);
              expect(reimported.toText(), fixture.id).toBe(parsed.toText());
            }
          } else {
            let message = "";
            try {
              parseMhchem(source);
            } catch (error) {
              expect(error, fixture.id).toBeInstanceOf(ParseError);
              message = (error as Error).message;
            }
            expect(message, fixture.id).not.toBe("");
            for (const fragment of (fixture.errorIncludes as string[] | undefined) ?? []) {
              expect(message, fixture.id).toContain(fragment);
            }
          }
        });
      }
    });
  }

  // Structure interchange (#348): reaction SMILES, SMARTS, multi-record
  // SDF, and XYZ records. A row carries exactly one source-format key
  // with the shared parses/roundTrip/errorIncludes contract.
  if (structureInterchangeCases.length > 0) {
    const expectRejection = (fixture: Fixture, parse: (source: string) => unknown): void => {
      const source =
        fixture.reactionSmiles ?? fixture.smarts ?? fixture.sdf ?? fixture.xyz ?? "";
      let message = "";
      try {
        parse(source);
      } catch (error) {
        expect(error, fixture.id).toBeInstanceOf(ParseError);
        message = (error as Error).message;
      }
      expect(message, fixture.id).not.toBe("");
      for (const fragment of fixture.errorIncludes ?? []) {
        expect(message, fixture.id).toContain(fragment);
      }
    };

    describe("structure interchange (reaction SMILES, SMARTS, SDF, XYZ)", () => {
      for (const fixture of structureInterchangeCases) {
        it(fixture.id, () => {
          if (typeof fixture.reactionSmiles === "string") {
            if (fixture.parses) {
              const reaction = parseReactionSmiles(fixture.reactionSmiles);
              expect(reaction.toText(), fixture.id).toBe(fixture.text);
              const written = writeReactionSmiles(reaction);
              if (typeof fixture.writtenReactionSmiles === "string") {
                expect(written, fixture.id).toBe(fixture.writtenReactionSmiles);
              }
              if (fixture.roundTrip) {
                expect(parseReactionSmiles(written).toText(), fixture.id).toBe(fixture.text);
              }
            } else {
              expectRejection(fixture, parseReactionSmiles);
            }
            return;
          }
          if (typeof fixture.smarts === "string") {
            if (fixture.parses) {
              expect(parseSmarts(fixture.smarts).toText(), fixture.id).toBe(fixture.text);
            } else {
              expectRejection(fixture, parseSmarts);
            }
            return;
          }
          if (typeof fixture.sdf === "string") {
            if (fixture.parses) {
              const records = parseSdf(fixture.sdf);
              expect(records.map((formula) => formula.toText()), fixture.id).toEqual(fixture.texts);
              const written = writeSdf(records);
              if (typeof fixture.writtenSdf === "string") {
                expect(written, fixture.id).toBe(fixture.writtenSdf);
              }
              if (fixture.roundTrip) {
                expect(
                  parseSdf(written).map((formula) => formula.toText()),
                  fixture.id,
                ).toEqual(fixture.texts);
              }
            } else {
              expectRejection(fixture, parseSdf);
            }
            return;
          }
          if (typeof fixture.xyz === "string") {
            if (fixture.parses) {
              const records = parseXyz(fixture.xyz);
              expect(records.map((formula) => formula.toText()), fixture.id).toEqual(fixture.texts);
              if (typeof fixture.writtenXyz === "string") {
                expect(writeXyz(records), fixture.id).toBe(fixture.writtenXyz);
              }
              if (fixture.roundTrip) {
                const written =
                  typeof fixture.writtenXyz === "string" ? fixture.writtenXyz : writeXyz(records);
                expect(writeXyz(parseXyz(written)), fixture.id).toBe(written);
              }
            } else {
              expectRejection(fixture, parseXyz);
            }
          }
        });
      }
    });
  }

  // L2: MathML golden parity — exact-string comparison against the
  // reference implementation's output (single-contract rule).
  describe("L2 MathML golden", () => {
    // referenceRender rows embed the reference's math-engine output
    // (Plurimath). The math-less posture skips them by contract
    // (corpus schema: "the skip is the documented degradation, not a
    // silent drop"); with the plurimath math extra installed the
    // engine renders embedded math byte-identically and the rows go
    // live — the same two-posture shape as the identity cases.
    const mathPosture: "none" | "plurimath" = plurimathAvailable() ? "plurimath" : "none";
    beforeAll(async () => {
      if (mathPosture === "plurimath") await registerPlurimathMath();
    });
    const referenceRenderLive = mathPosture === "plurimath";

    for (const fixture of fixtures.filter(
      (f) => typeof f.mathml === "string" && (!f.referenceRender || referenceRenderLive),
    )) {
      it(fixture.id, () => {
        expect(renderMathml(parseText(fixture.input as string)), fixture.id).toBe(fixture.mathml);
      });
    }

    for (const fixture of fixtures.filter(
      (f) => typeof f.html === "string" && (!f.referenceRender || referenceRenderLive),
    )) {
      it(`html ${fixture.id}`, () => {
        expect(parseText(fixture.input as string).toHtml(), fixture.id).toBe(fixture.html);
      });
    }

    for (const fixture of fixtures.filter(
      (f) => typeof f.latex === "string" && (!f.referenceRender || referenceRenderLive),
    )) {
      it(`latex ${fixture.id}`, () => {
        expect(parseText(fixture.input as string).toLatex(), fixture.id).toBe(fixture.latex);
      });
    }
  });

  // OMML goldens (#350): byte-exact embedded-math output through the
  // Plurimath OMML writer. referenceRender rows embed the reference's
  // math-engine output, so the math-less posture skips them by
  // contract (the same two-posture shape as the MathML goldens). The
  // filtered lists double as the suite-skip condition (a corpus
  // without the fixtures, or the math-less posture with only
  // referenceRender rows, must not register an empty suite).
  const mathPosture: "none" | "plurimath" = plurimathAvailable() ? "plurimath" : "none";
  const referenceRenderLive = mathPosture === "plurimath";
  const ommlCases = fixtures.filter(
    (f) => typeof f.omml === "string" && (!f.referenceRender || referenceRenderLive),
  );
  const jatsCases = fixtures.filter(
    (f) =>
      (typeof f.jats === "string" || Array.isArray(f.jatsIncludes) || Array.isArray(f.jatsOmits)) &&
      (!f.referenceRender || referenceRenderLive),
  );

  describe.skipIf(ommlCases.length === 0)("OMML golden", () => {
    beforeAll(async () => {
      if (mathPosture === "plurimath") await registerPlurimathMath();
    });
    for (const fixture of ommlCases) {
      it(fixture.id, () => {
        expect(parseText(fixture.input as string).toOmml(), fixture.id).toBe(fixture.omml);
      });
    }
  });

  // JATS goldens (#350): byte-exact where runtime-independent
  // (`jats`, referenceRender-gated like the MathML goldens), and
  // structural substring expectations where the embedded SVG payload
  // is implementation-specific (`jatsIncludes` / `jatsOmits`).
  describe.skipIf(jatsCases.length === 0)("JATS golden", () => {
    beforeAll(async () => {
      await initJats();
      if (mathPosture === "plurimath") await registerPlurimathMath();
    });
    for (const fixture of jatsCases) {
      it(fixture.id, () => {
        const xml = parseText(fixture.input as string).toJats();
        if (typeof fixture.jats === "string") expect(xml, fixture.id).toBe(fixture.jats);
        for (const fragment of fixture.jatsIncludes ?? []) {
          expect(xml, `${fixture.id}: includes ${fragment}`).toContain(fragment);
        }
        for (const fragment of fixture.jatsOmits ?? []) {
          expect(xml, `${fixture.id}: omits ${fragment}`).not.toContain(fragment);
        }
      });
    }
  });

  // Identifier fixtures: the offline validator must agree with `valid`.
  describe("identifier validation", () => {
    for (const fixture of identifierCases) {
      it(`${fixture.id}: ${fixture.convention} ${JSON.stringify(fixture.value)}`, () => {
        expect(validIdentifier(fixture.convention as string, fixture.value as string), fixture.id).toBe(
          fixture.valid,
        );
      });
    }
  });

  // L4: linter diagnostics. Engine posture: the identity cross-check
  // is engine-scaled; this implementation's posture is whether the
  // chemomer engine extra is installed (never a hard dependency — the
  // posture is configuration, detected synchronously and registered
  // here so the cross-check sees a live engine in posture runs). A
  // case whose posture marker differs skips and reports — a missing
  // engine is a posture, not a failure.
  describe("L4 linter diagnostics", () => {
    const posture: "none" | "inchi" = chemomerAvailable() ? "inchi" : "none";
    beforeAll(async () => {
      if (posture === "inchi") await registerChemomerEngine();
    });
    const skippedByPosture: string[] = [];

    const matchesExpectation = (diagnostic: Diagnostic, expected: LintExpectation): boolean =>
      diagnostic.severity === expected.severity &&
      diagnostic.message.includes(expected.messageIncludes) &&
      (expected.node === undefined || diagnostic.label === expected.node);

    for (const fixture of lintCases) {
      const engineMarked = fixture.engine;
      const runsHere = engineMarked === undefined || engineMarked === posture;
      if (!runsHere) skippedByPosture.push(fixture.id);
      it.runIf(runsHere)(fixture.id, () => {
        if (fixture.parses === false) {
          expect(() => parseText(fixture.input as string), fixture.id).toThrow(ParseError);
          return;
        }
        expect(fixture.parses, `${fixture.id} must parse`).toBe(true);
        const formula = parseText(fixture.input as string);
        const actual = runLinter(
          formula,
          posture === "inchi" ? { engine: inchiEngine() ?? undefined } : {},
        );
        const expected = fixture.lint ?? [];
        // Bidirectional match: every expectation hits an actual, every
        // actual is hit by an expectation. lint: [] demands a clean run.
        for (const expectation of expected) {
          expect(
            actual.some((diagnostic) => matchesExpectation(diagnostic, expectation)),
            `${fixture.id}: no actual diagnostic matches ${JSON.stringify(expectation)}; got ${JSON.stringify(actual)}`,
          ).toBe(true);
        }
        for (const diagnostic of actual) {
          expect(
            expected.some((expectation) => matchesExpectation(diagnostic, expectation)),
            `${fixture.id}: unexpected diagnostic ${JSON.stringify(diagnostic.toString())}`,
          ).toBe(true);
        }
      });
    }

    it("reports the posture-skipped cases", () => {
      // The skip is part of the report, never silent: every
      // posture-marked case that did not run is listed here, and the
      // list changes only when the corpus's posture markers change.
      const corpusSkipped = lintCases
        .filter((f) => f.engine !== undefined && f.engine !== posture)
        .map((f) => f.id);
      expect(skippedByPosture).toEqual(corpusSkipped);
      if (posture === "none") {
        expect(skippedByPosture.length).toBeGreaterThan(0);
      }
    });
  });

  // Resolver family: replay the recorded request/response through the
  // real source adapter — the adapter must build exactly request.url,
  // send the adapter-declared headers ({api-key} is the caller's key
  // placeholder), and answer the expectation's substance wire record
  // with the pinned retrievedAt. The cache markers pin the shared
  // caching contract.
  describe("resolver replay", () => {
    // The pinned retrievedAt rides the fixture's expectation; a
    // fixture without one has no honest clock — replay fails loudly
    // rather than stamping the wall clock.
    const replayClock = (pinned: string | undefined): (() => string) => (): string => {
      if (pinned === undefined) {
        throw new Error("replay clock must come from the fixture's pinned retrievedAt");
      }
      return pinned;
    };

    const pinnedRetrievedAt = (fixture: Fixture): string | undefined =>
      (
        fixture.expectation?.substance as
          | { identifiers?: { provenance?: { retrievedAt?: string } }[] }
          | null
      )?.identifiers?.[0]?.provenance?.retrievedAt;

    // A replay fetch that asserts the adapter's request and answers
    // the recorded response. A value fake carrying data, never
    // behaviour mocking.
    const replayFetchFor = (fixture: Fixture, configuredKey: string | null): { fetch: Fetch; requests: { url: string; headers: Record<string, string> }[] } => {
      const requests: { url: string; headers: Record<string, string> }[] = [];
      const status = fixture.response?.status ?? 200;
      return {
        requests,
        fetch: {
          async get(url, headers) {
            requests.push({ url, headers });
            expect(url, `${fixture.id}: adapter URL`).toBe(fixture.request?.url);
            const declared = fixture.request?.headers ?? {};
            for (const [name, value] of Object.entries(declared)) {
              if (value === "{api-key}") {
                // The caller's key placeholder: the header is sent when
                // a key is configured, and never as the literal.
                if (configuredKey !== null) {
                  expect(headers[name], `${fixture.id}: api key header`).toBe(configuredKey);
                } else {
                  expect(headers[name], `${fixture.id}: key header without a key`).toBeUndefined();
                }
              } else {
                expect(headers[name], `${fixture.id}: header ${name}`).toBe(value);
              }
            }
            const undeclared = Object.keys(headers).filter(
              (name) => name !== "User-Agent" && !(name in declared),
            );
            expect(undeclared, `${fixture.id}: undeclared headers`).toEqual([]);
            if (status === 404) return null;
            if (status !== 200) throw new ResolverError(`HTTP ${status}: replay`);
            const body = fixture.response?.body;
            return typeof body === "string" ? body : JSON.stringify(body);
          },
        },
      };
    };

    for (const fixture of resolverCases) {
      it(`${fixture.id}: ${fixture.source}/${fixture.convention} ${JSON.stringify(fixture.value)}`, async () => {
        const clock = replayClock(pinnedRetrievedAt(fixture));
        const keyConfigured = (fixture.request?.headers?.["X-API-KEY"] ?? "").includes("{api-key}");
        const apiKey = keyConfigured ? "replay-test-key" : null;

        const adapter: Adapter =
          fixture.source === "pubchem"
            ? new PubChemAdapter()
            : fixture.source === "opsin"
              ? new OpsinAdapter()
              : fixture.source === "common_chemistry"
                ? new CommonChemistryAdapter(apiKey)
                : fixture.source === "wikidata"
                  ? new WikidataAdapter()
                  : fixture.source === "chebi"
                    ? new ChebiAdapter()
                    : fixture.source === "chembl"
                      ? new ChemblAdapter()
                      : (() => {
                          throw new Error(`${fixture.id}: unknown resolver source ${String(fixture.source)}`);
                        })();

        const cacheDir = mkdtempSync(join(tmpdir(), "asciichem-resolver-replay-"));
        const cache = new Cache({ base: cacheDir });
        const replay = replayFetchFor(fixture, apiKey);
        let substance: Substance | null = null;
        let rejected: unknown = null;
        try {
          substance = await adapter.resolve(
            { value: fixture.value as string, convention: fixture.convention as string },
            { fetch: replay.fetch, cache, refresh: true, clock },
          );
        } catch (error) {
          rejected = error;
        }

        const expectation = fixture.expectation ?? {};
        if (expectation.outcome === "skipped") {
          // A skipped outcome is a source-level rejection — dropped by
          // the registry fan-out, never a poison.
          expect(rejected, `${fixture.id}: the skipped outcome is a source-level rejection`).toBeInstanceOf(
            ResolverError,
          );
          expect(substance, `${fixture.id}: skipped source answers nothing`).toBeNull();
        } else {
          expect(rejected, `${fixture.id}: unexpected rejection ${String(rejected)}`).toBeNull();
          expect(substance, `${fixture.id}: resolved`).not.toBeNull();
          // L0: the substance wire validates against the
          // asciichem-model v1 substance-record schema, then compares
          // semantically (key order cannot fail).
          const wire = substance?.toWire();
          const schemaResult = validateSubstance(wire);
          expect(schemaResult, `${fixture.id}: ${schemaResult}`).toBe(true);
          expect(wire, fixture.id).toEqual(expectation.substance);
          if (expectation.structureParses) {
            expect(substance?.structure, `${fixture.id}: source SMILES parses in the supported subset`).not.toBeNull();
          } else if (expectation.structureParses === false) {
            expect(substance?.structure, `${fixture.id}: structure stays an identifier`).toBeNull();
          }
        }

        // The cache markers pin the shared caching contract.
        const cacheContract = expectation.cache ?? {};
        if (cacheContract.ttlSeconds !== undefined) {
          expect(DEFAULT_TTL_SECONDS, `${fixture.id}: ttl`).toBe(cacheContract.ttlSeconds);
        }
        if (cacheContract.keyFormula !== undefined) {
          expect(
            cache.keyFor(fixture.source as string, fixture.convention as string, fixture.value as string),
            `${fixture.id}: ${cacheContract.keyFormula}`,
          ).toBe(createHash("sha256").update(`${fixture.source}:${fixture.convention}:${fixture.value}`).digest("hex"));
        }
        if (cacheContract.servesOffline) {
          // A seeded entry answers without re-fetching — and without a
          // key, for key-gated sources. The cache was written by the
          // resolution above; a network-touching fetch would throw.
          const cached = await cache.read(cache.keyFor(fixture.source as string, fixture.convention as string, fixture.value as string));
          if (cached !== null) {
            const offline = await adapter.resolve(
              { value: fixture.value as string, convention: fixture.convention as string },
              {
                fetch: { get: async (url) => Promise.reject(new Error(`network must not be touched: ${url}`)) },
                cache,
                clock,
              },
            );
            expect(offline, `${fixture.id}: serves offline`).not.toBeNull();
          }
        }
      });
    }

    it("a skipped source does not poison the others (registry fan-out)", async () => {
      const resolverCase = resolverCases.find((f) => f.expectation?.outcome === "skipped");
      const answeredCase = resolverCases.find(
        (f) => f.source === "pubchem" && f.expectation?.outcome !== "skipped",
      );
      if (resolverCase === undefined || answeredCase === undefined) return;

      const clock = replayClock(pinnedRetrievedAt(answeredCase));
      const cache = new Cache({ base: mkdtempSync(join(tmpdir(), "asciichem-resolver-fanout-")) });

      const registry = new ResolverRegistry(
        new Map([
          ["common_chemistry", () => new CommonChemistryAdapter(null)],
          ["pubchem", () => new PubChemAdapter()],
        ]),
      );
      const fetches: Record<string, Fixture["response"]> = {
        common_chemistry: resolverCase.response,
        pubchem: answeredCase.response,
      };
      const fetch: Fetch = {
        async get(url) {
          const source = url.includes("commonchemistry") ? "common_chemistry" : url.includes("pubchem") ? "pubchem" : "";
          const response = fetches[source];
          if (response === undefined) throw new Error(`no replay for ${url}`);
          if (response.status !== 200) throw new ResolverError(`HTTP ${response.status}: replay`);
          return JSON.stringify(response.body);
        },
      };
      const answered = await registry.resolveAll(
        { value: "50-78-2", convention: "cas" },
        { fetch, cache, refresh: true, clock },
      );
      expect(answered.map((s) => s.provenance()?.source)).toEqual(["pubchem"]);
    });
  });

  // Citation family: the emitted bibitem is byte-equal to the golden
  // (no trailing newline); a rejected case (no provenance) must throw.
  // When the case carries them, the BibTeX, CSL-JSON, and RIS golden
  // bytes gate the format writers (#349) the same way.
  describe("citation goldens", () => {
    for (const fixture of citationCases) {
      it(fixture.id, async () => {
        const substance = Substance.fromWire(fixture.substance as Parameters<typeof Substance.fromWire>[0]);
        if (fixture.rejected) {
          await expect(citationXml(substance), fixture.id).rejects.toThrow(CitationError);
          expect(() => citationBibtex(substance), fixture.id).toThrow(CitationError);
          expect(() => citationCslJson(substance), fixture.id).toThrow(CitationError);
          expect(() => citationRis(substance), fixture.id).toThrow(CitationError);
          return;
        }
        expect(await citationXml(substance), fixture.id).toBe(fixture.bibitem);
        if (fixture.bibtex !== undefined) {
          expect(citationBibtex(substance), `${fixture.id}: bibtex bytes`).toBe(fixture.bibtex);
        }
        if (fixture.csl !== undefined) {
          expect(citationCslJson(substance), `${fixture.id}: csl bytes`).toBe(fixture.csl);
        }
        if (fixture.ris !== undefined) {
          expect(citationRis(substance), `${fixture.id}: ris bytes`).toBe(fixture.ris);
        }
      });
    }
  });

  // CLI family: the corpus covers the offline command set; each case
  // runs `invocation` (the argv after the program name) against the
  // in-process dispatch and asserts exit plus the stdout/stderr
  // matchers (exact `stdout`, substring `stdoutIncludes`, semantic
  // `stdoutJson`, substring `stderrIncludes`). The "{version}"
  // placeholder in a matcher stands for this implementation's own
  // version. The corpus pre-excuses implementations per case
  // (`pending`); asciichem-ts is pre-excused for none — and if a
  // corpus-side CLI addition lands, the family-coverage report above
  // fails until this runner acknowledges it.
  describe("CLI contract", () => {
    const version = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")).version as string;
    const substitute = (text: string): string => text.replaceAll("{version}", version);

    const dispatch = async (
      fixture: Fixture,
    ): Promise<{ code: number; stdout: string; stderr: string }> => {
      let stdout = "";
      let stderr = "";
      const code = await runCli(fixture.invocation ?? [], {
        out: (text) => {
          stdout += text;
        },
        err: (text) => {
          stderr += text;
        },
        stdin: () => {
          throw new Error(`${fixture.id}: the corpus carries no stdin cases`);
        },
      });
      return { code, stdout, stderr };
    };

    const excused = cliCases.filter((f) => (f.pending ?? []).includes("asciichem-ts"));

    for (const fixture of cliCases) {
      it.runIf(!excused.includes(fixture))(fixture.id, async () => {
        const { code, stdout, stderr } = await dispatch(fixture);
        expect(code, `${fixture.id}: exit code (stderr: ${JSON.stringify(stderr)})`).toBe(fixture.exit);
        if (fixture.stdout !== undefined) {
          expect(stdout, fixture.id).toBe(substitute(fixture.stdout));
        }
        for (const included of fixture.stdoutIncludes ?? []) {
          expect(stdout, fixture.id).toContain(substitute(included));
        }
        for (const included of fixture.stderrIncludes ?? []) {
          expect(stderr, fixture.id).toContain(substitute(included));
        }
        if (fixture.stdoutJson !== undefined) {
          // Semantic equality: parsed JSON, so key order cannot fail.
          expect(JSON.parse(stdout), fixture.id).toEqual(fixture.stdoutJson);
        }
      });
    }

    it("reports the pre-excused cases (none for this implementation)", () => {
      expect(cliCases.length, "the corpus carries CLI cases").toBeGreaterThan(0);
      expect(excused.map((f) => f.id)).toEqual([]);
    });
  });

  // CML round-trip family: parse, emit the CML wire through the
  // leptris engine, re-parse, and demand the canonical text back (the
  // three-way contract). `parses: false` cases reject.
  describe("CML round-trip", () => {
    beforeAll(async () => {
      await initCml();
    });

    for (const fixture of cmlCases) {
      it(fixture.id, () => {
        if (fixture.parses === false) {
          expect(() => parseText(fixture.input as string), fixture.id).toThrow(ParseError);
          return;
        }
        expect(fixture.parses, `${fixture.id} must parse`).toBe(true);
        const input = fixture.input as string;
        const cml = parseText(input).toCml();
        // An alias-spelling input lands on the canonical text (the
        // fixture's `text` field records it; defaults to the input).
        expect(parseCmlToFormula(cml).toText(), fixture.id).toBe(fixture.text ?? input);
      });
    }
  });

  // The rinchi family: the reaction-identity oracle over the recorded
  // bytes. Engine-postured like the linter family — this family needs
  // an engine that ships the reaction-identity surface (the chemomer
  // wasm extra, 1.1.0+); the no-engine posture skips the whole family
  // with a visible report (a missing engine is a posture, not a
  // failure). Two directions per case, per the runner contract:
  // derive — the input edge (RXNfile xor RDfile) assembles the five
  // oracle lines byte-identically (keys re-stripped of their
  // `Short/Long/Web-RInChIKey=` headers; the RD edge exports the
  // identifier line only, the other four riding the RXN exports'
  // assembly under the engine's own gate); decode — the identifier
  // (+ RAuxInfo companion) reads back into the role-resolved
  // components, in role order for the directional readings (the
  // direction flag recovers the real roles), order-free for the
  // forced-equilibrium ones (an equilibrium is symmetric — either
  // group may output first), the flag pinning the reading itself.
  // The forced-equilibrium readings additionally skip the derive
  // comparison and report: the oracle recorded them under the forced
  // flag, for which the wasm surface carries no entry (their RXNfiles
  // parse directional) — the decode direction still gates every case.
  describe("rinchi family (the reaction-identity oracle)", () => {
    const posture: "none" | "inchi" = chemomerAvailable() ? "inchi" : "none";
    let engine: RinchiSurface | null = null;
    beforeAll(async () => {
      if (posture === "inchi") engine = await rinchiChemomer();
    });

    // The forced-equilibrium readings derive under the oracle's
    // forced flag; the natural-directional wasm derive cannot
    // reproduce those bytes, so their derive comparisons skip and are
    // reported (the reference rs gate, with its model API, owns them).
    const deriveSkipped = rinchiCases
      .filter((f) => f.forceEquilibrium)
      .map((f) => f.id);
    // The posture skip is part of the report, never silent: in the
    // no-engine posture the whole family is listed here, and the list
    // changes only when the corpus's rinchi family changes.
    const postureSkipped = posture === "none" ? rinchiCases.map((f) => f.id) : [];

    // The component table's wire form (the engine's documented decode
    // output): the direction-flag line, TAB-separated
    // `inchi<TAB>aux<TAB>key` triples grouped by bare `<>` role
    // separators (reactants, products, agents), trailing newline.
    interface ComponentTriple {
      inchi: string;
      aux: string;
      inchikey: string;
    }
    const parseComponentTable = (
      table: string,
    ): { flag: string; reactants: ComponentTriple[]; products: ComponentTriple[]; agents: ComponentTriple[] } => {
      const lines = table.split("\n");
      if (lines.at(-1) === "") lines.pop();
      const flag = lines.shift() ?? "";
      const roles = { reactants: [], products: [], agents: [] } as Record<
        "reactants" | "products" | "agents",
        ComponentTriple[]
      >;
      const roleOrder: ("reactants" | "products" | "agents")[] = ["reactants", "products", "agents"];
      let role = 0;
      for (const line of lines) {
        if (line === "<>") {
          role += 1;
          continue;
        }
        if (role >= roleOrder.length) throw new Error("component table carries too many role separators");
        const [inchi, aux, inchikey] = line.split("\t");
        roles[roleOrder[role]].push({ inchi: inchi ?? "", aux: aux ?? "", inchikey: inchikey ?? "" });
      }
      return { flag, ...roles };
    };

    // Strips a key line's header for the corpus's headerless
    // comparison (the keys ride the engine's output headered).
    const stripKeyHeader = (line: string, header: string): string =>
      line.startsWith(header) ? line.slice(header.length) : line;

    for (const fixture of rinchiCases) {
      it.runIf(posture === "inchi")(fixture.id, () => {
        const rinchi = engine as RinchiSurface;

        // The decode direction — every case runs it. The identifier
        // (+ companion) reads back into the component table.
        const decoded = parseComponentTable(
          rinchi.rinchiDecode(fixture.rinchi as string, fixture.rauxinfo ?? ""),
        );
        expect(decoded.flag, `${fixture.id}: direction flag`).toBe(
          fixture.forceEquilibrium ? "=" : "+",
        );
        if (fixture.forceEquilibrium) {
          // Symmetric: the components compare order-free across the
          // three roles (the flag above pins the reading itself).
          const expected = [
            ...(fixture.components?.reactants ?? []),
            ...(fixture.components?.products ?? []),
            ...(fixture.components?.agents ?? []),
          ].sort();
          const actual = [
            ...decoded.reactants,
            ...decoded.products,
            ...decoded.agents,
          ]
            .map((component) => component.inchi)
            .sort();
          expect(actual, `${fixture.id}: decoded components`).toEqual(expected);
        } else {
          // The direction flag recovers the real roles for the
          // directional readings — roles compare in wire order.
          expect(
            decoded.reactants.map((component) => component.inchi),
            `${fixture.id}: decoded reactants`,
          ).toEqual(fixture.components?.reactants ?? []);
          expect(
            decoded.products.map((component) => component.inchi),
            `${fixture.id}: decoded products`,
          ).toEqual(fixture.components?.products ?? []);
          expect(
            decoded.agents.map((component) => component.inchi),
            `${fixture.id}: decoded agents`,
          ).toEqual(fixture.components?.agents ?? []);
        }

        // The derive direction: the input edge assembles the oracle
        // lines byte-identically.
        if (fixture.forceEquilibrium) {
          // Reported in the family's derive-skip report below.
          return;
        }
        const actual: Record<string, string> =
          fixture.rxnfile !== undefined
            ? {
                rinchi: rinchi.rinchiFromRxn(fixture.rxnfile),
                rauxinfo: rinchi.rinchiAuxFromRxn(fixture.rxnfile),
                rinchikey: stripKeyHeader(
                  rinchi.rinchiShortKeyFromRxn(fixture.rxnfile),
                  "Short-RInChIKey=",
                ),
                longKey: stripKeyHeader(
                  rinchi.rinchiLongKeyFromRxn(fixture.rxnfile),
                  "Long-RInChIKey=",
                ),
                webKey: stripKeyHeader(
                  rinchi.rinchiWebKeyFromRxn(fixture.rxnfile),
                  "Web-RInChIKey=",
                ),
              }
            : {
                // The RD edge exports the identifier line only; the
                // other four lines ride the RXN exports' assembly, and
                // the engine's own gate owns their full per-line
                // comparison.
                rinchi: rinchi.rinchiFromRd(fixture.rdfile as string),
              };
        for (const [field, value] of Object.entries(actual)) {
          expect(value, `${fixture.id}: derive ${field}`).toBe(fixture[field]);
        }
      });
    }

    it("reports the posture-skipped family", () => {
      expect(postureSkipped, "the skipped rinchi cases").toEqual(
        posture === "none" ? rinchiCases.map((f) => f.id) : [],
      );
      if (posture === "none") {
        expect(postureSkipped.length, "the corpus carries rinchi cases").toBeGreaterThan(0);
      }
    });

    it("reports the derive-skipped cases (forced equilibrium rides decode)", () => {
      expect(deriveSkipped).toEqual(rinchiCases.filter((f) => f.forceEquilibrium).map((f) => f.id));
      expect(deriveSkipped.length, "the corpus carries forced-equilibrium readings").toBeGreaterThan(0);
    });
  });
});
