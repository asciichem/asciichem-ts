// CIF (IUCr Crystallographic Information File) ingestion and emission
// for the crystal model (asciichem-ruby#346): the TypeScript mirror of
// AsciiChem::Cif.
//
//   parseCif(source)   // Formula with one Crystal per data_ block
//   writeCif(node)     // minimal deterministic CIF for a Crystal/Formula
import { ParseError } from "./errors.js";
import { Atom, Crystal, Formula, type Node } from "./model.js";

interface Token {
  readonly value: string;
  readonly line: number;
}

interface Block {
  readonly name: string;
  readonly line: number;
  readonly tags: Map<string, Token>;
  readonly loops: LoopInfo[];
}

interface LoopInfo {
  readonly tags: string[];
  readonly rows: Map<string, Token>[];
  readonly line: number;
}

const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

const CELL_TAGS: readonly (readonly [string, string])[] = [
  ["a", "_cell_length_a"],
  ["b", "_cell_length_b"],
  ["c", "_cell_length_c"],
  ["alpha", "_cell_angle_alpha"],
  ["beta", "_cell_angle_beta"],
  ["gamma", "_cell_angle_gamma"],
];

const SPACE_GROUP_TAGS = [
  "_symmetry_space_group_name_h-m",
  "_space_group_name_h-m_alt",
  "_space_group_it_number",
  "_symmetry_int_tables_number",
];

function formatNumber(value: number): string {
  return String(value);
}

function stripUncertainty(raw: string): string {
  return raw.trim().replace(/\(\d+\)$/, "");
}

function isWhitespace(char: string | undefined): boolean {
  return char === " " || char === "\t" || char === "\r" || char === "\n" || char === undefined;
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const lines = source.split("\n");

  const readQuoted = (line: string, start: number, lineNumber: number): [string, number] => {
    const quote = line[start];
    let position = start + 1;
    while (position < line.length) {
      if (line[position] === quote && isWhitespace(line[position + 1])) {
        return [line.slice(start + 1, position), position + 1];
      }
      position += 1;
    }
    throw new ParseError(`CIF unterminated quoted value at line ${lineNumber}`);
  };

  const scanLine = (line: string, lineNumber: number): void => {
    let position = 0;
    while (position < line.length) {
      const char = line[position];
      if (isWhitespace(char)) {
        position += 1;
      } else if (char === "#") {
        break;
      } else if (char === "'" || char === '"') {
        const [value, nextPosition] = readQuoted(line, position, lineNumber);
        tokens.push({ value, line: lineNumber });
        position = nextPosition;
      } else {
        const start = position;
        position += 1;
        while (position < line.length && !isWhitespace(line[position])) position += 1;
        tokens.push({ value: line.slice(start, position), line: lineNumber });
      }
    }
  };

  const readTextField = (start: number): [string, number] => {
    const startLine = start + 1;
    let index = start + 1;
    const body: string[] = [];
    while (index < lines.length && !lines[index].startsWith(";")) {
      const text = lines[index];
      body.push(text.endsWith("\r") ? text.slice(0, -1) : text);
      index += 1;
    }
    if (index >= lines.length) {
      throw new ParseError(`CIF unterminated text field starting at line ${startLine}`);
    }
    return [body.join("\n"), index + 1];
  };

  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    const lineNumber = index + 1;
    if (line.startsWith(";")) {
      const [text, nextIndex] = readTextField(index);
      tokens.push({ value: text, line: lineNumber });
      index = nextIndex;
      continue;
    }
    scanLine(line, lineNumber);
    index += 1;
  }
  return tokens;
}

function dataBlock(value: string): boolean {
  return value.startsWith("data_");
}

function reserved(value: string): boolean {
  return (
    value.startsWith("_") ||
    value.startsWith("data_") ||
    value.startsWith("save_") ||
    value === "loop_" ||
    value === "stop_" ||
    value === "global_"
  );
}

class Parser {
  private readonly tokens: Token[];
  private index = 0;

  constructor(source: string) {
    this.tokens = tokenize(source);
  }

  parse(): Formula {
    const blocks: Block[] = [];
    let current: Block | undefined;
    for (let token = this.take(); token !== undefined; token = this.take()) {
      const value = token.value;
      if (dataBlock(value)) {
        if (current !== undefined) blocks.push(current);
        current = { name: value.slice(5), line: token.line, tags: new Map(), loops: [] };
      } else if (value === "loop_") {
        this.requireBlock(current, token);
        this.parseLoop(current as Block, token);
      } else if (value.startsWith("_")) {
        this.requireBlock(current, token);
        this.storeTag(current as Block, token);
      } else if (value === "stop_") {
        continue;
      } else if (value.startsWith("save_") || value === "global_") {
        throw new ParseError(`unsupported CIF construct ${JSON.stringify(value)} (line ${token.line})`);
      } else {
        throw new ParseError(`unexpected CIF token ${JSON.stringify(value)} (line ${token.line})`);
      }
    }
    if (current !== undefined) blocks.push(current);
    if (blocks.length === 0) throw new ParseError("CIF has no data_ block");
    return new Formula(blocks.map((block) => this.buildCrystal(block)));
  }

