// mhchem import (src/mhchem.ts): the TypeScript mirror of the Ruby
// reference specs for \ce{...} / \pu{...} translation, round-trip, and
// positioned rejections, plus the CLI contract shapes.
import { describe, expect, it } from "vitest";
import { parse, parseMhchem, translateMhchem, ParseError } from "../../src/index.js";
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

function parsedText(source: string): string {
  return parseMhchem(source).toText();
}

describe("mhchem formulas", () => {
  const table: Record<string, string> = {
    "\\ce{H2O}": "H_2O",
    "\\ce{Ca^{2+}}": "Ca^2+",
    "\\ce{SO4^2-}": "SO_4^2-",
    "\\ce{^{14}C}": "^14C",
    "\\ce{^14C}": "^14C",
    "\\ce{^{14}_{6}C}": "^14_6C",
    "\\ce{2 H2O}": "2H_2O",
    "\\ce{H2O(l)}": "H_2O(l)",
    "\\ce{NaCl(aq)}": "NaCl(aq)",
    "\\ce{AgCl(s)}": "AgCl(s)",
    "\\ce{CO2(g)}": "CO_2(g)",
    "\\ce{H2O (l)}": "H_2O(l)",
    "\\ce{H2O\\text{(l)}}": "H_2O(l)",
    "\\ce{Ca(OH)2}": "Ca(OH)_2",
    "\\ce{(NH4)2SO4}": "(NH_4)_2SO_4",
    "\\ce{Na+}": "Na^+",
    "\\ce{Cl-}": "Cl^-",
    "\\ce{Fe3+}": "Fe^3+",
    "\\ce{Na+(aq)}": "Na^+(aq)",
    "\\ce{SO4^2-(aq)}": "SO_4^2-(aq)",
    "\\ce{CuSO4.5H2O}": "CuSO_4 . 5H_2O",
    "\\ce{CuSO4 . 5H2O}": "CuSO_4 . 5H_2O",
    "\\ce{CuSO4\\cdot 5H2O}": "CuSO_4 . 5H_2O",
    "\\ce{A-B}": "A-B",
    "\\ce{A=B}": "A=B",
    "\\ce{A#B}": "A#B",
    "\\ce{A\\bond{-}B}": "A-B",
    "\\ce{A\\bond{=}B}": "A=B",
    "\\ce{A\\bond{#}B}": "A#B",
    "\\ce{A\\bond{->}B}": "A~>B",
    "\\ce{A\\bond{>}B}": "A>-B",
    "\\ce{A\\bond{<}B}": "A-<B",
    "\\ce{A\\bond{~}B}": "A~~B",
    "\\ce{[Fe(CN)6]}": "[Fe(CN)_6]",
  };
  for (const [source, expected] of Object.entries(table)) {
    it(`imports ${source} as ${expected}`, () => {
      expect(parsedText(source)).toBe(expected);
    });
  }
});

describe("mhchem reactions", () => {
  const table: Record<string, string> = {
    "\\ce{2H2 + O2 -> 2H2O}": "2H_2 + O_2 -> 2H_2O",
    "\\ce{A <- B}": "A <- B",
    "\\ce{A <=> B}": "A <=> B",
    "\\ce{A <-> B}": "A <-> B",
    "\\ce{A <=>> B}": "A <=> B",
    "\\ce{A <<=> B}": "A <=> B",
    "\\ce{A ->[heat] B}": "A ->[heat] B",
    "\\ce{A ->[][water] B}": "A ->[][water] B",
    "\\ce{A ->[cat: Pd][water] B}": "A ->[cat: Pd][water] B",
    "\\ce{A ->[][] B}": "A -> B",
    "\\ce{A -> B -> C}": "A -> B -> C",
    "\\ce{MnO4^- + Fe^2+ + H^+ -> Mn^2+ + Fe^3+ + H2O}":
      "MnO_4^- + Fe^2+ + H^+ -> Mn^2+ + Fe^3+ + H_2O",
    "\\ce{Fe^{3+} + 3OH^- -> Fe(OH)3(s)}": "Fe^3+ + 3OH^- -> Fe(OH)_3(s)",
  };
  for (const [source, expected] of Object.entries(table)) {
    it(`imports ${source} as ${expected}`, () => {
      expect(parsedText(source)).toBe(expected);
    });
  }
});

describe("mhchem \\pu and math", () => {
  it("imports \\pu{...} as an embedded-math node with the content verbatim", () => {
    const formula = parseMhchem("\\pu{123 kJ mol-1}");
    expect(formula.nodes[0].type).toBe("embedded-math");
    expect(formula.toText()).toBe("`123 kJ mol-1`");
  });

  it("imports $...$ math inside \\ce{} the same way", () => {
    expect(parseMhchem("\\ce{$123 kJ mol-1$}").toText()).toBe("`123 kJ mol-1`");
  });

  it("imports a sequence of macros into one formula", () => {
    expect(parseMhchem("\\ce{H2O} \\pu{18 g mol-1}").toText()).toBe("H_2O `18 g mol-1`");
  });
});

