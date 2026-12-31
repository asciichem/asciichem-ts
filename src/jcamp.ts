// JCAMP-DX (IUPAC spectral data exchange) ingestion into the spectrum
// model (asciichem-ruby#347): the TypeScript mirror of AsciiChem::Jcamp.
import { ParseError } from "./errors.js";
import { Formula, Spectrum, SpectrumPeak } from "./model.js";

const TYPE_MAP: Record<string, string> = {
  "INFRARED SPECTRUM": "ir",
  INFRARED: "ir",
  "IR SPECTRUM": "ir",
  "NMR SPECTRUM": "nmr",
  "MASS SPECTRUM": "ms",
  "MS SPECTRUM": "ms",
  "RAMAN SPECTRUM": "raman",
  "UV/VIS SPECTRUM": "uv-vis",
  "UV-VIS SPECTRUM": "uv-vis",
  "FLUORESCENCE SPECTRUM": "fluorescence",
};

const HANDLED_RECORDS = new Set([
  "TITLE",
  "JCAMP-DX",
  "XUNITS",
  "YUNITS",
  "FIRSTX",
  "LASTX",
  "NPOINTS",
  "XFACTOR",
  "YFACTOR",
  "FIRSTY",
  "DATA TYPE",
]);

const IGNORED_RECORDS = new Set([
  "DATA CLASS",
  "ORIGIN",
  "OWNER",
  "DATE",
  "TIME",
  "RESOLUTION",
  "MOLFORM",
  "TEMPERATURE",
  "PRESSURE",
  "CONCENTRATION",
  "SAMPLING PROCEDURE",
  "PATH LENGTH",
  "BLOCKS",
  "MAXY",
  "MINY",
  "DELTAX",
  "CAS REGISTRY NO",
]);

const DATA_RECORDS = new Set(["PEAK TABLE", "XYDATA", "XYPOINTS"]);

const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

interface RecordEntry {
  readonly value: string;
  readonly line: number;
}

interface DataRecord {
  readonly label: string;
  readonly form: "xy" | "xpp";
  readonly lines: [string, number][];
  readonly line: number;
}

function formatNumber(value: number): string {
  return String(value);
}

function stripComment(line: string): string {
  const cut = line.indexOf("$$");
  return cut >= 0 ? line.slice(0, cut).trimEnd() : line;
}

class Parser {
  private readonly lines: string[];
  private readonly records = new Map<string, RecordEntry>();
  private data: DataRecord | undefined;

  constructor(source: string) {
    this.lines = source.split("\n");
  }

  parse(): Formula {
    let index = 0;
    let sawEnd = false;
    while (index < this.lines.length) {
      const line = this.lines[index].replace(/\r/g, "");
      const lineNumber = index + 1;
      index += 1;
      if (line.trim() === "" || line.trim().startsWith("$$")) continue;
      if (!line.startsWith("##")) {
        throw new ParseError(`unexpected JCAMP-DX line ${JSON.stringify(line)} (line ${lineNumber})`);
      }
      const [label, value] = this.splitRecord(stripComment(line), lineNumber);
      const upper = label.toUpperCase();
      if (upper === "END") {
        sawEnd = true;
        break;
      }
      index = this.handleRecord(upper, label, value, lineNumber, index);
    }
    if (!sawEnd) throw new ParseError("JCAMP-DX missing ##END= record (truncated file)");
    return this.build();
  }

  private handleRecord(upper: string, label: string, value: string, lineNumber: number, index: number): number {
    if (upper.startsWith("$")) return index;
    if (DATA_RECORDS.has(upper)) {
      if (this.data !== undefined) {
        throw new ParseError(`duplicate JCAMP-DX data record ##${label} (line ${lineNumber})`);
      }
      const form = this.dataForm(value, upper, lineNumber);
      const [nextIndex, lines] = this.collectDataLines(index);
      this.data = { label: upper, form, lines, line: lineNumber };
      return nextIndex;
    }
    if (IGNORED_RECORDS.has(upper)) return index;
    if (!HANDLED_RECORDS.has(upper)) {
      throw new ParseError(`unsupported JCAMP-DX record ##${label} (line ${lineNumber})`);
    }
    this.records.set(upper, { value, line: lineNumber });
    return index;
  }

