// Multi-record SDF (Structure-Data File): `$$$$`-delimited V2000
// molfile records (#348). Each record parses through the molfile
// reader into its own Formula; the writer appends each record's
// V2000 molblock and the `$$$$` delimiter.
import { Formula, Molecule, Node } from "./model.js";
import { ParseError } from "./errors.js";
import { checkLimits } from "./limits.js";
import { parseMolfile, writeMolfile } from "./molfile.js";

const DELIMITER = "$$$$";

// Parses an SDF source into an array of Formula — one per
// `$$$$`-delimited record, each holding the record's Molecule.
// Records that are blank are skipped; a final record without a
// trailing delimiter is still parsed.
export function parseSdf(source: string): Formula[] {
  checkLimits(source, { nesting: false });
  return sdfRecords(source).map((record) => new Formula([parseMolfile(record)]));
}

// Emits SDF records for a Molecule, a Formula of molecules, or an
// array of either. Each record is the molblock followed by the
// `$$$$` delimiter line.
export function writeSdf(input: Node | readonly Node[]): string {
  const entries: readonly Node[] = Array.isArray(input) ? input : [input];
  if (entries.length === 0) throw new ParseError("SDF needs at least one structure");
  return entries.map((entry) => sdfRecord(entry)).join("");
}

function sdfRecords(source: string): string[] {
  const current: string[] = [];
  const out: string[] = [];
  for (const line of source.replace(/\r\n/g, "\n").split("\n")) {
    if (line.trim() === DELIMITER) {
      flushSdfRecord(current, out);
      current.length = 0;
    } else {
      current.push(line);
    }
  }
  flushSdfRecord(current, out);
  return out;
}

function flushSdfRecord(lines: string[], out: string[]): void {
  if (lines.every((line) => line.trim() === "")) return;
  out.push(`${lines.join("\n")}\n`);
}

function sdfRecord(entry: Node): string {
  let structure: Molecule | Formula;
  if (entry instanceof Formula) {
    if (!entry.nodes.every((node): node is Molecule => node instanceof Molecule)) {
      throw new ParseError("SDF record must contain molecules only");
    }
    structure = entry;
  } else if (entry instanceof Molecule) {
    structure = entry;
  } else {
    throw new ParseError(
      `${entry.constructor.name} has no SDF form (molecules and formulas of molecules only)`,
    );
  }
  const block = writeMolfile(structure);
  return block.endsWith("\n")
    ? `${block}${DELIMITER}\n`
    : `${block}\n${DELIMITER}\n`;
}