  private take(): Token | undefined {
    const token = this.tokens[this.index];
    if (token !== undefined) this.index += 1;
    return token;
  }

  private peek(): Token | undefined {
    return this.tokens[this.index];
  }

  private requireBlock(block: Block | undefined, token: Token): void {
    if (block !== undefined) return;
    throw new ParseError(
      `CIF ${token.value === "loop_" ? "loop_" : "tag"} outside a data_ block (line ${token.line})`,
    );
  }

  private storeTag(block: Block, token: Token): void {
    const valueToken = this.take();
    if (valueToken === undefined || reserved(valueToken.value)) {
      throw new ParseError(`CIF tag ${token.value} has no value (line ${token.line})`);
    }
    block.tags.set(token.value.toLowerCase(), valueToken);
  }

  private parseLoop(block: Block, loopToken: Token): void {
    const columns: Token[] = [];
    while (this.peek() !== undefined && (this.peek() as Token).value.startsWith("_")) {
      columns.push(this.take() as Token);
    }
    if (columns.length === 0) {
      throw new ParseError(`CIF loop_ has no columns (line ${loopToken.line})`);
    }
    const values: Token[] = [];
    while (this.peek() !== undefined && !reserved((this.peek() as Token).value)) {
      values.push(this.take() as Token);
    }
    if (values.length % columns.length !== 0) {
      throw new ParseError(
        `CIF loop columns (${columns.length}) do not divide ${values.length} values (line ${loopToken.line})`,
      );
    }
    const rows: Map<string, Token>[] = [];
    for (let start = 0; start < values.length; start += columns.length) {
      const row = new Map<string, Token>();
      columns.forEach((column, columnIndex) => {
        row.set(column.value.toLowerCase(), values[start + columnIndex]);
      });
      rows.push(row);
    }
    block.loops.push({
      tags: columns.map((column) => column.value.toLowerCase()),
      rows,
      line: loopToken.line,
    });
  }

  private buildCrystal(block: Block): Crystal {
    const cell: Record<string, string | undefined> = {};
    for (const [attribute, tag] of CELL_TAGS) {
      const token = block.tags.get(tag);
      if (token !== undefined) cell[attribute] = this.numberString(token, attribute);
    }
    const spacegroup = this.spacegroupValue(block.tags);
    const atoms: Atom[] = [];
    for (const information of block.loops) {
      if (!information.tags.some((tag) => tag.startsWith("_atom_site_"))) continue;
      atoms.push(...this.parseAtomLoop(information));
    }
    const hasCell = Object.values(cell).some((value) => value !== undefined);
    if (!hasCell && spacegroup === undefined && atoms.length === 0) {
      throw new ParseError(
        `CIF data block ${JSON.stringify(block.name)} has no cell parameters or atom sites (line ${block.line})`,
      );
    }
    return new Crystal(
      block.name === "" ? undefined : block.name,
      cell.a,
      cell.b,
      cell.c,
      cell.alpha,
      cell.beta,
      cell.gamma,
      spacegroup,
      atoms,
    );
  }

  private spacegroupValue(tags: Map<string, Token>): string | undefined {
    for (const tag of SPACE_GROUP_TAGS) {
      const token = tags.get(tag);
      if (token !== undefined) {
        const text = token.value.trim();
        return text === "" ? undefined : text;
      }
    }
    return undefined;
  }

  private parseAtomLoop(information: LoopInfo): Atom[] {
    const tags = information.tags;
    const required = ["_atom_site_fract_x", "_atom_site_fract_y", "_atom_site_fract_z"];
    const missing = required.filter((tag) => !tags.includes(tag));
    if (missing.length > 0) {
      throw new ParseError(
        `CIF atom_site loop needs ${missing.join(", ")} (line ${information.line})`,
      );
    }
    const cartesian = ["_atom_site_cartn_x", "_atom_site_cartn_y", "_atom_site_cartn_z"];
    if (tags.some((tag) => cartesian.includes(tag))) {
      throw new ParseError(
        "CIF atom_site loop: Cartesian coordinates are unsupported; provide _atom_site_fract_x/_y/_z",
      );
    }
    return information.rows.map((row) => {
      const element = this.atomElement(row);
      const occupancy = row.get("_atom_site_occupancy");
      if (occupancy !== undefined) this.numeric(occupancy, "_atom_site_occupancy");
      const label = row.get("_atom_site_label")?.value;
      return new Atom(
        element,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        label,
        this.numeric(row.get("_atom_site_fract_x") as Token, "_atom_site_fract_x"),
        this.numeric(row.get("_atom_site_fract_y") as Token, "_atom_site_fract_y"),
        this.numeric(row.get("_atom_site_fract_z") as Token, "_atom_site_fract_z"),
      );
    });
  }