describe("mhchem LaTeX round trip", () => {
  const sources = [
    "\\ce{H2O}",
    "\\ce{Ca^{2+}}",
    "\\ce{SO4^2-}",
    "\\ce{^{14}C}",
    "\\ce{2 H2O}",
    "\\ce{H2O(l)}",
    "\\ce{Ca(OH)2}",
    "\\ce{CuSO4.5H2O}",
    "\\ce{A-B}",
    "\\ce{A~>B}",
    "\\ce{A>-B}",
    "\\ce{A-<B}",
    "\\ce{A~~B}",
    "\\ce{A\\equiv{}B}",
    "\\ce{2H2 + O2 -> 2H2O}",
    "\\ce{A ->[cat: Pd][water] B}",
    "\\ce{Fe^{3+} + 3OH^- -> Fe(OH)3(s)}",
  ];
  for (const source of sources) {
    it(`round-trips ${source} through to_latex and re-import`, () => {
      const model = parseMhchem(source);
      const latex = model.toLatex();
      expect(latex.startsWith("\\ce{")).toBe(true);
      const reimported = parseMhchem(latex);
      expect(reimported.toText()).toBe(model.toText());
    });
  }
});

describe("mhchem rejections", () => {
  const table: [string, RegExp][] = [
    ["", /mhchem: input is empty at character 1/],
    ["H2O", /expected \\ce\{\.\.\.\} or \\pu\{\.\.\.\} at character 1/],
    ["\\bond{-}", /expected \\ce\{\.\.\.\} or \\pu\{\.\.\.\} at character 1/],
    ["\\ce{H2O", /unterminated macro group at character 1/],
    ["\\ce{}", /expected a chemical formula at character 5/],
    ["\\ce{\\frac{A}{B}}", /unsupported command \\frac at character 5/],
    ["\\ce{H2O2%}", /unsupported construct "%" at character 9/],
    ["\\ce{[Fe(CN)6]^4-}", /charge on a group is unsupported at character 14/],
    ["\\ce{A ->}", /missing product after arrow at character 9/],
    ["\\ce{A ->[unterminated B}", /unterminated arrow conditions at character 9/],
    ["\\ce{A ->[\\frac{x}{y}] B}", /command in arrow conditions is unsupported at character 10/],
    ["\\ce{\\bond{xyz}}", /unsupported \\bond\{xyz\} at character 5/],
    ["\\ce{H_{x}}", /unsupported subscript "x" at character 6/],
    ["\\ce{A^2}", /unsupported superscript "2" at character 6/],
    ["\\ce{^14}", /isotope prefix without a following element at character 5/],
    ["\\ce{H2O} extra", /expected \\ce\{\.\.\.\} or \\pu\{\.\.\.\} at character 10/],
    ["\\pu{}", /empty \\pu\{\} at character 1/],
  ];
  for (const [source, pattern] of table) {
    it(`rejects ${JSON.stringify(source)} with a positioned error`, () => {
      expect(() => parseMhchem(source)).toThrow(ParseError);
      expect(() => parseMhchem(source)).toThrow(pattern);
    });
  }
});

describe("CLI", () => {
  it("converts mhchem input to AsciiChem text with --from mhchem", async () => {
    const cli = run(["convert", "-i", "\\ce{2H2 + O2 -> 2H2O}", "--from", "mhchem", "-t", "text"]);
    expect(await cli.code()).toBe(0);
    expect(cli.stdout().trim()).toBe("2H_2 + O_2 -> 2H_2O");
  });

  it("renders mhchem to LaTeX with -t latex", async () => {
    const cli = run(["convert", "-i", "\\ce{Ca^{2+}}", "--from", "mhchem", "-t", "latex"]);
    expect(await cli.code()).toBe(0);
    expect(cli.stdout().trim()).toBe("\\ce{Ca^{2+}}");
  });

  it("exits 1 with a positioned mhchem error", async () => {
    const cli = run(["convert", "-i", "\\ce{\\frac{A}{B}}", "--from", "mhchem"]);
    expect(await cli.code()).toBe(1);
    expect(cli.stderr()).toMatch(/^Parse error: mhchem: /);
  });

  it("translateMhchem returns the canonical AsciiChem text", () => {
    expect(translateMhchem("\\ce{H2O}")).toBe("H_2O");
    expect(parse("H_2O").toText()).toBe("H_2O");
  });
});
