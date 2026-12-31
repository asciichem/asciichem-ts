// mhchem (LaTeX \ce{...} / \pu{...}) import into the semantic model
// (asciichem-ruby#345): the TypeScript mirror of AsciiChem::Mhchem.
// The importer translates the supported mhchem subset into canonical
// AsciiChem text and parses that with the one parser.
import { ParseError } from "./errors.js";
import { Formula } from "./model.js";
import { parseText } from "./parser.js";

const ARROWS: Record<string, string> = {
  "<=>>": "<=>",
  "<<=>": "<=>",
  "<=>": "<=>",
  "<->": "<->",
  "->": "->",
  "<-": "<-",
};

const ARROW_KEYS = Object.keys(ARROWS);

const BONDS: Record<string, string> = {
  "~>": "~>",
  ">-": ">-",
  "-<": "-<",
  "~~": "~~",
  "-": "-",
  "=": "=",
  "#": "#",
};

const BOND_KEYS = Object.keys(BONDS);

const BOND_COMMANDS: Record<string, string> = {
  "-": "-",
  "=": "=",
  "#": "#",
  "->": "~>",
  ">": ">-",
  "<": "-<",
  "~": "~~",
  "~~": "~~",
};

const STATE_MARKERS: readonly (readonly [string, string])[] = [
  ["\\text{(aq)}", "(aq)"],
  ["\\text{(s)}", "(s)"],
  ["\\text{(l)}", "(l)"],
  ["\\text{(g)}", "(g)"],
  ["(aq)", "(aq)"],
  ["(s)", "(s)"],
  ["(l)", "(l)"],
  ["(g)", "(g)"],
];

const CHARGE = /^(?:\d*[+-]|[+-]\d*)$/;

function isWhitespace(char: string | undefined): boolean {
  return char === " " || char === "\t" || char === "\n" || char === "\r";
}

class Translator {
  private position = 0;

  constructor(private readonly source: string) {}

  translate(): string {
    const chunks: string[] = [];
    for (;;) {
      this.skipWhitespace();
      if (this.eof()) break;
      chunks.push(this.readMacro());
    }
    if (chunks.length === 0) this.fail(0, "input is empty");
    return chunks.join(" ");
  }

  private readMacro(): string {
    if (this.startsWith("\\ce{")) {
      const start = this.position;
      this.position += 4;
      return new CeReader(this.readBraceContent(start), start + 4).translate();
    }
    if (this.startsWith("\\pu{")) {
      const start = this.position;
      this.position += 4;
      const content = this.readBraceContent(start).trim();
      if (content === "") this.fail(start, "empty \\pu{}");
      if (content.includes("`")) this.fail(start, "backtick in \\pu{} is unsupported");
      return `\`${content}\``;
    }
    this.fail(this.position, "expected \\ce{...} or \\pu{...}");
  }

  private eof(): boolean {
    return this.position >= this.source.length;
  }

  private startsWith(text: string): boolean {
    return this.source.startsWith(text, this.position);
  }

  private skipWhitespace(): void {
    while (!this.eof() && isWhitespace(this.source[this.position])) this.position += 1;
  }

  private readBraceContent(start: number): string {
    let depth = 1;
    let index = this.position;
    const contentStart = index;
    while (index < this.source.length) {
      const char = this.source[index];
      if (char === "\\") {
        index += 2;
        continue;
      } else if (char === "{") {
        depth += 1;
      } else if (char === "}") {
        depth -= 1;
        if (depth === 0) {
          this.position = index + 1;
          return this.source.slice(contentStart, index);
        }
      }
      index += 1;
    }
    throw new ParseError(`mhchem: unterminated macro group at character ${start + 1}`);
  }

  private fail(index: number, message: string): never {
    throw new ParseError(`mhchem: ${message} at character ${index + 1}`);
  }
}

class Scanner {
  protected position = 0;

  constructor(
    protected readonly content: string,
    protected readonly base: number,
  ) {}

  protected eof(): boolean {
    return this.position >= this.content.length;
  }

  protected current(): string | undefined {
    return this.content[this.position];
  }

  protected peek(offset = 1): string | undefined {
    return this.content[this.position + offset];
  }

  protected startsWith(text: string): boolean {
    return this.content.startsWith(text, this.position);
  }

