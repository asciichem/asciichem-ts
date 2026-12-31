// Error taxonomy, mirroring AsciiChem::ParseError. Engine syntax
// errors are wrapped so callers only ever see AsciiChem errors from
// parse().
export class AsciiChemError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export interface SourceLocation {
  readonly line: number;
  readonly column: number;
  readonly offset: number;
}

export class ParseError extends AsciiChemError {
  readonly location?: SourceLocation;

  constructor(message: string, location?: SourceLocation) {
    super(message);
    this.location = location;
  }
}

/** The input exceeded a resource limit (size or nesting depth) before
 * parsing (asciichem-rs#144). A ParseError subclass so every parse-error
 * path reports it as usual, while callers that care can catch
 * LimitError specifically. */
export class LimitError extends ParseError {}

/** A model construct the requested output format cannot render (for
 * example OMML output for a non-math node, or an unknown formatter).
 * The CLI maps it to exit 2 with the `Format error: ` prefix. */
export class FormatError extends AsciiChemError {}
