# asciichem-ts

[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/asciichem/asciichem-ts/badge)](https://scorecard.dev/viewer/?uri=github.com/asciichem/asciichem-ts)

TypeScript implementation of [AsciiChem](https://asciichem.org) — an
ASCII syntax for chemistry that parses into a **semantic model**
(atoms, bonds, isotopes, charges, reactions, electron configurations),
not typography. The defining fix over AsciiMath: `^14C` binds the
isotope to the atom (`Atom(element: "C", isotope: "14")`), never to a
phantom `{}` carrier.

This is the npm package **`asciichem`** (strategy A of
[ADR-0001](https://github.com/asciichem/asciichem-ts/blob/main/docs/adr/0001-language-bindings.adoc)):
a native per-language implementation conforming to the shared
contracts — `asciichem-model` (canonical JSON wire form) and
`asciichem-tests` (shared conformance corpus). The Ruby gem remains
the reference implementation; both must pass the same corpus.

## Install

```sh
npm install asciichem
```

The InChI engine is an optional extra — install it alongside to enable
`identity` derivation and the engine-postured linter cross-check (the
`inchi-posture` CI job runs the suite with it; the default install
keeps the no-engine posture):

```sh
npm install chemomer   # the wasm InChI engine (published by chemomer-ts)
```

Embedded math (`` `K_c = 1` ``) is likewise an optional extra — install
the native TypeScript Plurimath alongside to render it byte-identically
with the reference (MathML, LaTeX; the `plurimath-posture` CI job runs
the corpus suite with the math goldens live; the default install keeps
the math-less posture, where the source degrades):

```sh
npm install @plurimath/plurimath   # the math engine (native TS Plurimath)
await registerPlurimathMath();        # before rendering (warms the XML layer)
```

`-t omml` (and `renderOmml(node)` / `node.toOmml()`) emits Office Math
Markup for embedded-math nodes through Plurimath's OMML writer — the same
`<m:oMathPara>` document as the Ruby reference (issue
[asciichem-ruby#350](https://github.com/asciichem/asciichem-ruby/issues/350)).
Non-math nodes throw `FormatError` (the CLI's `Format error: ` exit-2
family). In the math-less posture the embedded-math source degrades into a
plain `<m:oMath><m:r><m:t>…` run, the same degradation contract as the
other math formats.

`-t jats` (and `renderJats(node)` / `node.toJats()`) emits JATS-compatible
inline markup — a fragment (no XML declaration) serialized through leptris:
`<alternatives xmlns:xlink="http://www.w3.org/1999/xlink">` holding `<math>`
(the MathML rendering) and, for structures, an
`<inline-graphic xlink:href="data:image/svg+xml;base64,..."/>` carrying the
SVG rendering. Reactions and cascades are block-level and wrap their
`<alternatives>` in `<disp-formula>`. Embedded-math-only nodes omit the
graphic; plain text renders as escaped text inside `<alternatives>`. The
leptris warm-up is `await initJats()` (the CLI performs it for every
command):

```ts
await initJats();
parse("H_2O").toJats();   // <alternatives …><math …>…</math><inline-graphic …/></alternatives>
```

## Usage

```ts
import { parse, parseSmiles, parseMolfile } from "asciichem";

const formula = parse("2H_2 + O_2 ->[heat] 2H_2O");

formula.toText();        // canonical AsciiChem text (round-trip contract)
formula.toSvg();         // typographic SVG (true sub/superscripts)
formula.toModelJSON();   // asciichem-model v1 wire JSON

// Structures authored with bonds render as 2D skeletal diagrams:
parse("C1-C-C-C-C-C1").toStructuralSvg(); // cyclohexane hexagon

// Ingest external structures (TODO.v2 09) — same model, same renderers:
const aspirin = parseSmiles("CC(=O)OC1=CC=CC=C1C(=O)O");
aspirin.toStructuralSvg();
aspirin.toSmiles();      // deterministic writer; round-trips exactly
parseMolfile(molfileV2000Text);           // coordinates preserved
```

Rebuild the model from wire JSON with `fromModelJSON` (the lossless
core set; beyond-core node types are emission-only until their corpus
round-trip levels land).

The package also ships the `asciichem` CLI (the same offline command
set the Ruby and Rust runtimes expose) and bidirectional CML through
the leptris engine:

```sh
asciichem convert -i "H_2O" -t html    # mathml|text|html|latex|svg|structural-svg|model-json|cml|smiles|reaction-smiles|molfile|sdf|xyz|helm
asciichem convert -i "CCO>O>C=O" --from smiles -t reaction-smiles
asciichem convert -i "CC(=O)O" --from smarts -t smiles
asciichem convert -f records.sdf --from sdf -t smiles
asciichem convert -f water.xyz --from xyz -t xyz
asciichem convert -i "PEPTIDE1{His.Ser.Gln}$$$$V2.0" --from helm -t text
asciichem convert -i "peptide(direction=N->C){His-Ser}" -t helm
asciichem roundtrip -i "H_2O"          # exit non-zero on a mismatch
asciichem lint -i "H_2 + O_2 -> H_2O"  # -f json for the payload
asciichem validate -i 'H_2O @cas("50-7-8")'
asciichem parse-cml -i "<cml>…</cml>"  # CML → AsciiChem text
asciichem identity -i CCO --from smiles  # requires the chemomer extra
asciichem identity -i "peptide(direction=N->C){Ala-Gly}"  # sequence-sha256 + helm
asciichem identity -i "peptide(direction=N->C){Ala-Gly}" --expand  # + InChI (engine)
asciichem resolve --cas 50-78-2 --source chebi
asciichem cite --cas 50-78-2 --format bibtex  # relaton (default) | bibtex | csl | ris
asciichem tree
```

```ts
await initCml();                 // one leptris warm-up per process
parse("H_2O").toCml();           // canonical CML wire (aci: extensions included)
parseCmlToFormula(xml).toText(); // CML → model → canonical text
```

The chemistry-judgement tracks ride the same package (TODO.v2 02/07/08):

```ts
import {
  parse, runLinter, validIdentifier, ResolverRegistry,
  citationXml, citationBibtex, citationCslJson, citationRis, citationWrite,
} from "asciichem";

// Lint — chemistry checks over the model (total, never throws):
runLinter(parse("H_2 + O_2 -> H_2O"));
// [Diagnostic(error, "Reaction is not balanced: O: 2 vs 1", "Reaction")]

// Offline identifier validation (lexical/checksum only):
validIdentifier("cas", "50-78-2"); // true

// Resolve identifiers to substance records (network; cached in the
// user cache dir; the fetch transport is injectable for replay):
const registry = ResolverRegistry.shipped();
// pubchem, opsin, common_chemistry, wikidata, chebi, chembl — resolved
// in that precedence order; resolve() stops at the first answering
// source, resolveAll() fans out over every source (source-level
// failures skip that source). Attribution and licence ride every
// record: Wikidata CC0 1.0, ChEBI CC BY 4.0, ChEMBL CC BY-SA 3.0,
// Common Chemistry CC BY-NC 4.0. Limit the set when a use must stay
// NC/SA-free:
await registry.resolve({ value: "50-78-2", convention: "cas" });
await registry.resolve(
  { value: "50-78-2", convention: "cas" },
  { sources: ["pubchem", "opsin", "wikidata", "chebi"] },
);
// keyed lookups: wikidata (name/cas/inchi/inchikey/smiles), chebi
// (name/cas/inchi/inchikey/smiles), chembl (name/inchi/inchikey/smiles)

// Cite — one dataset-type bibitem per (substance, source). Relaton XML
// is the default format, built and serialized through the leptris
// engine; BibTeX, CSL-JSON, and RIS writers share the same fields:
await citationXml(substance); // <bibitem type="dataset" ...>
citationBibtex(substance);    // @misc{InChIKey, ..., note={...}}
citationCslJson(substance);   // CSL-JSON dataset item (compact, fixed key order)
citationRis(substance);       // TY  - DATA ... ER  -
await citationWrite(substance, "bibtex"); // relaton | bibtex | csl | ris
```

## Browser: the `<asciichem-formula>` custom element

`asciichem/element` registers a custom element that parses and renders in the
browser through the parsanol wasm engine — the PARG artifact is fetched and
verified over HTTP, one engine init per page:

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/asciichem@1.2.27/dist/browser/asciichem-element.js"></script>
<asciichem-formula>H_2O</asciichem-formula>
<asciichem-formula mode="structural-svg" lang="smiles">CCO</asciichem-formula>
<asciichem-formula mode="mathml">`K_c = 1`</asciichem-formula>
```

`npm run build:browser` builds the self-contained bundle
(`dist/browser/asciichem-element.js`: the runtime + parsanol wasm loader +
artifact, ~5.8 MB, one file); with a bundler, `import "asciichem/element"`.

| attribute | values | default |
|---|---|---|
| `mode` | `svg`, `structural-svg`, `mathml`, `html`, `latex`, `text` | `svg` |
| `lang` | `asciichem`, `smiles`, `molfile` | `asciichem` |
| `artifact-url` | URL of the PARG artifact JSON | the artifact shipped with the build |

The element's text content is the source; it re-renders when the content or an
attribute changes (MutationObserver + observedAttributes), renders inside a
Shadow DOM, paints a readable error for invalid sources, and dispatches a
`rendered` CustomEvent (`detail: { mode, lang }`). The module is SSR-safe
(importing it in Node touches no DOM API). `defineAsciiChemElement(tag)`
registers a custom tag name.

## Resource limits

Untrusted input is capped before the parser runs (issue
[asciichem-rs#144](https://github.com/asciichem/asciichem-rs/issues/144)):

| limit | value | constant |
|---|---|---|
| input size | 1 MiB | `MAX_INPUT_BYTES` |
| bracket nesting depth | 32 | `MAX_NESTING_DEPTH` |
| resolver response size | 1 MiB | `MAX_RESPONSE_BYTES` |
| resolver redirects | 3 | `MAX_REDIRECTS` |

A violation throws `LimitError` (a `ParseError` subclass) with the message
`input limit exceeded: ...`. The nesting scan skips quoted text and backtick
math; SMILES and molfile inputs are size-capped only.

The resolver transport (`NetFetch` in `src/resolver/adapter.ts`) is
HTTPS-only, follows at most `MAX_REDIRECTS` redirect hops, uses a 15 s
overall timeout, and refuses any response body over `MAX_RESPONSE_BYTES` —
the declared `Content-Length` is checked first, then the streamed body is
capped (`readCapped`). The on-disk resolution cache applies the same
ceiling: an oversized entry reads as a miss and an oversized substance is
not written.

## Quantitative tools

Three calculations on the semantic model (issue
[asciichem-ruby#352](https://github.com/asciichem/asciichem-ruby/issues/352)):
`balance`, `mass`, and `oxidation` — each accepts AsciiChem source text or a
parsed `Formula`; failures raise `QuantitiesError`.

```ts
import { parse, balance, mass, oxidation, formatMass, formatOxidation } from "asciichem";

balance("C_3H_8 + O_2 -> CO_2 + H_2O").toText();
// "C_3H_8 + 5O_2 -> 3CO_2 + 4H_2O"
mass("H_2O");
// { formula: "H_2O", molarMass: 18.015, exactMass: 18.010565, composition: [...] }
formatOxidation(oxidation("H_2SO_4"));
// "H_2SO_4: H +1, O -2, S +6"
```

```sh
asciichem balance -i "C_3H_8 + O_2 -> CO_2 + H_2O" [--json]
asciichem mass -i "H_2O" [--json]
asciichem oxidation -i "H_2SO_4" [--json]
```

- **balance** solves the smallest positive integer stoichiometric coefficients
  over element and charge conservation by exact rational Gaussian elimination.
  Redox reactions balance through charge conservation. No solution, an
  underdetermined system, or a non-positive coefficient throws with the reason.
- **mass** returns the molar mass from standard atomic weights (Hill-order
  composition rows with mass fractions) and the exact (monoisotopic) mass —
  isotope-aware via the nuclide tables (`MONOISOTOPIC_MASSES`,
  `NUCLIDE_MASSES` in `src/periodic-table.ts`). Adducts, ions and hydrates are
  included; an element without data yields `null` masses. Rounding: molar mass
  4 decimals, exact mass and mass fractions 6 decimals.
- **oxidation** assigns states from standard rules (F, alkali and
  alkaline-earth metals, Zn/Ag/Sc/Al, H, O, halogens) and charge conservation;
  a single unassigned element is solved exactly, several are searched over
  bounded candidate states. A fractional state (`S_4O_6^2-`) or an ambiguous
  assignment (`SOCl_2`) throws explicitly instead of guessing.

The CLI `--json` payload keys match the Ruby reference (`mass_fraction`,
`oxidation_state`, `by_element`, ...).

## CIF interchange

CIF (IUCr Crystallographic Information File) import and export for the
`crystal[...]` model (issue
[asciichem-ruby#346](https://github.com/asciichem/asciichem-ruby/issues/346)):

```ts
import { parseCif, writeCif } from "asciichem";

const formula = parseCif(cifText);   // Formula with one Crystal per data_ block
writeCif(formula);                   // minimal deterministic CIF (one block per crystal)
formula.nodes[0].toCif();            // same for a single Crystal
```

```sh
asciichem convert -f nacl.cif --from cif -t text
asciichem convert -i "crystal[NaCl](a=5.64,sg=Fm-3m){Na@f(0,0,0)}" -t cif
```

- **Import** reads `data_<name>` blocks, cell tags (`_cell_length_a/b/c`,
  `_cell_angle_alpha/beta/gamma`, with standard uncertainties like `5.640(2)`
  dropped), the space group (`_symmetry_space_group_name_H-M`, then
  `_space_group_name_H-M_alt`, `_space_group_IT_number`,
  `_symmetry_Int_Tables_number`), and `_atom_site_*` loops
  (`_atom_site_label`, `_atom_site_type_symbol`, `_atom_site_fract_x/_y/_z`,
  optional `_atom_site_occupancy`) into `@f(x,y,z)` atoms, keeping the label
  as `@t("Na1")`. `#` comments, quoted values and `;` text fields are
  handled; non-atom-site loops are skipped; multiple `data_` blocks become
  multiple `Crystal` nodes. Malformed input — missing fractional coordinates,
  invalid numbers, bad loop counts, unterminated quotes/text fields, `save_`
  frames — throws `ParseError` with the line number.
- **Export** writes cell tags, the space group (quoted when needed), and an
  atom-site loop with fractional coordinates; `crystal → CIF → parseCif`
  reproduces the same model.

## mhchem import

Import of LaTeX `mhchem` notation (`\ce{...}` / `\pu{...}`) into the
semantic model (issue
[asciichem-ruby#345](https://github.com/asciichem/asciichem-ruby/issues/345)):

```ts
import { parseMhchem, translateMhchem } from "asciichem";

parseMhchem("\\ce{2H2 + O2 -> 2H2O}").toText(); // "2H_2 + O_2 -> 2H_2O"
translateMhchem("\\ce{H2O}");                   // "H_2O"
```

```sh
asciichem convert -i '\ce{2H2 + O2 -> 2H2O}' --from mhchem -t text
```

The importer translates the supported subset into canonical AsciiChem text
and parses that with the one parser. Supported: formula subscripts
(`H2O` → `H_2O`), `_`/`^` groups (`Ca^{2+}`, `SO4^{2-}`), isotope prefixes
(`^{14}C`, `^14C` → `^14C`; left subscripts `^{14}_{6}C` → `^14_6C`),
charges (`Na+`, `Fe3+`, `SO4^2-`), coefficients (`2 H2O` → `2H_2O`), groups
(`Ca(OH)2` → `Ca(OH)_2`), states `(s)/(l)/(g)/(aq)` and `\text{(l)}`,
arrows `->`, `<-`, `<=>`, `<->` (shifted `<=>>`/`<<=>` map to `<=>`),
conditions `->[above]`/`->[][below]`/`->[above][below]`, cascades, bonds
`-`, `=`, `#`, `\bond{...}` (`->`→`~>`, `>`→`>-`, `<`→`-<`, `~`→`~~`),
LaTeX's `\equiv{}`, adducts `.` and `\cdot`, and `\pu{...}`/`$...$` math
(embedded-math node, content verbatim; rendering stays Plurimath).
Unsupported constructs throw a positioned `ParseError`
(`mhchem: <reason> at character N`). `\ce{...}` imports round-trip
through `toLatex()` and re-import (documented limits: below-only arrow
conditions flatten in `to_latex`; `\pu` math is not re-imported through
Plurimath LaTeX).

## JCAMP-DX and spectrum plots

JCAMP-DX import and the spectrum stick-plot SVG formatter (issue
[asciichem-ruby#347](https://github.com/asciichem/asciichem-ruby/issues/347)):

```ts
import { parseJcamp, parse, renderSpectrumPlot } from "asciichem";

const formula = parseJcamp(jcampText); // Formula with one Spectrum
parse(spectrumText).toSvg();           // the stick plot (SVG formatter dispatch)
renderSpectrumPlot(spectrum);          // same, directly
```

```sh
asciichem convert -f ethanol.jdx --from jcamp -t text
asciichem convert -f ethanol.jdx --from jcamp -t svg
```

- **Import** (`--from jcamp`, alias `--from jdx`): LDRs up to `##END=`
  (`TITLE`, `JCAMP-DX`, `DATA TYPE` mapped to `ir`/`nmr`/`ms`/`raman`/
  `uv-vis`/`fluorescence`, `XUNITS`/`YUNITS` as `xunits`/`yunits` params,
  `FIRSTX`/`LASTX`/`NPOINTS`/`XFACTOR`/`YFACTOR`/`FIRSTY`), known metadata
  records and `##$…` comments skipped, `$$` comments stripped. Data forms:
  `PEAK TABLE=(XY..XY)`, `XYPOINTS=(XY..XY)`, `XYDATA=(XY..XY)` and AFFN
  `XYDATA=(X++(Y..Y))` (FIRSTX/LASTX step, NPOINTS validated). Packed
  encodings reject as unsupported; malformed/truncated input throws a
  positioned `ParseError`.
- **Stick-plot SVG**: `-t svg` (and `toSvg()`) dispatches on node type; a
  Spectrum renders as a 480×320 plot with axes, ticks and unit labels, one
  stick per peak proportional to intensity, a type/title label, and
  accessible `<title>`/`<desc>`/`aria-label`. Missing or non-numeric
  intensity draws at the default intensity 1 (full height when no numeric
  intensities exist). Deterministic numeric formatting.

## Electrochemistry: electrons, half-reactions, and cells

Grammar v0.12.0 (asciichem-grammar#20) adds the free electron, the
half-reaction, and electrochemical cell notation:

```ts
parseText("e^-");                             // Electron
parseText("Fe^3+ + e^- -> Fe^2+").toText();   // half-reaction
parseText("Zn(s) | Zn^2+(aq) || Cu^2+(aq) | Cu(s)"); // Cell with HalfCell sides
```

- **Free electron** (`Electron`): `e^-` (charge `-`) or `e^+` (charge
  `+`), optionally coefficiented (`2e^-`). The charge superscript is
  required, so a trailing lowercase `e` (the systematic element name
  `Uue`) cannot split into an atom plus a bare electron. Electrons carry
  no atoms: they count in the linter's charge balance only.
- **Half-reactions**: reaction terms accept electrons, so
  `Fe^3+ + e^- -> Fe^2+` and `Cu^2+ + 2e^- -> Cu(s)` are ordinary
  `Reaction`s; the charge-balance linter passes them clean.
- **Cells** (`Cell` / `HalfCell`): two half-cells joined by the salt
  bridge `||`, each half-cell a `|`-separated species list:
  `Zn(s) | Zn^2+(aq) || Cu^2+(aq) | Cu(s)`. Whitespace around the
  separators is optional and canonicalised to one space.
- **Formats**: Text/HTML/LaTeX/MathML/SVG render both constructs; the
  wire form gains `electron` (`charge`, optional `coefficient`) and
  `cell` (`left`/`right` molecule arrays); CML carries top-level
  electrons/cells through the `aci:` text channel and reaction electrons
  as atom-less molecules titled `electron`.

## Structure interchange: atom maps, reaction SMILES, SMARTS, SDF, XYZ

Reaction atom maps, reaction SMILES, the SMILES-compatible SMARTS
subset, multi-record SDF, and XYZ coordinate records (issue
[asciichem-ruby#348](https://github.com/asciichem/asciichem-ruby/issues/348)):

```ts
import {
  parse, parseSmiles, writeSmiles, parseReactionSmiles, writeReactionSmiles,
  parseSmarts, parseSdf, writeSdf, parseXyz, writeXyz,
} from "asciichem";

// Reaction atom maps: SMILES bracket `:n` ↔ Atom.atomMap ↔ `@map(n)`
const mapped = parseSmiles("[C:1]O");
mapped.toText();                      // "C@map(1)-O"
parse("C@map(1)").toModelJSON();      // atom node carries "atomMap":"1"

// Reaction SMILES: reactants>agents>products (agents ride the above condition)
const reaction = parseReactionSmiles("[CH3:1][OH:2]>>[CH3:1]O");
writeReactionSmiles(reaction);        // "[CH3:1][OH:2]>>[CH3:1]O"
parseReactionSmiles("CCO>O>C=O").toText();  // "C-C-O ->[O] C=O"

// SMARTS: the SMILES-compatible subset parses; query features reject explicitly
parseSmarts("CC(=O)O");
parseSmarts("*CC");                   // raises ParseError (SMARTS query feature '*')

// Multi-record SDF ($$$$-delimited molblocks) and XYZ coordinate records
const records = parseSdf(sdfText);    // => Formula[] (one Molecule each)
const sdf = writeSdf(records);        // molblocks each ended by $$$$
const coords = parseXyz(xyzText);     // => Formula[] (x2/y2/z2 coordinates)
const xyz = writeXyz(coords);         // canonical XYZ records
```

- **Atom maps** ride `Atom.atomMap`, the wire's `atomMap`, the
  canonical text `@map(n)`, and CML's `aci:atomMap` atom attribute.
- **Reaction SMILES** parses into a forward `Reaction`; the agents
  section maps to the above-arrow condition text (agent molecules
  joined by ` . `). The writer rejects non-forward arrows, below-arrow
  conditions, stoichiometric coefficients, and phase/state marks.
- **SMARTS** query features (wildcards `*`, `[#6]`, `[NX3]`, `!`, `&`,
  `|`, `,`, `;`, `$`, `~` bonds, unknown element symbols, lowercase
  query letters) raise `ParseError` naming `SMARTS` — never silently
  mis-parsed as SMILES.
- **SDF** parses `$$$$`-delimited V2000 records into `Formula`s (one
  `Molecule` each) and writes molblocks each ended by `$$$$`.
- **XYZ** parses one or more records (atom count, comment line,
  `Element x y z` lines) into `Formula`s whose atoms carry x2/y2/z2
  coordinates; the writer emits six-decimal coordinates with a blank
  comment line unless a comment argument is given.

The CLI accepts the same grammars: `--from smiles` auto-detects reaction
SMILES (`>`), and `--from reaction-smiles|smarts|sdf|xyz` selects them
explicitly; `-t reaction-smiles|sdf|xyz` emits them.

## Atom-mapped mechanism flows

Mechanism electron-flow markers bind to reaction atoms through the
`@map(n)` atom maps
([asciichem-ruby#351](https://github.com/asciichem/asciichem-ruby/issues/351)):

```ts
const src =
  "mechanism{\n  s1: C@map(1)-Br@map(2) + O@map(3) -> C@map(1)-O@map(3) + Br@map(2) | flow: :2 > :3\n}";
const formula = parse(src);
const flow = (formula.nodes[0] as Mechanism).steps[0].flows[0];
flow.sourceMap;       // "2"
flow.targetMap;       // "3"
formula.toText();     // round-trips the :N endpoints
runLinter(formula);   // [] (clean reaction centre)
```

- **Mapped flow endpoints** — any flow endpoint may be `:N` (an atom
  map id) instead of plain text; mixed flows such as `C-Br > :1` are
  allowed. The wire form carries `sourceAtomMap` / `targetAtomMap`
  beside the canonical `source` / `target` endpoint text, and CML
  round-trips through the mechanism text carrier.
- **Reaction-centre validation** (`mechanism_flow`) parses each
  step's reaction and compares the mapped atoms' bond-order sums
  across the reactants and products: `flow-source-not-broken` (source
  atom keeps its bonds), `flow-target-not-formed` (target atom gains
  no bond), and `unmapped-flow` (a mapped atom absent from its
  expected side is an error; a plain-text endpoint with no map is a
  warning).

## Polymers and biologics: repeat units, peptides, nucleic acids, and HELM

Grammar v0.14.0 (asciichem-grammar#24,
[asciichem-ruby#353](https://github.com/asciichem/asciichem-ruby/issues/353))
adds polymer, peptide, and nucleic-acid nodes (asciichem-model#34):

```ts
import { parse, parseHelm, writeHelm } from "asciichem";

const poly = parse("polymer[PE](n=1000,head=H,tail=H){CH_2-CH_2}");
poly.nodes[0];                 // Polymer
poly.toText();                 // round-trips the canonical form

parse("peptide[d-Ala-d-Ala](direction=N->C,N=H,C=OH){D-Ala-D-Ala}");
parse("nucleic[siRNA](direction=5->3){A-U-G-C(m6A)-A}");

// HELM is an ingest/egress edge (--from helm, -t helm)
parseHelm("PEPTIDE1{His.Ser.Gln}$$$$V2.0").toText();
// "peptide(direction=N->C){His-Ser-Gln}"
writeHelm(parse("nucleic[DNA](direction=5->3){A-G-C-T}"));
// "DNA1{d(A)P.d(G)P.d(C)P.d(T)P}$$$$V2.0"
```

- **Polymer** (`Polymer`) — `polymer[Name](params){repeat-unit}`.
  Parameters are `key=value` pairs over `n` (degree of
  polymerization: positive integer or `unknown`), `head` / `tail`
  end groups, `dispersity`, `tacticity`, `type`, and `ratio`; an
  unknown key is a `ParseError`. Block copolymers list
  `block[Name](n=Count){repeat-unit}` blocks joined by the adduct
  ` . ` connective at brace depth 0. The repeat-unit fragment is an
  ordinary AsciiChem molecule. `Polymer.children()` is empty: element
  and valence checks skip repeat-unit boundaries.
- **Peptide** (`Peptide`) — `peptide[Name](direction=N->C,N=<cap>,C=<cap>){residues}`
  with `direction` `N->C` (default) or `C->N`. Residues are the 20
  standard three-letter IUPAC codes plus `Sec` and `Pyl`, separated
  by `-`; one-letter shorthand (`A`–`V`, `U` Sec, `O` Pyl) maps to the
  three-letter canonical codes (`D-A-G` is `Asp-Ala-Gly`; `D`/`L`
  before a three-letter code or prefix modifier stay modifiers).
  Modifications are prefix (`D-`, `L-`, `Ac-`, `Boc-`,
  `Fmoc-`) or suffix (`-NH2`, `-OH`) and ride `modification`. The
  model keeps the authored residue order; renderers typeset N→C
  order (a `C->N` spelling reverses it) with terminal caps.
- **Nucleic acid** (`NucleicAcid`) —
  `nucleic[Name](direction=5->3,N=<cap>,C=<cap>){bases}` with
  `direction` `5->3` (default) or `3->5`. DNA accepts `A C G T`,
  RNA accepts `A C G U`; `T` in RNA or `U` in DNA is a mixed-alphabet
  `ParseError`. `kind` is inferred from the name (`siRNA`, `DNA`)
  else from the bases (`T` → DNA, `U` → RNA, default DNA). Base
  modifications are parenthesised (`C(m6A)`).
- **Canonical text** — each node round-trips through `toText()`:
  polymer params emit in canonical order `n, head, tail, dispersity,
  tacticity, type, ratio` (only authored keys, no synthesized
  defaults); the `direction` parameter is always emitted for peptides
  and nucleic acids.
- **Wire and renderers** — the v1 wire forms (`polymer`, `peptide`,
  `nucleic-acid`) round-trip losslessly through `toModelJSON()` /
  `fromModelJSON()`; MathML/HTML/LaTeX render repeat-unit bracket
  notation `[ … ]_n` and sequence typography, SVG renders linear
  repeat-unit / sequence rows (the 2D structural SVG falls back to
  it), and JATS follows. CML carries all three through the `aci:`
  top-level text channel (`aci:polymer`, `aci:peptide`,
  `aci:nucleic-acid`): CML has a native `<polymer>` element, but the
  native mapping waits on a canonical polymer wire.
- **Linter** — `polymer_count` requires an outer `n` that is a
  positive integer or `unknown` and validates block `count`s (zero,
  leading zeros and non-numeric values are errors); `biologic_sequence`
  reports unknown residue codes and bases outside a node's alphabet
  for directly constructed models.
- **Identity posture** — biologic nodes carry a sequence-level
  identity: `identityFor` / `biologicIdentity` return the SHA-256 of
  the node's canonical text (`sequenceSha256`) and, for peptides and
  nucleic acids, the canonical HELM (`helm`; null for polymers).
  `--expand` (or `expand: true`) expands a fixed-size polymer,
  peptide, or nucleic acid to a discrete molecule within the 256-atom
  cap (`expandBiologic`) and derives its InChI/InChIKey through the
  configured engine. Engine-level rejection (`not InChI-able:
  polymer|peptide|nucleic-acid`) remains when a biologic node is
  passed directly to an engine.
- **HELM edge** — `parseHelm` / `writeHelm` (CLI `--from helm`,
  `-t helm`) support `PEPTIDE1{...}` (one-letter or three-letter
  natural residues including `U`/`O`, `[dX]` D-residues, bracketed
  modifications such as `[Ac-Ala]` / `[Ala-NH2]`, and terminal caps
  `[N=...]` / `[C=...]` with the `[ac]`/`[Ac]`/`[am]`/`[NH2]` ingest
  aliases), `DNA1{...}` / `RNA1{...}` (sugar monomers, bare base
  letters, base modifications such as `d(C(m6A))P`, and caps), and
  `$$$$V2.0`. Egress emits sequences in chemical order, reversing a
  reversed model direction (`C->N` / `3->5`). Other chemistries and
  malformed HELM raise positioned errors (`ParseError` on ingest,
  `FormatError` on egress).

## Conformance claim

Verified in CI against the [asciichem-tests](https://github.com/asciichem/asciichem-tests)
corpus and [asciichem-model](https://github.com/asciichem/asciichem-model)
schemas:

| Level | Claim |
|---|---|
| parse/reject | 100% — every corpus case parses or raises `ParseError` exactly as marked |
| L0 | 100% — emission validates against the v1 JSON Schemas |
| L1 | 100% — `parse(s).toText() === s` for every `roundTrip` case |
| L3 | 100% — `@`/`@@` chirality, directional bonds, parity-correct canonical SMILES; every stereo fixture |
| SMILES | 100% — ingestion + deterministic emission, every `structure/smiles/*` fixture (asciichem-tests v0.8.0) |
| molfile | 100% — V2000 ingestion + emission, every `structure/molfile/*` fixture |
| L2 (MathML goldens) | 100% — byte-identical against the corpus goldens; embedded-math rows are `referenceRender` (they embed the reference's Plurimath output): the `plurimath-posture` CI job installs `@plurimath/plurimath` and renders them live through it, while the default math-less posture skips them — a posture, not a failure |
| identifiers | 100% — the offline validator agrees with every `valid` marker |
| L4 (linter) | 100% — diagnostics match every expectation; the `inchi-posture` CI job installs the chemomer wasm engine and runs the engine-`inchi` cases, while the default job runs the no-engine posture (a posture, not a failure) |
| CML | 100% — three-way round-trip (`parse → toCml → parse → toText === input`) for every `cml-roundtrip` fixture, through the leptris engine; the `aci:` channels carry crystal/spectrum/calculation/zmatrix/mechanism and reaction conditions |
| mechanism flows | 100% — every `mechanisms.json` fixture's per-step electron-flow markers (endpoint text plus atom-map fields), keyed by step label |
| resolver | 100% — every replay case: exact request URL + adapter-declared headers, the substance wire record with pinned provenance, cache markers (TTL, `sha256(source:convention:value)`, serves-offline), per-source failure isolation |
| citation | 100% — every golden bibitem byte-equal, built and serialized through the leptris engine |
| CLI | 100% — the corpus's offline command set (`convert`/`roundtrip`/`lint`/`validate`/`parse-cml`/`version`/`tree`) dispatched in-process: exit codes, stdout bytes, JSON payloads, and the `{version}` placeholder |

Parsing runs through the compiled AsciiChem PARG artifact (vendored
at `src/parg/asciichem.json` from the asciichem-grammar contract — the
same checksummed artifact the Ruby reference and the Rust crate use)
over the parsanol wasm engine; the artifact's shape tree is adapted to
the capture shapes `src/transform.ts` consumes, so acceptance matches
the shared contract exactly.

### Conformance levels

Mapped onto the ecosystem's formal levels — see
[the levels document](https://www.asciichem.org/guides/conformance-levels/):

| Level | Claim |
|---|---|
| L0 notation | **yes** — parse/reject and canonical Text round-trip at 100% |
| L1 semantics | **yes** — wire emission validates against the v1 schemas; wire round-trip is lossless for the core set (beyond-core node types are emission-only) |
| L2 render | **yes** — canonical text, wire, MathML goldens, typographic and structural SVG, HTML and LaTeX |
| L3 stereo | **yes** — `@`/`@@` chirality, directional bonds, parity-correct canonical SMILES |
| L4 identity | **yes, engine-postured** — identity derivation runs through the optional chemomer wasm engine (`npm install chemomer`, verified by the `inchi-posture` CI job); without the extra, `identityFor` raises guidance (no bundled engine) |

## Where molecule structures come from

A molecular formula is **not** a structure: `C_2H_6O` is ethanol or
dimethyl ether. The chemistry world never infers connectivity from a
formula — structural diagrams are drawn from:

1. **Authored bonds and rings, or ingested SMILES/molfile** (what
   this package renders today): AsciiChem syntax carries connectivity
   inline — `CH_3-CH_2-OH`, ring closures `C1-C-C-C-C-C1`, wedges
   `>-`, stereo markers — and `parseSmiles`/`parseMolfile` bring
   database structures into the same model.
2. **Connection tables / line notations from databases** — molfile and
   SDF (PubChem, CAS), SMILES (PubChem canonical/isomeric, CAS),
   InChI (a derived identity encoding, usable for validation and
   citation more than for drawing). AsciiChem molecules can attach
   these via `@smiles("CCO")` / `@inchi(...)` annotations and ingest
   them with `parseSmiles`/`parseMolfile` (TODO.v2 09, landed).
3. **Resolution services** — validate identifiers and fetch structures
   from PubChem / CAS Common Chemistry / OPSIN (TODO.v2 07, 39, 40).

Accordingly, `toStructuralSvg()` renders molecules whose bonds are
authored, and falls back to typographic rendering for formula-only
molecules rather than inventing a structure the author did not state.

## Architecture

```
text ─► PARG artifact (parsanol wasm) ─► transform ─► model ─► formatter (visitor)
                                     │                     ├─ text  (canonicaliser)
                                     │                     ├─ svg   (typographic)
                                     │                     └─ structural-svg (2D layout)
                                     └─ wire ◄──────────────┘
                                       (asciichem-model v1 JSON)
```

- **`src/parg/`** — the checksummed PARG artifact (the grammar
  contract, shared byte-for-byte with asciichem-ruby and
  asciichem-rs) and the engine that parses it via
  [parsanol](https://www.npmjs.com/package/parsanol) and adapts the
  shape tree to the capture layer.
- **`src/transform.ts`** — capture tree → model (the only place
  superscripts disambiguate charge vs oxidation state, exactly as the
  reference's AtomBuilder).
- **`src/model.ts`** — node classes + `Visitor<T>`; new output formats
  are new visitors, no model edits (open/closed).
- **`src/layout.ts`** — deterministic 2D layout: pure molecule walker,
  `RingBonds` port, regular-polygon rings, zigzag chains.
- **`src/wire/`** — the v1 JSON interchange; types vendored from
  asciichem-model via `scripts/update-model-types.sh`.

## Release integrity

Every release is published to npm with trusted publishing and npm
provenance, and gets a GitHub Release on tag `v<version>` carrying:

- `asciichem-<version>.tgz` — the npm package tarball, with a
  build-provenance attestation (SLSA) generated for it
- `sbom.cdx.json` — a CycloneDX software bill of materials of the
  dependency set

Verify the build provenance of a downloaded release tarball with the
GitHub CLI:

```sh
gh attestation verify asciichem-<version>.tgz --repo asciichem/asciichem-ts
```

## Development

```sh
npm install
npm test             # unit + corpus conformance (clones corpus+model siblings)
npm run typecheck
npm run build
```

The corpus and model repos are expected as siblings (or point
`ASCIICHEM_CORPUS` / `ASCIICHEM_MODEL` at them).

## License

BSD-2-Clause — same as the rest of the AsciiChem ecosystem.
