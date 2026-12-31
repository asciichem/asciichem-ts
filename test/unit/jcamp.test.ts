// JCAMP-DX import and spectrum stick-plot SVG (src/jcamp.ts,
// src/formatter/spectrum-plot.ts): the TypeScript mirror of the Ruby
// reference specs, plus the CLI contract shapes.
import { describe, expect, it } from "vitest";
import { parse, parseJcamp } from "../../src/index.js";
import { runCli, type CliIo } from "../../src/cli.js";

function capture(): { io: CliIo; stdout: () => string; stderr: () => string } {
  let out = "";
  let err = "";
  return {
    io: {
      out: (text) => {
        out += text;
      },
      err: (text) => {
        err += text;
      },
    },
    stdout: () => out,
    stderr: () => err,
  };
}

function run(argv: string[]) {
  const captured = capture();
  const code = async () => runCli(argv, captured.io);
  return { ...captured, code };
}

const IR = `##TITLE=Ethanol IR
##JCAMP-DX=4.24
##DATA TYPE=INFRARED SPECTRUM
##XUNITS=1/CM
##YUNITS=TRANSMITTANCE
##FIRSTX=400
##LASTX=4000
##NPOINTS=3
##PEAK TABLE=(XY..XY)
400, 10 $$ trailing comment
1000, 55.5
4000, 100
##END=
`;