  private splitRecord(record: string, lineNumber: number): [string, string] {
    const body = record.slice(2);
    const equals = body.indexOf("=");
    if (equals < 0) throw new ParseError(`malformed JCAMP-DX record at line ${lineNumber}`);
    const label = body.slice(0, equals).trim();
    const value = body.slice(equals + 1).trim();
    if (label === "") throw new ParseError(`malformed JCAMP-DX record at line ${lineNumber}`);
    return [label, value];
  }

  private collectDataLines(index: number): [number, [string, number][]] {
    const lines: [string, number][] = [];
    let current = index;
    while (current < this.lines.length) {
      const raw = this.lines[current].replace(/\r/g, "");
      if (raw.startsWith("##")) break;
      const lineNumber = current + 1;
      current += 1;
      const text = stripComment(raw);
      if (text.trim() !== "") lines.push([text, lineNumber]);
    }
    return [current, lines];
  }

  private dataForm(value: string, label: string, lineNumber: number): "xy" | "xpp" {
    const text = value.trim();
    const match = /^\((.*)\)$/.exec(text);
    const inner = match !== null ? match[1] : text;
    const normalized = inner.toUpperCase().replace(/\s+/g, "");
    let form: "xy" | "xpp" | undefined;
    if (normalized === "XY..XY") form = "xy";
    else if (normalized === "X++(Y..Y)") form = "xpp";
    if (form === undefined) {
      throw new ParseError(`unsupported JCAMP-DX data form ${JSON.stringify(value)} (line ${lineNumber})`);
    }
    if (label !== "XYDATA" && form !== "xy") {
      throw new ParseError(
        `unsupported JCAMP-DX data form ${JSON.stringify(value)} for ##${label} (line ${lineNumber})`,
      );
    }
    return form;
  }

  private build(): Formula {
    const type = this.spectrumType();
    if (this.data === undefined) {
      throw new ParseError("JCAMP-DX has no data record (PEAK TABLE, XYDATA, or XYPOINTS)");
    }
    const params: Record<string, string> = {};
    for (const [record, key] of [
      ["TITLE", "title"],
      ["XUNITS", "xunits"],
      ["YUNITS", "yunits"],
    ] as const) {
      const text = (this.records.get(record)?.value ?? "").trim();
      if (text !== "") params[key] = text;
    }
    const peaks = new DataReader(this.records).read(this.data);
    return new Formula([new Spectrum(type, params, peaks)]);
  }

  private spectrumType(): string {
    const record = this.records.get("DATA TYPE");
    if (record === undefined) throw new ParseError("JCAMP-DX missing ##DATA TYPE=");
    const key = record.value.trim().toUpperCase().replace(/\s+/g, " ");
    const mapped = TYPE_MAP[key];
    if (mapped !== undefined) return mapped;
    throw new ParseError(
      `unsupported JCAMP-DX DATA TYPE ${JSON.stringify(record.value.trim())} (line ${record.line})`,
    );
  }
}

class DataReader {
  constructor(private readonly records: Map<string, RecordEntry>) {}

  read(data: DataRecord): SpectrumPeak[] {
    return data.form === "xpp" ? this.parseXpp(data) : this.parsePairs(data);
  }

  private parsePairs(data: DataRecord): SpectrumPeak[] {
    const xfactor = this.factor("XFACTOR");
    const yfactor = this.factor("YFACTOR");
    const tokens = this.pairTokens(data);
    if (tokens.length % 2 !== 0) {
      throw new ParseError(
        `JCAMP-DX pair data needs an even number of values (line ${tokens[tokens.length - 1][1]})`,
      );
    }
    const peaks: SpectrumPeak[] = [];
    for (let start = 0; start < tokens.length; start += 2) {
      const [xToken, yToken] = [tokens[start], tokens[start + 1]];
      const x = this.numeric(xToken[0], "X value", xToken[1]) * xfactor;
      const y = this.numeric(yToken[0], "Y value", yToken[1]) * yfactor;
      peaks.push(this.peak(x, y));
    }
    return peaks;
  }

