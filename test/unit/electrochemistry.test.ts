// Electrons, half-reactions, and electrochemical cells (grammar v0.12.0,
// asciichem-grammar#20): the TypeScript mirror of the Ruby reference
// electrochemistry specs.
import { beforeAll, describe, expect, it } from "vitest";
import "../../src/index.js";
import {
  parseText,
  fromModelJSON,
  renderMathml,
  runLinter,
  Cell,
  Electron,
  HalfCell,
  Molecule,
  ParseError,
  Reaction,
} from "../../src/index.js";
import { initCml, parseCmlToFormula, formulaToCml } from "../../src/cml.js";

beforeAll(async () => {
  await initCml();
});

describe("the free electron", () => {
  it("parses e^- as a first-class Electron node and round-trips", () => {
    const formula = parseText("e^-");
    const node = formula.nodes[0];
    expect(node).toBeInstanceOf(Electron);
    expect((node as Electron).charge).toBe("-");
    expect((node as Electron).coefficient).toBeUndefined();
    expect(formula.toText()).toBe("e^-");
  });

  it("accepts e^+ as the positive partner", () => {
    const node = parseText("e^+").nodes[0] as Electron;
    expect(node.charge).toBe("+");
    expect(node.chargeValue()).toBe(1);
    expect(parseText("e^+").toText()).toBe("e^+");
  });

  it("carries a leading coefficient (2e^-)", () => {
    const node = parseText("2e^-").nodes[0] as Electron;
    expect(node.coefficient).toBe("2");
    expect(node.stoichiometricCoefficient()).toBe(2);
    expect(parseText("2e^-").toText()).toBe("2e^-");
  });

  it("requires the charge superscript (bare e rejects)", () => {
    expect(() => parseText("e")).toThrow(ParseError);
  });

  it("does not split a systematic element name such as Uue", () => {
    expect(() => parseText("Uue")).toThrow(ParseError);
  });

  it("rejects a non-unit electron charge", () => {
    expect(() => parseText("e^2-")).toThrow(ParseError);
  });

  it("renders HTML, LaTeX, MathML, and SVG deterministically", () => {
    const formula = parseText("e^-");
    expect(formula.toHtml()).toBe('<span class="asciichem">e<sup>-</sup></span>');
    expect(formula.toLatex()).toBe("\\ce{e^{-}}");
    const mathml = renderMathml(formula);
    expect(mathml).toContain("<msup>");
    expect(mathml).toContain('<mi mathvariant="normal">e</mi>');
    expect(mathml).toContain("<mo>-</mo>");
    expect(formula.toSvg()).toContain("<svg");
  });

  it("round-trips through the wire form", () => {
    const json = JSON.stringify(parseText("2e^-").toModelJSON());
    expect(json).toContain('"type":"electron"');
    expect(json).toContain('"coefficient":"2"');
    expect(json).toContain('"charge":"-"');
    expect(fromModelJSON(json).toText()).toBe("2e^-");
  });

  it("round-trips through CML (the aci:electron extension)", () => {
    const formula = parseText("2e^-");
    const back = parseCmlToFormula(formulaToCml(formula));
    expect(back.nodes[0]).toBeInstanceOf(Electron);
    expect(back.toText()).toBe("2e^-");
  });
});

