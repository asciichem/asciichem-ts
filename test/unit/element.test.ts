import { beforeAll, describe, expect, it, vi } from "vitest";
import { ParseError } from "../../src/errors.js";

// The element's engine init is a browser concern; in Node the parse
// engine runs through the artifact file directly, so the mock is a no-op
// and every format path stays real.
vi.mock("../../src/parg/engine.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/parg/engine.js")>();
  return { ...actual, initBrowserEngine: vi.fn(async () => {}) };
});

class FakeElement {
  attributes = new Map<string, string>();
  textContent = "";
  className = "";
  innerHTML = "";
  children: FakeElement[] = [];
  ownerDocument: FakeDocument | null = null;
  shadow: FakeShadowRoot | null = null;
  events: { type: string; detail?: unknown }[] = [];
  readonly isConnected = true;

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  append(...nodes: FakeElement[]): void {
    this.children.push(...nodes);
  }
  replaceChildren(...nodes: FakeElement[]): void {
    this.children = nodes;
  }
  attachShadow(): FakeShadowRoot {
    this.shadow = new FakeShadowRoot();
    return this.shadow;
  }
  dispatchEvent(event: { type: string; detail?: unknown }): boolean {
    this.events.push(event);
    return true;
  }
}

class FakeShadowRoot {
  children: FakeElement[] = [];
  append(...nodes: FakeElement[]): void {
    this.children.push(...nodes);
  }
}

class FakeCustomEvent {
  detail?: unknown;
  constructor(
    public type: string,
    init?: { detail?: unknown },
  ) {
    this.detail = init?.detail;
  }
}

class FakeMutationObserver {
  observe(): void {}
  disconnect(): void {}
}

const fakeDocument = {
  createElement: (): FakeElement => {
    const element = new FakeElement();
    element.ownerDocument = fakeDocument as unknown as FakeDocument;
    return element;
  },
};

interface FakeDocument {
  createElement(): FakeElement;
}

const registry = new Map<string, unknown>();
const fakeCustomElements = {
  define: (name: string, ctor: unknown): void => {
    registry.set(name, ctor);
  },
  get: (name: string): unknown => registry.get(name),
};

const ETHANOL_MOLFILE = [
  "ethanol",
  "  fixture",
  "",
  "  3  2  0  0  0  0  0  0  0  0999 V2000",
  "   -0.2500    0.3750    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    0.4645   -0.0375    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    1.1790    0.3750    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
  "  1  2  1  0  0  0  0  0  0  0  0",
  "  2  3  1  0  0  0  0  0  0  0  0",
  "M  END",
].join("\n");

type ElementModule = typeof import("../../src/element.js");
let mod: ElementModule;

beforeAll(async () => {
  vi.stubGlobal("HTMLElement", FakeElement);
  vi.stubGlobal("document", fakeDocument);
  vi.stubGlobal("customElements", fakeCustomElements);
  vi.stubGlobal("MutationObserver", FakeMutationObserver);
  vi.stubGlobal("CustomEvent", FakeCustomEvent);
  mod = await import("../../src/element.js");
});

describe("formatElementSource", () => {
  it("renders every mode", () => {
    expect(mod.formatElementSource("H_2O")).toContain("<svg");
    expect(mod.formatElementSource("H_2O", { mode: "svg" })).toContain("<svg");
    expect(mod.formatElementSource("H-O-H", { mode: "structural-svg" })).toContain("<svg");
    expect(mod.formatElementSource("H_2O", { mode: "mathml" })).toContain("<math");
    expect(mod.formatElementSource("H_2O", { mode: "html" })).toContain("<sub>2</sub>");
    expect(mod.formatElementSource("H_2O", { mode: "latex" })).toContain("\\ce{H2O}");
    expect(mod.formatElementSource("H_2O", { mode: "text" })).toBe("H_2O");
  });

  it("parses every input grammar", () => {
    expect(mod.formatElementSource("H_2O", { lang: "asciichem", mode: "text" })).toBe("H_2O");
    expect(mod.formatElementSource("CCO", { lang: "smiles", mode: "text" })).toBe("C-C-O");
    expect(mod.formatElementSource(ETHANOL_MOLFILE, { lang: "molfile", mode: "text" })).toContain(
      "C",
    );
  });

  it("rejects unknown modes, languages and sources with ParseError", () => {
    expect(() => mod.formatElementSource("H_2O", { mode: "nope" })).toThrow(ParseError);
    expect(() => mod.formatElementSource("H_2O", { lang: "nope" })).toThrow(ParseError);
    expect(() => mod.formatElementSource("Ca(OH_2", { mode: "text" })).toThrow(ParseError);
  });
});

describe("AsciiChemFormulaElement", () => {
  it("is auto-registered as asciichem-formula", () => {
    expect(registry.get("asciichem-formula")).toBe(mod.AsciiChemFormulaElement);
    expect(mod.defineAsciiChemElement()).toBe(mod.AsciiChemFormulaElement);
  });

  it("registers a custom tag idempotently", () => {
    const first = mod.defineAsciiChemElement("my-chem");
    expect(first).toBe(mod.AsciiChemFormulaElement);
    expect(registry.get("my-chem")).toBe(mod.AsciiChemFormulaElement);
    expect(mod.defineAsciiChemElement("my-chem")).toBe(mod.AsciiChemFormulaElement);
  });

  it("renders text content to the selected mode and dispatches rendered", async () => {
    const element = new mod.AsciiChemFormulaElement() as unknown as FakeElement & {
      renderElement(): Promise<void>;
    };
    element.textContent = "H_2O";
    await element.renderElement();
    const out = element.shadow!.children[1];
    expect(out.innerHTML).toContain("<svg");
    expect(element.events.at(-1)).toMatchObject({
      type: "rendered",
      detail: { mode: "svg", lang: "asciichem" },
    });
  });

  it("honors the mode, lang and artifact-url attributes", async () => {
    const element = new mod.AsciiChemFormulaElement() as unknown as FakeElement & {
      renderElement(): Promise<void>;
    };
    element.setAttribute("mode", "text");
    element.setAttribute("lang", "smiles");
    element.setAttribute("artifact-url", "/parg/asciichem.json");
    element.textContent = "CCO";
    await element.renderElement();
    const out = element.shadow!.children[1];
    expect(out.children[0].className).toBe("asciichem-text");
    expect(out.children[0].textContent).toBe("C-C-O");
    expect(element.events.at(-1)).toMatchObject({
      type: "rendered",
      detail: { mode: "text", lang: "smiles" },
    });
  });

  it("paints a readable error instead of throwing", async () => {
    const element = new mod.AsciiChemFormulaElement() as unknown as FakeElement & {
      renderElement(): Promise<void>;
    };
    element.textContent = "Ca(OH_2";
    await element.renderElement();
    const out = element.shadow!.children[1];
    expect(out.children[0].className).toBe("asciichem-error");
    expect(out.children[0].textContent).toContain("Ca(OH_2");
    expect(element.events).toHaveLength(0);
  });

  it("clears the output for empty source", async () => {
    const element = new mod.AsciiChemFormulaElement() as unknown as FakeElement & {
      renderElement(): Promise<void>;
    };
    element.textContent = "   ";
    await element.renderElement();
    expect(element.shadow!.children[1].children).toHaveLength(0);
  });
});
