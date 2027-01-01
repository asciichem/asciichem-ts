// Property-based parser invariants (fast-check): the parser only
// rejects malformed input with an AsciiChemError, and canonical text
// is a fixed point under reparse.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { AsciiChemError, parseText } from "../../src/index.js";

const printableAscii = fc.string({
  minLength: 1,
  maxLength: 24,
  unit: fc.constantFrom(
    ...Array.from({ length: 95 }, (_, index) => String.fromCharCode(0x20 + index)),
  ),
});

describe("parser properties", () => {
  it("only rejects malformed input with AsciiChemError", () => {
    fc.assert(
      fc.property(printableAscii, (input) => {
        try {
          parseText(input);
        } catch (error) {
          expect(error).toBeInstanceOf(AsciiChemError);
        }
      }),
      { numRuns: 300 },
    );
  });

  it("canonical text is idempotent under reparse", () => {
    fc.assert(
      fc.property(printableAscii, (input) => {
        let formula;
        try {
          formula = parseText(input);
        } catch (error) {
          expect(error).toBeInstanceOf(AsciiChemError);
          return;
        }
        const canonical = formula.toText();
        expect(parseText(canonical).toText()).toBe(canonical);
      }),
      { numRuns: 300 },
    );
  });
});
