import { describe, expect, it } from "vitest";
import { LimitError, ParseError, parseMolfile, parseSmiles } from "../../src/index.js";
import { parseText } from "../../src/parser.js";
import {
  MAX_INPUT_BYTES,
  MAX_NESTING_DEPTH,
  MAX_REDIRECTS,
  MAX_RESPONSE_BYTES,
  checkLimits,
  nestingDepth,
} from "../../src/limits.js";

describe("limits", () => {
  it("caps input size at 1 MiB and nesting depth at 32", () => {
    expect(MAX_INPUT_BYTES).toBe(1_048_576);
    expect(MAX_NESTING_DEPTH).toBe(32);
  });

  it("caps resolver responses at 1 MiB and redirects at 3", () => {
    expect(MAX_RESPONSE_BYTES).toBe(1_048_576);
    expect(MAX_REDIRECTS).toBe(3);
  });

  it("keeps LimitError a ParseError", () => {
    const error = new LimitError("input limit exceeded: test");
    expect(error).toBeInstanceOf(ParseError);
    expect(error.name).toBe("LimitError");
  });

  it("counts nested brackets, parens and braces", () => {
    expect(nestingDepth("Ca(OH)_2")).toBe(1);
    expect(nestingDepth("(NH_4)_2SO_4")).toBe(1);
    expect(nestingDepth("crystal(a=1){C@f(0,0,0)}")).toBe(2);
    expect(nestingDepth("H_2O")).toBe(0);
  });

  it("ignores quoted text and backtick math", () => {
    expect(nestingDepth('"(((("')).toBe(0);
    expect(nestingDepth("`((((`")).toBe(0);
  });

  it("accepts input at the limits", () => {
    expect(checkLimits("a".repeat(MAX_INPUT_BYTES)).length).toBe(MAX_INPUT_BYTES);
    const depth = MAX_NESTING_DEPTH;
    expect(checkLimits("(".repeat(depth) + "x" + ")".repeat(depth))).toBeTruthy();
  });

  it("rejects input one byte over the size limit", () => {
    expect(() => checkLimits("a".repeat(MAX_INPUT_BYTES + 1))).toThrow(LimitError);
    expect(() => checkLimits("a".repeat(MAX_INPUT_BYTES + 1))).toThrow(
      /input limit exceeded: \d+ bytes/,
    );
  });

  it("rejects input one level over the depth limit", () => {
    const depth = MAX_NESTING_DEPTH + 1;
    expect(() => checkLimits("(".repeat(depth) + "x" + ")".repeat(depth))).toThrow(
      new RegExp(`nesting depth ${depth}`),
    );
  });

  it("skips the depth check when nesting is false", () => {
    const depth = MAX_NESTING_DEPTH + 1;
    expect(checkLimits("(".repeat(depth) + "x", { nesting: false })).toBeTruthy();
  });

  it("parseText rejects too-deep and oversized sources with LimitError", () => {
    const depth = MAX_NESTING_DEPTH + 1;
    expect(() => parseText("(".repeat(depth) + "x" + ")".repeat(depth))).toThrow(LimitError);
    expect(() => parseText("H_2O" + " ".repeat(MAX_INPUT_BYTES))).toThrow(LimitError);
  });

  it("parseSmiles and parseMolfile reject oversized input", () => {
    const source = "C".repeat(MAX_INPUT_BYTES + 1);
    expect(() => parseSmiles(source)).toThrow(LimitError);
    expect(() => parseMolfile(source)).toThrow(LimitError);
  });
});
