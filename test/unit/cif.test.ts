// CIF import/export (src/cif.ts): the TypeScript mirror of the Ruby
// reference specs for the crystal model, plus the CLI contract shapes.
import { describe, expect, it } from "vitest";
import { parse, parseCif, writeCif, Crystal, Atom } from "../../src/index.js";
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

const NACL_CIF = `# sodium chloride (rock salt)
data_NaCl
_cell_length_a 5.640(2)
_cell_length_b 5.640(2)
_cell_length_c 5.640(2)
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_symmetry_space_group_name_H-M 'F m -3 m'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
Na1 Na 0.0000 0.0000 0.0000
Cl1 Cl 0.5000 0.5000 0.5000
`;

describe("parseCif", () => {
  it("imports a NaCl CIF to crystal text", () => {
    expect(parseCif(NACL_CIF).toText()).toBe(
      'crystal[NaCl](a=5.64,b=5.64,c=5.64,alpha=90,beta=90,gamma=90,' +
        'sg=F m -3 m){Na@t("Na1")@f(0,0,0) Cl@t("Cl1")@f(0.5,0.5,0.5)}',
    );
  });

  it("reads a COD-style CIF with extra tags and skipped loops", () => {
    const cif = `data_Al2O3
_audit_creation_method 'from COD 1011012'
_cell_length_a 4.759
_cell_length_b 4.759
_cell_length_c 12.993
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 120
_space_group_name_H-M_alt 'R -3 c H'
_space_group_IT_number 167
_publ_section_title
;
Corundum
#
;
loop_
_symmetry_equiv_pos_as_xyz
'x, y, z'
'-y, x-y, z'
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_occupancy
_atom_site_U_iso_or_equiv
Al1 Al 0.00000 0.00000 0.35216 1.0 0.0052
O1 O 0.30624 0.00000 0.25000 1.0 0.0061
`;
    const formula = parseCif(cif);
    const crystal = formula.nodes[0] as Crystal;
    expect(crystal.name).toBe("Al2O3");
    expect(crystal.a).toBe("4.759");
    expect(crystal.gamma).toBe("120");
    expect(crystal.spacegroup).toBe("R -3 c H");
    expect(crystal.atoms.map((atom) => atom.element)).toEqual(["Al", "O"]);
    expect(crystal.atoms[0].xFract).toBe(0);
    expect(crystal.atoms[0].zFract).toBe(0.35216);
    expect(crystal.atoms[0].atomTitle).toBe("Al1");
    expect(formula.toText()).toContain("crystal[Al2O3](a=4.759,b=4.759,c=12.993,");
  });

  it("falls back to the IT number when no H-M name is present", () => {
    const cif = `data_x
_cell_length_a 4
_space_group_IT_number 225
loop_
_atom_site_label
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
Cu1 0 0 0
`;
    const crystal = parseCif(cif).nodes[0] as Crystal;
    expect(crystal.spacegroup).toBe("225");
    expect(crystal.atoms[0].element).toBe("Cu");
    expect(crystal.atoms[0].atomTitle).toBe("Cu1");
  });

  it("derives the element from the label when type_symbol is absent", () => {
    const cif = `data_x
_cell_length_a 5
loop_
_atom_site_label
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
OW1 0.25 0.25 0.25
`;
    const crystal = parseCif(cif).nodes[0] as Crystal;
    expect(crystal.atoms[0].element).toBe("O");
  });

  it("imports multiple data blocks as multiple crystal nodes", () => {
    const formula = parseCif("data_A\n_cell_length_a 3\ndata_B\n_cell_length_a 4\n");
    const crystals = formula.nodes as Crystal[];
    expect(crystals.map((crystal) => crystal.name)).toEqual(["A", "B"]);
    expect(crystals.map((crystal) => crystal.a)).toEqual(["3", "4"]);
  });

  it("accepts an empty atom site loop and just the cell", () => {
    const cif =
      "data_empty\n_cell_length_a 5\nloop_\n_atom_site_label\n_atom_site_fract_x\n_atom_site_fract_y\n_atom_site_fract_z\n";
    const crystal = parseCif(cif).nodes[0] as Crystal;
    expect(crystal.atoms).toEqual([]);
    expect(crystal.a).toBe("5");
  });

  it("rejects input without a data_ block", () => {
    expect(() => parseCif("_cell_length_a 5\n")).toThrow(/outside a data_ block/);
    expect(() => parseCif("")).toThrow(/no data_ block/);
  });

  it("rejects an atom site loop without fractional coordinates", () => {
    const cif = `data_x
_cell_length_a 5
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_Cartn_x
_atom_site_Cartn_y
_atom_site_Cartn_z
Na1 Na 0 0 0
`;
    expect(() => parseCif(cif)).toThrow(/_atom_site_fract_x/);
  });

  it("rejects an invalid number with its line", () => {
    expect(() => parseCif("data_x\n_cell_length_a 5.6.4\n")).toThrow(
      /invalid number "5\.6\.4" \(line 2\)/,
    );
  });

  it("rejects a loop whose values do not fill the rows", () => {
    const cif = `data_x
loop_
_atom_site_label
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
Na1 0 0
`;
    expect(() => parseCif(cif)).toThrow(/do not divide 3 values/);
  });

  it("rejects an unterminated quoted value", () => {
    expect(() => parseCif("data_x\n_cell_length_a '5.64\n")).toThrow(
      /unterminated quoted value at line 2/,
    );
  });

  it("rejects an unterminated text field", () => {
    expect(() => parseCif("data_x\n_publ_section_title\n;\nopen text\n")).toThrow(
      /unterminated text field starting at line 3/,
    );
  });

  it("rejects a symbol that cannot yield an element", () => {
    const cif = `data_x
_cell_length_a 5
loop_
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
12 0 0 0
`;
    expect(() => parseCif(cif)).toThrow(/cannot derive an element symbol from "12"/);
  });

  it("rejects save frames clearly", () => {
    expect(() => parseCif("data_x\nsave_frame1\n")).toThrow(/unsupported CIF construct "save_frame1"/);
  });
});

