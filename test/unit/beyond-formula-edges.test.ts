import { describe, expect, it } from "vitest";
import { parseText } from "../../src/parser.js";
import { ParseError } from "../../src/errors.js";
import "../../src/index.js";

// Cross-runtime parity at the edges of the keyword records
// (found by the differential fuzz): the bare keyword, parameter
// whitespace, empty values, a second `=` or `/`, empty condition
// brackets, and the mechanism's trailing clauses.
const CASES: [string, string][] = [
  ["crystal", "crystal"],
  ["crystalNa", "crystal Na"],
  ["crystal[ NaCl ](a=1)", "crystal[NaCl](a=1)"],
  ["crystal[NaCl](a=1){ }", "crystal[NaCl](a=1)"],
  ["crystal( a = 1 )", "crystal(a=1)"],
  ["crystal(a =1)", "crystal(a=1)"],
  ["crystal(a)", "crystal"],
  ["crystal(a=)", "crystal(a=)"],
  ["crystal(a=1,b)", "crystal(a=1)"],
  ["crystal(a=1,b=)", "crystal(a=1,b=)"],
  ["crystal(a=1=2)", "crystal(a=1=2)"],
  ["crystal[NaCl](a=5.64,b=5.64,c=5.64→alphp=90,beta=90,gLmma=90)", "crystal[NaCl](a=5.64,b=5.64,c=5.64→alphp=90,beta=90)"],
  ["spectrum", "spectrum"],
  ["spectrum[ nmr ](type=1H)", "spectrum[nmr](type=1H)"],
  ["spectrum[nmr]( a = 1 )", "spectrum[nmr](a=1)"],
  ["spectrum[nmr](a)", "spectrum[nmr](a=)"],
  ["spectrum[nmr](=1)", "spectrum[nmr]"],
  ["spectrum[nmr](a=1=2)", "spectrum[nmr](a=1=2)"],
  ["spectrum[nmr]( )", "spectrum[nmr]"],
  ["spectrum[nmr]{:}", "spectrum[nmr]{\n  : \n}"],
  ["spectrum[nmr]{1.2:}", "spectrum[nmr]{\n  1.2: \n}"],
  ["spectrum[ir]{3300\": 100 \"O-H}", "spectrum[ir]{\n  3300O-H:  \": 100 \"\n}"],
  ["calc(/)", "calc(/)"],
  ["calc(b3lyp/)", "calc(b3lyp/)"],
  ["calc(/6-31g)", "calc(/6-31g)"],
  ["calc(a/b/c)", "calc(a/b/c)"],
  ["calc(a//b)", "calc(a//b)"],
  ["calc( / )", "calc(/)"],
  ["calc(b3lyp){: -234.5}", "calc(b3lyp){\n  : -234.5\n}"],
  ["calc(b3lyp){ : -234.5 }", "calc(b3lyp){\n  : -234.5\n}"],
  ["A <=>[k][] B", "A <=>[k] B"],
  ["A ->[k][] B ->[m][] C", "A ->[k] B ->[m] C"],
  ["A ->[ ][] B", "A ->[ ] B"],
  ["A ->[][k] B", "A ->[][k] B"],
  ["A -> B ->[k][] C", "A -> B ->[k] C"],
  ["mechanism", "mechanism"],
  ["mechanism{spectator:}", "mechanism"],
  ["mechanism{spectator:  }", "mechanism"],
  ["mechanism{step1: A -> B |}", "mechanism{\n  step1: A -> B\n}"],
  ["mechanism{step1: A -> B | }", "mechanism{\n  step1: A -> B\n}"],
  ["mechanism{step1: A -> B | flow: }", "mechanism{\n  step1: A -> B\n}"],
  ["mechanism{step1: }", "mechanism{\n  step1: \n}"],
  ["mechanism{: A -> B}", "mechanism{\n  : A -> B\n}"],
];

const REJECTS: string[] = [
  "mechanism{step1: A | | flow: B > C}",
  "mechanism{step1: A | |}",
  "mechanism{step1: A -> B | flow: A >}",
  "mechanism{step1: A -> B | bad: x}",
  "spectrum[nmr]{1.2}",
  "spectrum[nmr]{\"\"}",
  "calc(b3lyp){energy}",
];

describe("beyond-formula edges", () => {
  for (const [source, expected] of CASES) {
    it(`canonical text: ${JSON.stringify(source)}`, () => {
      expect(parseText(source).toText()).toBe(expected);
    });
  }
  for (const source of REJECTS) {
    it(`rejects ${JSON.stringify(source)}`, () => {
      expect(() => parseText(source)).toThrow(ParseError);
    });
  }
});
