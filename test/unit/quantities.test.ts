// Quantitative tools (src/quantities.ts): the TypeScript mirror of the
// Ruby reference specs for balancing, mass, and oxidation states, plus
// the CLI contract shapes.
import { describe, expect, it } from "vitest";
import {
  QuantitiesError,
  balance,
  mass,
  oxidation,
  formatMass,
  formatOxidation,
} from "../../src/index.js";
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

describe("balance", () => {
  it("balances propane combustion", () => {
    expect(balance("C_3H_8 + O_2 -> CO_2 + H_2O").toText()).toBe(
      "C_3H_8 + 5O_2 -> 3CO_2 + 4H_2O",
    );
  });

  it("balances a redox reaction with charges", () => {
    expect(balance("MnO_4^- + Fe^2+ + H^+ -> Mn^2+ + Fe^3+ + H_2O").toText()).toBe(
      "MnO_4^- + 5Fe^2+ + 8H^+ -> Mn^2+ + 5Fe^3+ + 4H_2O",
    );
  });

  it("reduces the coefficients to the smallest integers", () => {
    expect(balance("H_2 + O_2 -> H_2O").toText()).toBe("2H_2 + O_2 -> 2H_2O");
  });

  it("keeps an already-balanced reaction unchanged", () => {
    expect(balance("2H_2 + O_2 -> 2H_2O").toText()).toBe("2H_2 + O_2 -> 2H_2O");
  });

  it("balances a reaction with group multiplicities", () => {
    expect(balance("Ca(OH)_2 + HCl -> CaCl_2 + H_2O").toText()).toBe(
      "Ca(OH)_2 + 2HCl -> CaCl_2 + 2H_2O",
    );
  });

  it("raises without a reaction", () => {
    expect(() => balance("H_2O")).toThrow(QuantitiesError);
    expect(() => balance("H_2O")).toThrow(/not a reaction/);
  });

  it("raises when no conservation solution exists", () => {
    expect(() => balance("H_2 -> O_2")).toThrow(/no combination/);
  });

  it("raises for an underdetermined reaction", () => {
    expect(() => balance("H_2 + O_2 -> H_2O + H_2O_2")).toThrow(/underdetermined/);
  });

  it("raises for a variable subscript", () => {
    expect(() => balance("H_{x} -> H_2")).toThrow(/variable-subscript/);
  });
});

describe("mass", () => {
  it("computes molar and exact mass of water", () => {
    const result = mass("H_2O");
    expect(result.formula).toBe("H_2O");
    expect(result.molarMass).toBe(18.015);
    expect(result.exactMass).toBe(18.010565);
    expect(result.composition).toEqual([
      { element: "H", count: 2, massFraction: 0.111907 },
      { element: "O", count: 1, massFraction: 0.888093 },
    ]);
  });

  it("uses the nuclide mass for a labelled isotope", () => {
    const result = mass("^14CH_4");
    expect(result.exactMass).toBe(18.034542);
    expect(result.molarMass).toBe(16.043);
  });

  it("includes hydrate adduct components with their coefficients", () => {
    const result = mass("CuSO_4 . 5H_2O");
    expect(result.molarMass).toBe(249.677);
    expect(result.exactMass).toBe(248.934151);
    expect(result.composition.map((row) => [row.element, row.count])).toEqual([
      ["Cu", 1],
      ["H", 10],
      ["O", 9],
      ["S", 1],
    ]);
  });

  it("returns null masses for an element without data", () => {
    const result = mass("Xx_2");
    expect(result.molarMass).toBeNull();
    expect(result.exactMass).toBeNull();
    expect(result.composition).toEqual([{ element: "Xx", count: 2, massFraction: null }]);
  });

  it("raises for a reaction", () => {
    expect(() => mass("H_2 + O_2 -> H_2O")).toThrow(/not a reaction/);
  });

  it("formats the human line", () => {
    expect(formatMass(mass("H_2O"))).toBe("H_2O: 18.015 g/mol (exact 18.0106)");
  });
});