  protected skipWhitespace(): void {
    while (!this.eof() && isWhitespace(this.current())) this.position += 1;
  }

  protected fail(index: number, message: string): never {
    throw new ParseError(`mhchem: ${message} at character ${this.base + index + 1}`);
  }

  protected readDigits(): string | undefined {
    const start = this.position;
    while (!this.eof() && /[0-9]/.test(this.current() as string)) this.position += 1;
    if (this.position === start) return undefined;
    return this.content.slice(start, this.position);
  }

  protected stateAt(): readonly [string, string] | undefined {
    for (const marker of STATE_MARKERS) {
      if (this.startsWith(marker[0])) return marker;
    }
    return undefined;
  }

  protected parseState(): string | undefined {
    const save = this.position;
    this.skipWhitespace();
    const marker = this.stateAt();
    if (marker === undefined) {
      this.position = save;
      return undefined;
    }
    this.position += marker[0].length;
    this.afterStateBoundary();
    return marker[1];
  }

  private afterStateBoundary(): void {
    const current = this.current();
    if (this.eof() || isWhitespace(current)) return;
    if (current === "+" || current === "." || current === "·") return;
    if (this.startsWith("\\cdot") || this.arrowAt() !== undefined) return;
    this.fail(this.position, `unexpected ${JSON.stringify(current)} after state marker`);
  }

  protected arrowAt(): string | undefined {
    return ARROW_KEYS.find((arrow) => this.startsWith(arrow));
  }
}

class CeReader extends Scanner {
  translate(): string {
    const text = this.parseChain();
    this.skipWhitespace();
    if (!this.eof()) this.fail(this.position, `unexpected ${JSON.stringify(this.current())}`);
    return text;
  }

  private parseChain(): string {
    let text = this.parseSide();
    for (;;) {
      this.skipWhitespace();
      if (this.eof()) break;
      const arrow = this.arrowAt();
      if (arrow === undefined) this.fail(this.position, `unexpected ${JSON.stringify(this.current())}`);
      this.position += (arrow as string).length;
      const conditions = this.parseConditions();
      text += ` ${ARROWS[arrow as string]}${conditions}`;
      this.skipWhitespace();
      if (this.eof()) this.fail(this.position, "missing product after arrow");
      text += ` ${this.parseSide()}`;
    }
    return text;
  }

  private parseSide(): string {
    const terms: string[] = [];
    this.skipWhitespace();
    terms.push(this.parseTerm());
    for (;;) {
      this.skipWhitespace();
      if (this.eof() || this.arrowAt() !== undefined) break;
      if (this.current() !== "+") this.fail(this.position, `unexpected ${JSON.stringify(this.current())}`);
      this.position += 1;
      this.skipWhitespace();
      if (this.eof() || this.arrowAt() !== undefined) this.fail(this.position, "missing term after '+'");
      terms.push(this.parseTerm());
    }
    return terms.join(" + ");
  }

  private parseConditions(): string {
    if (this.current() !== "[") return "";
    let above = this.readBracket();
    let below: string | undefined;
    if (this.current() === "[") below = this.readBracket();
    above = above.trim();
    const trimmedBelow = below?.trim();
    if (above !== "" && trimmedBelow !== undefined && trimmedBelow !== "") {
      return `[${above}][${trimmedBelow}]`;
    }
    if (above !== "") return `[${above}]`;
    if (trimmedBelow !== undefined && trimmedBelow !== "") return `[][${trimmedBelow}]`;
    return "";
  }

  private readBracket(): string {
    const start = this.position;
    this.position += 1;
    const contentStart = this.position;
    while (!this.eof() && this.current() !== "]") {
      if (this.current() === "[") this.fail(this.position, "nested bracket in arrow conditions");
      if (this.current() === "\\") this.fail(this.position, "command in arrow conditions is unsupported");
      this.position += 1;
    }
    if (this.eof()) this.fail(start, "unterminated arrow conditions");
    const content = this.content.slice(contentStart, this.position);
    this.position += 1;
    return content;
  }