describe("half-reactions", () => {
  it("parses Fe^3+ + e^- -> Fe^2+ as a reaction with an electron term", () => {
    const reaction = parseText("Fe^3+ + e^- -> Fe^2+").nodes[0] as Reaction;
    expect(reaction).toBeInstanceOf(Reaction);
    expect(reaction.reactants[0]).toBeInstanceOf(Molecule);
    expect(reaction.reactants[1]).toBeInstanceOf(Electron);
    expect(reaction.products[0]).toBeInstanceOf(Molecule);
    expect(parseText("Fe^3+ + e^- -> Fe^2+").toText()).toBe("Fe^3+ + e^- -> Fe^2+");
  });

  it("parses a coefficiented electron (Cu^2+ + 2e^- -> Cu(s))", () => {
    const formula = parseText("Cu^2+ + 2e^- -> Cu(s)");
    const reaction = formula.nodes[0] as Reaction;
    const electron = reaction.reactants[1] as Electron;
    expect(electron).toBeInstanceOf(Electron);
    expect(electron.coefficient).toBe("2");
    expect(formula.toText()).toBe("Cu^2+ + 2e^- -> Cu(s)");
  });

  it("lints balanced half-reactions clean", () => {
    expect(runLinter(parseText("Fe^3+ + e^- -> Fe^2+"))).toHaveLength(0);
    expect(runLinter(parseText("Cu^2+ + 2e^- -> Cu(s)"))).toHaveLength(0);
  });

  it("flags an unbalanced half-reaction charge", () => {
    const messages = runLinter(parseText("Cu^2+ + e^- -> Cu(s)")).map((d) => d.message);
    expect(messages.some((m) => /charge is not balanced/.test(m))).toBe(true);
  });

  it("round-trips the electron term through the wire form", () => {
    const formula = parseText("Fe^3+ + e^- -> Fe^2+");
    const json = JSON.stringify(formula.toModelJSON());
    expect(json).toContain('"type":"electron"');
    expect(fromModelJSON(json).toText()).toBe("Fe^3+ + e^- -> Fe^2+");
  });

  it("round-trips through CML", () => {
    const formula = parseText("Fe^3+ + e^- -> Fe^2+");
    const back = parseCmlToFormula(formulaToCml(formula));
    expect(back.toText()).toBe("Fe^3+ + e^- -> Fe^2+");
  });
});

describe("electrochemical cell notation", () => {
  const cellText = "Zn(s) | Zn^2+(aq) || Cu^2+(aq) | Cu(s)";

  it("parses the two half-cells around the salt bridge", () => {
    const cell = parseText(cellText).nodes[0] as Cell;
    expect(cell).toBeInstanceOf(Cell);
    expect(cell.left).toBeInstanceOf(HalfCell);
    expect(cell.left.species.map((m) => m.toText())).toEqual(["Zn(s)", "Zn^2+(aq)"]);
    expect(cell.right.species.map((m) => m.toText())).toEqual(["Cu^2+(aq)", "Cu(s)"]);
    expect(parseText(cellText).toText()).toBe(cellText);
  });

  it("canonicalises whitespace around the separators", () => {
    expect(parseText("Zn(s)|Zn^2+(aq)||Cu^2+(aq)|Cu(s)").toText()).toBe(cellText);
  });

  it("accepts a half-cell with more than two species", () => {
    const source = "A | B | C || D | E";
    const cell = parseText(source).nodes[0] as Cell;
    expect(cell.left.species).toHaveLength(3);
    expect(cell.right.species).toHaveLength(2);
    expect(parseText(source).toText()).toBe(source);
  });

  it("requires the salt bridge", () => {
    expect(() => parseText("Zn(s) | Zn^2+(aq)")).toThrow(ParseError);
  });

  it("rejects a bare salt bridge and a dangling one", () => {
    expect(() => parseText("||")).toThrow(ParseError);
    expect(() => parseText("Zn(s) || Cu(s) ||")).toThrow(ParseError);
  });

  it("renders HTML, LaTeX, MathML, and SVG", () => {
    const formula = parseText(cellText);
    expect(formula.toHtml()).toContain(
      "Zn(s) | Zn<sup>2+</sup>(aq) || Cu<sup>2+</sup>(aq) | Cu(s)",
    );
    expect(formula.toLatex()).toContain("|");
    expect(formula.toLatex()).toContain("||");
    const mathml = renderMathml(formula);
    expect(mathml).toContain("<mo>|</mo>");
    expect(mathml).toContain("<mo>||</mo>");
    expect(formula.toSvg()).toContain("<svg");
  });

  it("round-trips through the wire form", () => {
    const formula = parseText(cellText);
    const json = JSON.stringify(formula.toModelJSON());
    expect(json).toContain('"type":"cell"');
    expect(fromModelJSON(json).toText()).toBe(cellText);
  });

  it("round-trips through CML (the aci:cell extension)", () => {
    const formula = parseText(cellText);
    const back = parseCmlToFormula(formulaToCml(formula));
    expect(back.nodes[0]).toBeInstanceOf(Cell);
    expect(back.toText()).toBe(cellText);
  });
});