describe("parseJcamp", () => {
  it("imports an IR PEAK TABLE to spectrum text", () => {
    expect(parseJcamp(IR).toText()).toBe(
      "spectrum[ir](title=Ethanol IR,xunits=1/CM,yunits=TRANSMITTANCE){\n" +
        "  400: 10\n  1000: 55.5\n  4000: 100\n}",
    );
  });

  it("applies XFACTOR and YFACTOR and skips ignored records", () => {
    const jdx = `##TITLE=Ethanol 1H NMR
##JCAMP-DX=4.24
$$ vendor comment
##DATA TYPE=NMR SPECTRUM
##ORIGIN=Test Lab
##OWNER=Public Domain
##CAS REGISTRY NO=64-17-5
##XUNITS=PPM
##YUNITS=ARBITRARY UNITS
##XFACTOR=1
##YFACTOR=2
##$CUSTOM=ignored
##XYPOINTS=(XY..XY)
1.2, 1.5
7.2, 2.5
##END=
`;
    expect(parseJcamp(jdx).toText()).toBe(
      "spectrum[nmr](title=Ethanol 1H NMR,xunits=PPM," +
        "yunits=ARBITRARY UNITS){\n  1.2: 3\n  7.2: 5\n}",
    );
  });

  it("imports AFFN XYDATA (X++(Y..Y)) with the FIRSTX/LASTX step", () => {
    const jdx = `##TITLE=Methane MS
##JCAMP-DX=4.24
##DATA TYPE=MASS SPECTRUM
##XUNITS=M/Z
##YUNITS=RELATIVE INTENSITY
##FIRSTX=15
##LASTX=19
##NPOINTS=5
##XFACTOR=1
##YFACTOR=1
##XYDATA=(X++(Y..Y))
15 10 20 30 40
19 50
##END=
`;
    expect(parseJcamp(jdx).toText()).toBe(
      "spectrum[ms](title=Methane MS,xunits=M/Z," +
        "yunits=RELATIVE INTENSITY){\n  15: 10\n  16: 20\n  17: 30\n" +
        "  18: 40\n  19: 50\n}",
    );
  });

  it("imports XYDATA in the inline-pairs form", () => {
    const jdx = `##DATA TYPE=RAMAN SPECTRUM
##XYDATA=(XY..XY)
100, 1 200, 2
##END=
`;
    expect(parseJcamp(jdx).toText()).toBe("spectrum[raman]{\n  100: 1\n  200: 2\n}");
  });

  it("rejects a malformed record", () => {
    expect(() => parseJcamp("##DATA TYPE=INFRARED SPECTRUM\n##TITLE\n##END=\n")).toThrow(
      /malformed JCAMP-DX record at line 2/,
    );
  });

  it("rejects an unsupported record", () => {
    expect(() => parseJcamp("##DATA TYPE=INFRARED SPECTRUM\n##FOO=bar\n##END=\n")).toThrow(
      /unsupported JCAMP-DX record ##FOO \(line 2\)/,
    );
  });

  it("rejects an unsupported DATA TYPE", () => {
    expect(() => parseJcamp("##DATA TYPE=X-RAY SPECTRUM\n##END=\n")).toThrow(
      /unsupported JCAMP-DX DATA TYPE "X-RAY SPECTRUM" \(line 1\)/,
    );
  });

  it("rejects an unsupported data form", () => {
    const jdx = `##DATA TYPE=INFRARED SPECTRUM
##XYDATA=(X++(Y..Y), DIF)
15 10
##END=
`;
    expect(() => parseJcamp(jdx)).toThrow(
      /unsupported JCAMP-DX data form "\(X\+\+\(Y\.\.Y\), DIF\)" \(line 2\)/,
    );
  });

  it("rejects an invalid number with its line", () => {
    const jdx = `##DATA TYPE=INFRARED SPECTRUM
##PEAK TABLE=(XY..XY)
400, abc
##END=
`;
    expect(() => parseJcamp(jdx)).toThrow(/invalid number "abc" \(line 3\)/);
  });

  it("rejects pair data with an odd value count", () => {
    const jdx = `##DATA TYPE=INFRARED SPECTRUM
##PEAK TABLE=(XY..XY)
400, 10, 500
##END=
`;
    expect(() => parseJcamp(jdx)).toThrow(/even number of values \(line 3\)/);
  });

  it("rejects X++ data without NPOINTS", () => {
    const jdx = `##DATA TYPE=INFRARED SPECTRUM
##XYDATA=(X++(Y..Y))
15 10
##END=
`;
    expect(() => parseJcamp(jdx)).toThrow(/needs ##NPOINTS=/);
  });

  it("rejects X++ data whose point count differs from NPOINTS", () => {
    const jdx = `##DATA TYPE=MASS SPECTRUM
##FIRSTX=15
##LASTX=16
##NPOINTS=3
##XYDATA=(X++(Y..Y))
15 10 20
##END=
`;
    expect(() => parseJcamp(jdx)).toThrow(/##NPOINTS=3 but data holds 2 points/);
  });

  it("rejects missing DATA TYPE", () => {
    expect(() => parseJcamp("##END=\n")).toThrow(/missing ##DATA TYPE=/);
  });

  it("rejects missing data records", () => {
    expect(() => parseJcamp("##DATA TYPE=INFRARED SPECTRUM\n##END=\n")).toThrow(
      /has no data record/,
    );
  });

  it("rejects a truncated file without END", () => {
    expect(() => parseJcamp("##DATA TYPE=INFRARED SPECTRUM\n")).toThrow(
      /missing ##END= record \(truncated file\)/,
    );
  });

  it("rejects duplicate data records", () => {
    const jdx = `##DATA TYPE=INFRARED SPECTRUM
##PEAK TABLE=(XY..XY)
400, 10
##XYDATA=(XY..XY)
500, 20
##END=
`;
    expect(() => parseJcamp(jdx)).toThrow(/duplicate JCAMP-DX data record/);
  });
});

describe("spectrum stick-plot SVG", () => {
  const plot = parse(
    "spectrum[ir](title=Water,xunits=1/CM){\n  400: 10\n  1000: 55.5\n  4000: 100\n}",
  ).toSvg();

  it("draws a deterministic 480x320 plot with title, desc and axes", () => {
    expect(plot.startsWith("<?xml")).toBe(true);
    expect(plot).toContain('width="480" height="320" viewBox="0 0 480 320"');
    expect(plot).toContain('role="img" aria-label="spectrum[ir] — Water stick plot"');
    expect(plot).toContain("<title>spectrum[ir] — Water stick plot</title>");
    expect(plot).toContain(
      "<desc>spectrum[ir] — Water stick plot with 3 peaks; x: position (1/CM), y: intensity</desc>",
    );
    expect(plot).toContain(">position (1/CM)</text>");
    expect(plot).toContain(">intensity</text>");
    for (const tick of ["400", "1300", "2200", "3100", "4000"]) {
      expect(plot).toContain(`>${tick}</text>`);
    }
    expect(plot).toContain(">33.333333</text>");
    expect(plot).toContain(">66.666667</text>");
  });

  it("draws one stick per peak proportional to intensity", () => {
    const sticks = plot.split("\n").filter((line) => line.includes('stroke-width="1.5"'));
    expect(sticks.length).toBe(3);
    expect(sticks[0]).toContain('<line x1="56" y1="276" x2="56" y2="252"');
    expect(sticks[1]).toContain('<line x1="123.3" y1="276" x2="123.3" y2="142.8"');
    expect(sticks[2]).toContain('<line x1="460" y1="276" x2="460" y2="36"');
  });

  it("gives a peak without numeric intensity the default stick height", () => {
    const svg = parse("spectrum[ir]{400: broad}").toSvg();
    expect(svg).toContain(
      "<desc>spectrum[ir] stick plot with 1 peaks; x: position, y: intensity</desc>",
    );
    expect(svg.split("\n").filter((line) => line.includes('stroke-width="1.5"'))).toEqual([
      '  <line x1="258" y1="276" x2="258" y2="36" stroke="currentColor" stroke-width="1.5"/>',
    ]);
  });

  it("escapes title text and attribute values", () => {
    const svg = parse("spectrum[ir](title=A & B){400: 10}").toSvg();
    expect(svg).toContain('aria-label="spectrum[ir] — A &amp; B stick plot"');
    expect(svg).toContain("<title>spectrum[ir] — A &amp; B stick plot</title>");
  });

  it("renders an empty spectrum with default 0..1 axes", () => {
    const svg = parse("spectrum[nmr]").toSvg();
    expect(svg).toContain(
      "<desc>spectrum[nmr] stick plot with 0 peaks; x: position, y: intensity</desc>",
    );
    expect(svg.split("\n").filter((line) => line.includes('stroke-width="1.5"'))).toEqual([]);
  });
});

describe("CLI", () => {
  it("converts JCAMP-DX input to spectrum text with --from jcamp", async () => {
    const cli = run(["convert", "-i", IR, "--from", "jcamp", "-t", "text"]);
    expect(await cli.code()).toBe(0);
    expect(cli.stdout().trim()).toBe(
      "spectrum[ir](title=Ethanol IR,xunits=1/CM,yunits=TRANSMITTANCE){\n" +
        "  400: 10\n  1000: 55.5\n  4000: 100\n}",
    );
  });

  it("accepts the jdx alias", async () => {
    const cli = run(["convert", "-i", IR, "--from", "jdx", "-t", "text"]);
    expect(await cli.code()).toBe(0);
    expect(cli.stdout()).toContain("spectrum[ir]");
  });

  it("renders a spectrum as a stick plot with -t svg", async () => {
    const cli = run(["convert", "-i", IR, "--from", "jcamp", "-t", "svg"]);
    expect(await cli.code()).toBe(0);
    expect(cli.stdout()).toContain('width="480" height="320"');
    expect(cli.stdout()).toContain("<title>spectrum[ir] — Ethanol IR stick plot</title>");
    expect(cli.stdout().split("\n").filter((line) => line.includes('stroke-width="1.5"')).length).toBe(3);
  });

  it("exits 1 with a positioned JCAMP parse error", async () => {
    const cli = run(["convert", "-i", "##DATA TYPE=INFRARED SPECTRUM\n", "--from", "jcamp"]);
    expect(await cli.code()).toBe(1);
    expect(cli.stderr()).toMatch(/^Parse error: /);
  });
});