  private pairTokens(data: DataRecord): [string, number][] {
    const tokens: [string, number][] = [];
    for (const [text, lineNumber] of data.lines) {
      for (const token of text.split(/[,\s]+/).filter((value) => value !== "")) {
        tokens.push([token, lineNumber]);
      }
    }
    if (tokens.length === 0) {
      throw new ParseError(`JCAMP-DX data record is empty (line ${data.line})`);
    }
    return tokens;
  }

  private parseXpp(data: DataRecord): SpectrumPeak[] {
    const npoints = this.pointCount();
    const delta = this.xStep(npoints);
    const context = {
      delta,
      xfactor: this.factor("XFACTOR"),
      yfactor: this.factor("YFACTOR"),
    };
    const peaks: SpectrumPeak[] = [];
    for (const [text, lineNumber] of data.lines) {
      peaks.push(...this.xppRow(text, lineNumber, context));
    }
    if (peaks.length !== npoints) {
      throw new ParseError(`JCAMP-DX ##NPOINTS=${npoints} but data holds ${peaks.length} points`);
    }
    return peaks;
  }

  private pointCount(): number {
    const record = this.records.get("NPOINTS");
    if (record === undefined) throw new ParseError("JCAMP-DX X++(Y..Y) data needs ##NPOINTS=");
    const value = this.numeric(record.value, "##NPOINTS", record.line);
    if (!Number.isInteger(value) || value <= 0) {
      throw new ParseError(
        `JCAMP-DX ##NPOINTS: invalid count ${JSON.stringify(record.value)} (line ${record.line})`,
      );
    }
    return value;
  }

  private xStep(npoints: number): number {
    const firstx = this.ldrNumber("FIRSTX");
    const lastx = this.ldrNumber("LASTX");
    if (npoints > 1 && (firstx === undefined || lastx === undefined)) {
      throw new ParseError("JCAMP-DX X++(Y..Y) data needs ##FIRSTX= and ##LASTX=");
    }
    return npoints > 1 ? ((lastx as number) - (firstx as number)) / (npoints - 1) : 0.0;
  }

  private xppRow(
    text: string,
    lineNumber: number,
    context: { delta: number; xfactor: number; yfactor: number },
  ): SpectrumPeak[] {
    const tokens = text.split(/[,\s]+/).filter((value) => value !== "");
    if (tokens.length < 2) {
      throw new ParseError(
        `JCAMP-DX X++(Y..Y) line needs an X value and Y values (line ${lineNumber})`,
      );
    }
    const xStart = this.numeric(tokens[0], "X value", lineNumber) * context.xfactor;
    const peaks: SpectrumPeak[] = [];
    for (let offset = 0; offset < tokens.length - 1; offset += 1) {
      const y = this.numeric(tokens[offset + 1], "Y value", lineNumber) * context.yfactor;
      peaks.push(this.peak(xStart + offset * context.delta, y));
    }
    return peaks;
  }

  private peak(x: number, y: number): SpectrumPeak {
    return new SpectrumPeak(formatNumber(x), formatNumber(y));
  }

  private factor(label: string): number {
    return this.ldrNumber(label) ?? 1.0;
  }

  private ldrNumber(label: string): number | undefined {
    const record = this.records.get(label);
    if (record === undefined) return undefined;
    return this.numeric(record.value, `##${label}`, record.line);
  }

  private numeric(text: string, what: string, lineNumber: number): number {
    const cleaned = text.trim();
    if (!NUMBER.test(cleaned)) {
      throw new ParseError(
        `JCAMP-DX ${what}: invalid number ${JSON.stringify(text)} (line ${lineNumber})`,
      );
    }
    return Number(cleaned);
  }
}

export function parseJcamp(source: string): Formula {
  return new Parser(source).parse();
}