  private atomElement(row: Map<string, Token>): string {
    const symbol = row.get("_atom_site_type_symbol");
    const label = row.get("_atom_site_label");
    const source = symbol ?? label;
    if (source === undefined) {
      throw new ParseError(
        "CIF atom_site loop has neither _atom_site_type_symbol nor _atom_site_label",
      );
    }
    const raw = source.value.trim();
    let element: string | undefined;
    if (symbol !== undefined) {
      const letters = /^[A-Za-z]+/.exec(raw)?.[0];
      if (letters !== undefined && letters.length >= 1 && letters.length <= 2) {
        element = letters[0].toUpperCase() + letters.slice(1).toLowerCase();
      }
    } else {
      element = /^[A-Z][a-z]?/.exec(raw)?.[0];
    }
    if (element !== undefined && /^[A-Z][a-z]?$/.test(element)) return element;
    throw new ParseError(
      `CIF cannot derive an element symbol from ${JSON.stringify(raw)} (line ${source.line})`,
    );
  }

  private numeric(token: Token, what: string): number {
    const raw = token.value.trim();
    const cleaned = stripUncertainty(raw);
    if (!NUMBER.test(cleaned)) {
      throw new ParseError(`CIF ${what}: invalid number ${JSON.stringify(raw)} (line ${token.line})`);
    }
    return Number(cleaned);
  }

  private numberString(token: Token, what: string): string {
    return formatNumber(this.numeric(token, what));
  }
}

const SIMPLE_VALUE = /^[A-Za-z0-9][A-Za-z0-9_.+()/-]*$/;

class Writer {
  constructor(private readonly crystal: Crystal) {}

  write(): string {
    const lines = [`data_${this.blockName()}`];
    const cell: readonly (readonly [keyof Crystal, string])[] = [
      ["a", "_cell_length_a"],
      ["b", "_cell_length_b"],
      ["c", "_cell_length_c"],
      ["alpha", "_cell_angle_alpha"],
      ["beta", "_cell_angle_beta"],
      ["gamma", "_cell_angle_gamma"],
    ];
    for (const [attribute, tag] of cell) {
      const value = this.crystal[attribute] as string | undefined;
      if (value !== undefined) lines.push(`${tag} ${cellNumber(value)}`);
    }
    if (this.crystal.spacegroup !== undefined) {
      lines.push(`_symmetry_space_group_name_H-M ${quote(this.crystal.spacegroup)}`);
    }
    if (this.crystal.atoms.length > 0) this.writeAtoms(lines);
    return `${lines.join("\n")}\n`;
  }

  private blockName(): string {
    const name = (this.crystal.name ?? "").trim();
    return name === "" ? "crystal" : name.replace(/\s+/g, "_");
  }

  private writeAtoms(lines: string[]): void {
    lines.push("loop_");
    lines.push(
      "_atom_site_label",
      "_atom_site_type_symbol",
      "_atom_site_fract_x",
      "_atom_site_fract_y",
      "_atom_site_fract_z",
    );
    this.crystal.atoms.forEach((atom, index) => {
      const label = atom.atomTitle === undefined || atom.atomTitle === "" ? `${atom.element}${index + 1}` : atom.atomTitle;
      lines.push(
        [
          quote(label),
          quote(atom.element),
          fraction(atom.xFract, atom),
          fraction(atom.yFract, atom),
          fraction(atom.zFract, atom),
        ].join(" "),
      );
    });
  }
}

function cellNumber(value: string): string {
  const numeric = Number(value);
  return Number.isNaN(numeric) ? value : formatNumber(numeric);
}

function fraction(value: number | undefined, atom: Atom): string {
  if (value === undefined) {
    throw new ParseError(`CIF output needs fractional coordinates on atom ${atom.element}`);
  }
  return formatNumber(value);
}

function quote(value: string): string {
  const text = String(value);
  if (!text.startsWith("_") && SIMPLE_VALUE.test(text)) return text;
  if (!text.includes("'")) return `'${text}'`;
  if (!text.includes('"')) return `"${text}"`;
  throw new ParseError(`CIF cannot quote value ${JSON.stringify(text)}`);
}

export function parseCif(source: string): Formula {
  return new Parser(source).parse();
}

export function writeCif(node: Node): string {
  let crystals: Crystal[];
  if (node instanceof Crystal) {
    crystals = [node];
  } else if (node instanceof Formula) {
    crystals = node.nodes.filter((child): child is Crystal => child instanceof Crystal);
  } else {
    crystals = [];
  }
  if (crystals.length === 0) throw new ParseError("CIF output needs a crystal");
  return crystals.map((crystal) => new Writer(crystal).write()).join("\n");
}
