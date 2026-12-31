// XYZ coordinate files (#348): a record is an atom-count line, a
// comment line, and one `Element x y z` line per atom. Multiple
// records concatenate. The reader carries the atoms (with x2/y2/z2
// coordinates, no bonds) into a Formula; the writer emits the
// model's coordinates, one record per molecule.
//
// The comment line is not part of the semantic model: the reader
// consumes it, and the writer emits the caller's `comment` (empty
// by default) so canonical output is deterministic.
import { Atom, Formula, Group, Molecule, Node } from "./model.js";
import { ParseError } from "./errors.js";
import { checkLimits } from "./limits.js";

// Parses one or more XYZ records into an array of Formula (one per
// record; each holds a Molecule whose atoms carry x2/y2/z2
// coordinates).
export function parseXyz(source: string): Formula[] {
  checkLimits(source, { nesting: false });
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  // Ruby's String#split drops trailing empty fields; without this an
  // input ending in a newline would read as having a comment line.
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const records: Formula[] = [];
  let index = 0;
  while (index < lines.length) {
    if (lines[index].trim() === "") {
      index += 1;
      continue;
    }
    index = parseXyzRecord(lines, index, records);
  }
  return records;
}

// Emits XYZ for a Molecule, a Formula holding one Molecule, or an
// array of either. Atoms without coordinates write the origin; each
// coordinate is written with six decimals.
export function writeXyz(input: Node | readonly Node[], comment?: string): string {
  const entries: readonly Node[] = Array.isArray(input) ? input : [input];
  if (entries.length === 0) throw new ParseError("XYZ needs at least one structure");
  return entries.map((entry) => xyzRecord(entry, comment)).join("");
}

function parseXyzRecord(lines: string[], start: number, records: Formula[]): number {
  const countLine = lines[start].trim();
  if (!/^\d+$/.test(countLine)) {
    throw new ParseError(
      `XYZ line ${start + 1}: atom count must be an integer, got ${JSON.stringify(lines[start])}`,
    );
  }
  const count = Number(countLine);
  const comment = lines[start + 1];
  if (comment === undefined) {
    throw new ParseError(`XYZ record at line ${start + 1} is missing its comment line`);
  }
  const atoms: Atom[] = [];
  for (let offset = 0; offset < count; offset += 1) {
    const line = lines[start + 2 + offset];
    if (line === undefined) {
      throw new ParseError(
        `XYZ record at line ${start + 1}: expected ${count} atom lines`,
      );
    }
    atoms.push(parseXyzAtom(line, start + 3 + offset));
  }
  records.push(new Formula([new Molecule(atoms)]));
  return start + 2 + count;
}

function parseXyzAtom(line: string, lineNumber: number): Atom {
  const trimmed = line.trim();
  const parts = trimmed === "" ? [] : trimmed.split(/\s+/);
  if (parts.length < 4) {
    throw new ParseError(
      `XYZ line ${lineNumber}: expected 'Element x y z', got ${JSON.stringify(line)}`,
    );
  }
  const element = parts[0];
  if (!/^[A-Z][a-z]?$/.test(element)) {
    throw new ParseError(
      `XYZ line ${lineNumber}: invalid element symbol ${JSON.stringify(element)}`,
    );
  }
  const [x, y, z] = [parts[1], parts[2], parts[3]].map((token) =>
    xyzCoordinate(token, lineNumber),
  );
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
    x,
    y,
    z,
  );
}

function xyzCoordinate(token: string, lineNumber: number): number {
  const value = Number(token);
  if (token === "" || !Number.isFinite(value)) {
    throw new ParseError(
      `XYZ line ${lineNumber}: ${JSON.stringify(token)} is not a number`,
    );
  }
  return value;
}

function xyzRecord(entry: Node, comment: string | undefined): string {
  let molecule: Molecule;
  if (entry instanceof Formula) {
    if (entry.nodes.length !== 1 || !(entry.nodes[0] instanceof Molecule)) {
      throw new ParseError("XYZ record must be a single molecule");
    }
    molecule = entry.nodes[0];
  } else if (entry instanceof Molecule) {
    molecule = entry;
  } else {
    throw new ParseError(
      `${entry.constructor.name} has no XYZ form (molecules and single-molecule formulas only)`,
    );
  }
  const atoms = collectXyzAtoms(molecule);
  if (atoms.length === 0) throw new ParseError("XYZ record has no atoms");
  const lines = [String(atoms.length), comment ?? ""];
  for (const atom of atoms) {
    lines.push(
      `${atom.element} ${xyzCoord(atom.x2).toFixed(6)} ${xyzCoord(atom.y2).toFixed(6)} ${xyzCoord(atom.z2).toFixed(6)}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

function collectXyzAtoms(node: Molecule | Group): Atom[] {
  const atoms: Atom[] = [];
  for (const child of node.nodes) {
    if (child instanceof Atom) atoms.push(child);
    else if (child instanceof Group || child instanceof Molecule) {
      atoms.push(...collectXyzAtoms(child));
    }
  }
  return atoms;
}

function xyzCoord(value: number | undefined): number {
  if (value === undefined || Number.isNaN(value)) return 0;
  return value === 0 ? 0 : value;
}