describe("oxidation", () => {
  const table: Record<string, string> = {
    H_2O: "H_2O: H +1, O -2",
    CO_2: "CO_2: C +4, O -2",
    CH_4: "CH_4: C -4, H +1",
    NaCl: "NaCl: Cl -1, Na +1",
    H_2SO_4: "H_2SO_4: H +1, O -2, S +6",
    NH_3: "NH_3: H +1, N -3",
    SO_2: "SO_2: O -2, S +4",
    H_2O_2: "H_2O_2: H +1, O -1",
    OF_2: "OF_2: F -1, O +2",
    NaH: "NaH: H -1, Na +1",
    HOCl: "HOCl: Cl +1, H +1, O -2",
    O_2: "O_2: O 0",
    Na_2O_2: "Na_2O_2: Na +1, O -1",
    CuSO_4: "CuSO_4: Cu +2, O -2, S +6",
    "MnO_4^-": "MnO_4^-: Mn +7, O -2",
    "Cr_2O_7^2-": "Cr_2O_7^2-: Cr +6, O -2",
    Fe_2O_3: "Fe_2O_3: Fe +3, O -2",
    HOF: "HOF: F -1, H +1, O 0",
    FeSO_4: "FeSO_4: Fe +2, O -2, S +6",
    "ClO_4^-": "ClO_4^-: Cl +7, O -2",
    "Fe_2(SO_4)_3": "Fe_2(SO_4)_3: Fe +3, O -2, S +6",
  };
  for (const [formula, expected] of Object.entries(table)) {
    it(`assigns ${formula} as ${expected}`, () => {
      expect(formatOxidation(oxidation(formula))).toBe(expected);
    });
  }

  it("reports the atom list and per-element summary", () => {
    const result = oxidation("H_2O");
    expect(result.atoms).toEqual([
      { index: 0, element: "H", oxidationState: 1 },
      { index: 1, element: "O", oxidationState: -2 },
    ]);
    expect(result.byElement).toEqual([
      { element: "H", oxidationState: 1 },
      { element: "O", oxidationState: -2 },
    ]);
  });

  it("rejects a fractional oxidation state explicitly", () => {
    expect(() => oxidation("S_4O_6^2-")).toThrow(/fractional state 5\/2/);
  });

  it("rejects an ambiguous assignment explicitly", () => {
    expect(() => oxidation("SOCl_2")).toThrow(/ambiguous assignment/);
  });

  it("raises for a reaction", () => {
    expect(() => oxidation("H_2 + O_2 -> H_2O")).toThrow(/not a reaction/);
  });
});

describe("CLI", () => {
  it("balances a reaction with balance -i", async () => {
    const cli = run(["balance", "-i", "C_3H_8 + O_2 -> CO_2 + H_2O"]);
    expect(await cli.code()).toBe(0);
    expect(cli.stdout()).toBe("C_3H_8 + 5O_2 -> 3CO_2 + 4H_2O\n");
  });

  it("emits balance JSON with the coefficients", async () => {
    const cli = run(["balance", "-i", "H_2 + O_2 -> H_2O", "--json"]);
    expect(await cli.code()).toBe(0);
    const payload = JSON.parse(cli.stdout());
    expect(payload.balanced).toBe("2H_2 + O_2 -> 2H_2O");
    expect(payload.reactants).toEqual([
      { formula: "H_2", coefficient: 2 },
      { formula: "O_2", coefficient: 1 },
    ]);
    expect(payload.products).toEqual([{ formula: "H_2O", coefficient: 2 }]);
  });

  it("prints the mass line and JSON", async () => {
    const text = run(["mass", "-i", "H_2O"]);
    expect(await text.code()).toBe(0);
    expect(text.stdout()).toBe("H_2O: 18.015 g/mol (exact 18.0106)\n");
    const json = run(["mass", "-i", "H_2O", "--json"]);
    expect(await json.code()).toBe(0);
    const payload = JSON.parse(json.stdout());
    expect(payload.formula).toBe("H_2O");
    expect(payload.molar_mass).toBe(18.015);
    expect(payload.exact_mass).toBe(18.010565);
    expect(payload.composition).toEqual([
      { element: "H", count: 2, mass_fraction: 0.111907 },
      { element: "O", count: 1, mass_fraction: 0.888093 },
    ]);
  });

  it("prints the oxidation line and JSON", async () => {
    const text = run(["oxidation", "-i", "H_2SO_4"]);
    expect(await text.code()).toBe(0);
    expect(text.stdout()).toBe("H_2SO_4: H +1, O -2, S +6\n");
    const json = run(["oxidation", "-i", "H_2SO_4", "--json"]);
    expect(await json.code()).toBe(0);
    const payload = JSON.parse(json.stdout());
    expect(payload.formula).toBe("H_2SO_4");
    expect(payload.atoms.length).toBe(3);
    expect(payload.atoms[0]).toEqual({ index: 0, element: "H", oxidation_state: 1 });
    expect(payload.atoms[1]).toEqual({ index: 1, element: "S", oxidation_state: 6 });
    expect(payload.by_element).toContainEqual({ element: "S", oxidation_state: 6 });
  });

  it("exits 1 with a clear message when a reaction cannot be balanced", async () => {
    const cli = run(["balance", "-i", "H_2 -> O_2"]);
    expect(await cli.code()).toBe(1);
    expect(cli.stderr()).toMatch(/^Quantities error: /);
  });

  it("exits 1 when no source is given", async () => {
    const cli = run(["mass"]);
    expect(await cli.code()).toBe(1);
    expect(cli.stderr()).toBe("Quantities error: provide -i INPUT or -f FILE\n");
  });
});
