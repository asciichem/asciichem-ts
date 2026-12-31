// Resource limits for untrusted input (asciichem-rs#144).
//
// A hard ceiling on the input size and on bracket nesting depth,
// enforced before the parser runs — an oversized or deeply nested
// source is rejected with LimitError rather than exhausting memory or
// stack. The ceiling sits far above every legitimate input (the shared
// corpus maxes out around 3.5 KB and depth 10).
import { LimitError } from "./errors.js";

// 1 MiB of UTF-8 source.
export const MAX_INPUT_BYTES = 1_048_576;
// 1 MiB ceiling on any resolver HTTP response body (and the cache
// entries written from one) — the same ceiling as the parser input.
export const MAX_RESPONSE_BYTES = 1_048_576;
// Resolver HTTP redirect hops (HTTPS only).
export const MAX_REDIRECTS = 3;
// Nested `(` / `[` / `{` levels outside quoted text and backtick math.
// 32 is ~3x the corpus maximum (10) and below every runtime's recursion
// ceiling (Python ~52, Ruby ~64; Rust parses deeper than its inline
// depth on the deep-stack worker).
export const MAX_NESTING_DEPTH = 32;

const QUOTES = new Set(['"', "`"]);
const OPENERS = new Set(["(", "[", "{"]);
const CLOSERS = new Set([")", "]", "}"]);

/** The deepest bracket nesting in `text` (quoted text and backtick math
 * are skipped — their contents are not chemistry structure). */
export function nestingDepth(text: string): number {
  let depth = 0;
  let deepest = 0;
  let quote: string | null = null;
  for (const char of text) {
    if (quote !== null) {
      if (char === quote) quote = null;
    } else if (QUOTES.has(char)) {
      quote = char;
    } else if (OPENERS.has(char)) {
      depth += 1;
      if (depth > deepest) deepest = depth;
    } else if (CLOSERS.has(char) && depth > 0) {
      depth -= 1;
    }
  }
  return deepest;
}

/** Validate `text` against the limits; throws LimitError. Returns the
 * source so callers can chain. */
export function checkLimits(text: string, options: { nesting?: boolean } = {}): string {
  const source = String(text);
  const size = new TextEncoder().encode(source).length;
  if (size > MAX_INPUT_BYTES) {
    throw new LimitError(
      `input limit exceeded: ${size} bytes exceeds the ${MAX_INPUT_BYTES}-byte limit`,
    );
  }
  if (options.nesting !== false) {
    const depth = nestingDepth(source);
    if (depth > MAX_NESTING_DEPTH) {
      throw new LimitError(
        `input limit exceeded: nesting depth ${depth} exceeds the ${MAX_NESTING_DEPTH} limit`,
      );
    }
  }
  return source;
}