  private parseTerm(): string {
    if (this.current() === "$") return this.parseMathTerm();
    const components = [this.parseComponent()];
    for (;;) {
      const save = this.position;
      this.skipWhitespace();
      if (this.adductSeparatorAt()) {
        this.consumeAdductSeparator();
        this.skipWhitespace();
        components.push(this.parseComponent());
      } else {
        this.position = save;
        break;
      }
    }
    return components.join(" . ");
  }

  private parseMathTerm(): string {
    const start = this.position;
    this.position += 1;
    const contentStart = this.position;
    while (!this.eof() && this.current() !== "$") this.position += 1;
    if (this.eof()) this.fail(start, "unterminated $...$ math");
    const content = this.content.slice(contentStart, this.position);
    this.position += 1;
    if (content.trim() === "") this.fail(start, "empty $...$ math");
    if (content.includes("`")) this.fail(start, "backtick in $...$ math is unsupported");
    return `\`${content.trim()}\``;
  }

  private adductSeparatorAt(): boolean {
    return this.current() === "." || this.current() === "·" || this.startsWith("\\cdot");
  }

  private consumeAdductSeparator(): void {
    if (this.startsWith("\\cdot")) {
      this.position += 5;
      if (this.current() === "{" && this.peek() === "}") this.position += 2;
    } else {
      this.position += 1;
    }
  }

  private parseComponent(): string {
    const coefficient = this.readDigits();
    if (coefficient !== undefined) {
      this.skipWhitespace();
      if (this.eof() || this.adductSeparatorAt() || this.current() === "+" || this.arrowAt() !== undefined) {
        this.fail(this.position, "coefficient without a formula");
      }
    }
    const [body, state, nextPosition] = new FormulaReader(this.content, this.base).read(this.position);
    this.position = nextPosition;
    if (body === "") this.fail(this.position, "expected a chemical formula");
    const normalized = coefficient === undefined ? "" : coefficient.replace(/^0+/, "") || "0";
    return `${normalized}${body}${state ?? ""}`;
  }

}

class FormulaReader extends Scanner {
  read(position: number): [string, string | undefined, number] {
    this.position = position;
    const [text, state] = this.parseFormula();
    return [text, state, this.position];
  }

  private parseFormula(terminator?: string, topLevel = true): [string, string | undefined] {
    let text = "";
    let lastKind: "atom" | "group" | "bond" | undefined;
    for (;;) {
      if (this.eof()) break;
      if (terminator !== undefined && this.current() === terminator) break;
      if (topLevel && this.topDelimiterAt()) break;
      if (isWhitespace(this.current())) break;

      if (this.current() === "(" || this.current() === "[") {
        text += this.parseGroup();
        lastKind = "group";
      } else if (this.current() === "^") {
        const [fragment, kind] = this.parseCaret(lastKind);
        text += fragment;
        lastKind = kind;
      } else if (this.current() === "_") {
        text += this.parseExplicitSubscript();
      } else if (this.startsWith("\\equiv") && !/[A-Za-z]/.test(this.peek(6) ?? "")) {
        text += this.parseEquiv();
        lastKind = "bond";
      } else if (this.startsWith("\\bond")) {
        text += this.parseBondCommand(this.position);
        lastKind = "bond";
      } else if (this.current() === "\\") {
        this.parseCommand();
      } else if (this.bondAt() !== undefined) {
        const bond = this.bondAt() as string;
        this.position += bond.length;
        text += BONDS[bond];
        lastKind = "bond";
      } else if (this.current() !== undefined && /[A-Z]/.test(this.current() as string)) {
        text += this.parseElement();
        lastKind = "atom";
      } else {
        this.fail(this.position, `unsupported construct ${JSON.stringify(this.current())}`);
      }
    }
    const state = topLevel ? this.parseState() : undefined;
    return [text, state];
  }

  private topDelimiterAt(): boolean {
    if (this.current() === "+" && !this.chargeSign()) return true;
    return (
      this.current() === "." ||
      this.current() === "·" ||
      this.startsWith("\\cdot") ||
      this.arrowAt() !== undefined ||
      this.stateAt() !== undefined
    );
  }

  private parseElement(): string {
    const match = /^[A-Z][a-z]?/.exec(this.content.slice(this.position)) as RegExpExecArray;
    const symbol = match[0];
    this.position += symbol.length;
    return symbol + this.parseSuffix("atom");
  }