describe("writeCif", () => {
  it("writes minimal deterministic CIF that re-imports to the same model", () => {
    const formula = parse(
      'crystal[NaCl](a=5.64,b=5.64,c=5.64,alpha=90,beta=90,gamma=90,sg=Fm-3m){Na@t("Na1")@f(0,0,0) Cl@t("Cl1")@f(0.5,0.5,0.5)}',
    );
    const cif = writeCif(formula);
    expect(cif).toBe(
      "data_NaCl\n" +
        "_cell_length_a 5.64\n_cell_length_b 5.64\n_cell_length_c 5.64\n" +
        "_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 90\n" +
        "_symmetry_space_group_name_H-M Fm-3m\n" +
        "loop_\n_atom_site_label\n_atom_site_type_symbol\n" +
        "_atom_site_fract_x\n_atom_site_fract_y\n_atom_site_fract_z\n" +
        "Na1 Na 0 0 0\nCl1 Cl 0.5 0.5 0.5\n",
    );
    const reimported = parseCif(cif);
    expect(reimported.toText()).toBe(formula.toText());
    expect(reimported.nodes[0]).toEqual(formula.nodes[0]);
    expect(formula.nodes[0].toCif()).toBe(cif);
  });

  it("generates labels for atoms without a title and quotes spaced space groups", () => {
    const crystal = parse("crystal[X](a=3,sg=P 21/c){Na@f(0,0,0) O@f(0.25,0.25,0.25)}")
      .nodes[0] as Crystal;
    const cif = writeCif(crystal);
    expect(cif).toContain("_symmetry_space_group_name_H-M 'P 21/c'");
    expect(cif).toContain("Na1 Na 0 0 0");
    expect(cif).toContain("O2 O 0.25 0.25 0.25");
    const reimported = parseCif(cif).nodes[0] as Crystal;
    expect(reimported.atoms.map((atom) => atom.atomTitle)).toEqual(["Na1", "O2"]);
    expect(reimported.a).toBe("3");
    expect(reimported.spacegroup).toBe("P 21/c");
    expect(reimported.atoms.map((atom) => atom.xFract)).toEqual([0, 0.25]);
  });

  it("writes one block per crystal in a formula", () => {
    const formula = parseCif("data_A\n_cell_length_a 3\ndata_B\n_cell_length_a 4\n");
    expect(writeCif(formula)).toBe("data_A\n_cell_length_a 3\n\ndata_B\n_cell_length_a 4\n");
  });

  it("rejects a formula without crystals", () => {
    expect(() => writeCif(parse("H_2O"))).toThrow(/CIF output needs a crystal/);
  });

  it("rejects atoms without fractional coordinates", () => {
    const crystal = new Crystal("X", "3", undefined, undefined, undefined, undefined, undefined, undefined, [
      new Atom("Na"),
    ]);
    expect(() => writeCif(crystal)).toThrow(/fractional coordinates on atom Na/);
  });
});

describe("CLI", () => {
  it("converts CIF input to AsciiChem text with --from cif", async () => {
    const cli = run(["convert", "-i", NACL_CIF, "--from", "cif", "-t", "text"]);
    expect(await cli.code()).toBe(0);
    expect(cli.stdout().trim()).toBe(
      'crystal[NaCl](a=5.64,b=5.64,c=5.64,alpha=90,beta=90,gamma=90,' +
        'sg=F m -3 m){Na@t("Na1")@f(0,0,0) Cl@t("Cl1")@f(0.5,0.5,0.5)}',
    );
  });

  it("converts a crystal to CIF with -t cif", async () => {
    const cli = run(["convert", "-i", "crystal[NaCl](a=5.64,sg=Fm-3m){Na@f(0,0,0)}", "-t", "cif"]);
    expect(await cli.code()).toBe(0);
    expect(cli.stdout()).toContain("data_NaCl\n_cell_length_a 5.64\n");
    expect(cli.stdout()).toContain("_symmetry_space_group_name_H-M Fm-3m\n");
    expect(cli.stdout()).toContain("Na1 Na 0 0 0");
  });

  it("exits 1 with a parse error for malformed CIF", async () => {
    const cli = run(["convert", "-i", "not a cif", "--from", "cif"]);
    expect(await cli.code()).toBe(1);
    expect(cli.stderr()).toMatch(/^Parse error: /);
  });
});