  private parseGroup(): string {
    const open = this.current() as string;
    const close = open === "(" ? ")" : "]";
    const start = this.position;
    this.position += 1;
    const [inner] = this.parseFormula(close, false);
    if (inner === "") this.fail(start, "empty group");
    if (this.eof()) this.fail(start, "unterminated group");
    this.position += 1;
    return `${open}${inner}${close}${this.parseSuffix("group")}`;
  }

  private parseSuffix(kind: "atom" | "group"): string {
    const digits = this.readDigits();
    if (digits !== undefined) {
      if (this.chargeSign()) {
        if (kind === "group") this.fail(this.position, "charge on a group is unsupported");
        const sign = this.current() as string;
        this.position += 1;
        return `^${digits}${sign}`;
      }
      return `_${digits}`;
    }
    if (!this.chargeSign()) return "";
    if (kind === "group") this.fail(this.position, "charge on a group is unsupported");
    const sign = this.current() as string;
    this.position += 1;
    return `^${sign}`;
  }

  private chargeSign(): boolean {
    const current = this.current();
    if (current !== "+" && current !== "-") return false;
    const after = this.peek();
    return after === undefined || isWhitespace(after) || ["(", ".", "·"].includes(after);
  }

  private parseCaret(lastKind: "atom" | "group" | "bond" | undefined): [string, "atom" | "group" | "bond" | undefined] {
    const start = this.position;
    const raw = this.readScriptArgument();
    if (lastKind === undefined || lastKind === "bond") {
      if (!/^\d+$/.test(raw)) {
        this.fail(start, `unsupported superscript ${JSON.stringify(raw)} before an element`);
      }
      const following = this.content.slice(this.position);
      if (!/^(?:[A-Z][a-z]?|\^|_)/.test(following)) {
        this.fail(start, "isotope prefix without a following element");
      }
      return [`^${raw}`, lastKind];
    }
    if (lastKind === "group") this.fail(start, "charge on a group is unsupported");
    if (!CHARGE.test(raw)) this.fail(start, `unsupported superscript ${JSON.stringify(raw)}`);
    return [`^${raw}`, "atom"];
  }

  private parseExplicitSubscript(): string {
    const start = this.position;
    const raw = this.readScriptArgument();
    if (!/^\d+$/.test(raw)) this.fail(start, `unsupported subscript ${JSON.stringify(raw)}`);
    return `_${raw}`;
  }

  private readScriptArgument(): string {
    this.position += 1;
    if (this.current() === "{") {
      this.position += 1;
      const start = this.position;
      while (!this.eof() && this.current() !== "}") this.position += 1;
      if (this.eof()) this.fail(start - 2, "unterminated script group");
      const raw = this.content.slice(start, this.position);
      this.position += 1;
      return raw;
    }
    const start = this.position;
    while (!this.eof() && /[0-9+-]/.test(this.current() as string)) this.position += 1;
    return this.content.slice(start, this.position);
  }

  private parseEquiv(): string {
    this.position += 6;
    if (this.current() === "{" && this.peek() === "}") this.position += 2;
    return "#";
  }

  private bondAt(): string | undefined {
    return BOND_KEYS.find((bond) => this.startsWith(bond));
  }

  private parseCommand(): never {
    const start = this.position;
    const match = /^\\([A-Za-z]+)/.exec(this.content.slice(this.position));
    if (match === null) this.fail(start, "stray backslash");
    const name = (match as RegExpExecArray)[1];
    this.fail(start, `unsupported command \\${name}`);
  }

  private parseBondCommand(start: number): string {
    this.position += 5;
    if (this.current() !== "{") this.fail(start, "\\bond needs an argument");
    this.position += 1;
    const open = this.position;
    while (!this.eof() && this.current() !== "}") this.position += 1;
    if (this.eof()) this.fail(start, "unterminated \\bond{...}");
    const argument = this.content.slice(open, this.position);
    this.position += 1;
    const mapped = BOND_COMMANDS[argument.trim()];
    if (mapped === undefined) this.fail(start, `unsupported \\bond{${argument}}`);
    return mapped;
  }
}

export function translateMhchem(source: string): string {
  return new Translator(source).translate();
}

export function parseMhchem(source: string): Formula {
  return parseText(translateMhchem(source));
}
