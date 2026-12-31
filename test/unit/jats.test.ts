// JATS-compatible inline output (asciichem-ruby#350): the fragment
// through leptris (well-formed XML, no declaration), the MathML and
// base64 SVG payloads, text escaping, block-level reactions,
// determinism, and the CLI surface.
import { beforeAll, describe, expect, it } from "vitest";
import * as leptris from "leptris";
import {
  Formula,
  initJats,
  parse,
  plurimathAvailable,
  registerPlurimathMath,
  renderJats,
  renderMathml,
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

function render(source: string): string {
  return renderJats(parse(source));
}

// Well-formedness check through the leptris parser (throws on
// malformed XML); returns the root snapshot for content assertions.
function parseXml(xml: string): ReturnType<typeof leptris.treeSync> {
  const doc = leptris.loadSync(xml);
  try {
    return leptris.treeSync(doc);
  } finally {
    leptris.closeSync(doc);
  }
}

const DATA_URI = "data:image/svg+xml;base64,";
const GRAPHIC_RE = /data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/;

const EMBEDDED_MATH_GOLDEN =
  '<alternatives><math xmlns="http://www.w3.org/1998/Math/MathML">\n' +
  "  <mrow>\n" +
  "    <mrow>\n" +
  '      <msub xmlns="http://www.w3.org/1998/Math/MathML">\n' +
  "        <mi>K</mi>\n" +
  "        <mi>c</mi>\n" +
  "      </msub>\n" +
  '      <mo xmlns="http://www.w3.org/1998/Math/MathML">=</mo>\n' +
  '      <mn xmlns="http://www.w3.org/1998/Math/MathML">1</mn>\n' +
  "    </mrow>\n" +
  "  </mrow>\n" +
  "</math></alternatives>";

beforeAll(async () => {
  await initJats();
  if (plurimathAvailable()) await registerPlurimathMath();
});

describe("jats", () => {
  it("wraps a formula in alternatives with MathML and an inline-graphic", () => {
    const xml = render("H_2O");
    expect(xml).not.toContain("<?xml");
    expect(xml.startsWith('<alternatives xmlns:xlink="http://www.w3.org/1999/xlink">')).toBe(true);
    expect(xml).toContain('<math xmlns="http://www.w3.org/1998/Math/MathML">');
    expect(xml).toContain('<inline-graphic xlink:href="data:image/svg+xml;base64,');
    expect(xml.endsWith("</alternatives>")).toBe(true);
    const root = parseXml(xml);
    expect(root.localName).toBe("alternatives");
    expect(root.children.map((child) => (child.kind === "element" ? child.localName : child.kind))).toEqual([
      "math",
      "inline-graphic",
    ]);
  });

  it("embeds the SVG rendering in the inline-graphic data URI", () => {
    const formula = parse("H-O-H");
    const xml = formula.toJats();
    const match = GRAPHIC_RE.exec(xml);
    expect(match).not.toBeNull();
    const encoded = match?.[1] ?? "";
    expect(encoded).not.toContain("\n");
    const svg = formula.toSvg();
    expect(Buffer.from(encoded, "base64").toString("utf8")).toBe(svg);
    // Strict base64: re-encoding the decoded bytes reproduces the payload.
    expect(Buffer.from(svg, "utf8").toString("base64")).toBe(encoded);
  });

  it("embeds the exact MathML rendering", () => {
    const formula = parse("H_2O");
    const xml = formula.toJats();
    const math = /<math.*<\/math>/s.exec(xml)?.[0];
    const expected = renderMathml(formula)
      .replace(/^<\?xml[^>]*\?>\s*/, "")
      .trim();
    expect(math).toBe(expected);
  });

  it("renders embedded math without an inline-graphic", () => {
    const xml = render("`K_c = 1`");
    expect(xml.startsWith("<alternatives>")).toBe(true);
    expect(xml).toContain("<math");
    expect(xml).not.toContain("inline-graphic");
    expect(xml).not.toContain("xmlns:xlink");
    expect(xml).not.toContain("<?xml");
    parseXml(xml);
  });

  it("matches the corpus embedded-math golden when the math engine is installed", () => {
    if (!plurimathAvailable()) return;
    expect(render("`K_c = 1`")).toBe(EMBEDDED_MATH_GOLDEN);
  });

  it("renders mixed embedded math and structure with an inline-graphic", () => {
    const xml = render("`K_c = 1` H_2O");
    expect(xml).toContain("<math");
    expect(xml).toContain("<inline-graphic");
    expect(xml).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"');
    parseXml(xml);
  });

  it("wraps reactions in disp-formula", () => {
    const xml = render("H_2 + O_2 -> H_2O");
    expect(xml.startsWith("<disp-formula>")).toBe(true);
    expect(xml).toContain('<alternatives xmlns:xlink="http://www.w3.org/1999/xlink">');
    expect(xml).toContain('<inline-graphic xlink:href="data:image/svg+xml;base64,');
    expect(xml.endsWith("</alternatives></disp-formula>")).toBe(true);
    expect(xml).not.toContain("<?xml");
    const root = parseXml(xml);
    expect(root.localName).toBe("disp-formula");
    expect(root.children[0]?.kind).toBe("element");
  });

  it("wraps reaction cascades in disp-formula", () => {
    const formula = parse("A -> B -> C");
    const xml = formula.toJats();
    expect(xml.startsWith("<disp-formula>")).toBe(true);
    expect(xml.endsWith("</alternatives></disp-formula>")).toBe(true);
    parseXml(xml);
    // A reaction cascade node itself (not only the wrapping Formula)
    // is block-level.
    expect(renderJats(formula.nodes[0]).startsWith("<disp-formula>")).toBe(true);
  });

  it("renders text nodes as escaped text inside alternatives", () => {
    const source = '"hello <world> & friends"';
    const xml = render(source);
    expect(xml).toBe("<alternatives>hello &lt;world&gt; &amp; friends</alternatives>");
    const root = parseXml(xml);
    const text = root.children[0];
    expect(text?.kind).toBe("text");
    if (text?.kind === "text") expect(text.text).toBe("hello <world> & friends");
    // A bare Text node takes the same path.
    expect(renderJats(parse(source).nodes[0])).toBe(xml);
  });

  it("renders a formula of text nodes as joined escaped text", () => {
    // The reference joins the Text nodes' contents verbatim (no
    // separator): `node.nodes.map(&:content).join`.
    const xml = render('"a < b" "c & d"');
    expect(xml).toBe("<alternatives>a &lt; bc &amp; d</alternatives>");
    const root = parseXml(xml);
    if (root.children[0]?.kind === "text") expect(root.children[0].text).toBe("a < bc & d");
  });

  it("renders a bare embedded math node without a graphic", () => {
    const embedded = parse("`K_c = 1`").nodes[0];
    const xml = renderJats(embedded);
    expect(xml.startsWith("<alternatives>")).toBe(true);
    expect(xml).toContain("<math");
    expect(xml).not.toContain("inline-graphic");
    expect(xml).not.toContain("xmlns:xlink");
    parseXml(xml);
  });

  it("accepts a bare molecule node", () => {
    const xml = renderJats(parse("H_2O").nodes[0]);
    expect(xml).toContain('<inline-graphic xlink:href="data:image/svg+xml;base64,');
    expect(xml).toContain("<math");
    parseXml(xml);
  });

  it("is deterministic", () => {
    expect(render("H_2O")).toBe(render("H_2O"));
    expect(render("H_2 + O_2 -> H_2O")).toBe(render("H_2 + O_2 -> H_2O"));
  });

  it("is idempotent after the leptris engine warm-up", async () => {
    // The gate is module-level and this suite already warmed it in
    // beforeAll; the exported init is idempotent. An empty Formula has
    // no graphic (every child is trivially math-or-text) and no Text,
    // so it renders the bare math element inside alternatives.
    await expect(initJats()).resolves.toBeUndefined();
    const xml = renderJats(new Formula([]));
    expect(xml.startsWith("<alternatives>")).toBe(true);
    expect(xml).toContain("<math");
    expect(xml).not.toContain("inline-graphic");
    parseXml(xml);
  });
});

describe("jats CLI", () => {
  it("emits JATS with convert -t jats", async () => {
    const cli = run(["convert", "-i", "H_2O", "-t", "jats"]);
    expect(await cli.code()).toBe(0);
    expect(cli.stdout()).toContain("<alternatives");
    expect(cli.stdout()).toContain("<inline-graphic");
    expect(cli.stdout()).toContain(DATA_URI);
  });

  it("emits disp-formula for a reaction", async () => {
    const cli = run(["convert", "-i", "H_2 + O_2 -> H_2O", "-t", "jats"]);
    expect(await cli.code()).toBe(0);
    expect(cli.stdout()).toContain("<disp-formula>");
    expect(cli.stdout()).toContain("<inline-graphic");
  });

  it("emits escaped text for a text formula", async () => {
    const cli = run(["convert", "-i", '"hello <world> & friends"', "-t", "jats"]);
    expect(await cli.code()).toBe(0);
    expect(cli.stdout()).toBe("<alternatives>hello &lt;world&gt; &amp; friends</alternatives>\n");
    expect(cli.stderr()).toBe("");
  });

  it("rejects an unknown format with exit 2", async () => {
    const cli = run(["convert", "-i", "H_2O", "-t", "jats-unknown"]);
    expect(await cli.code()).toBe(2);
    expect(cli.stderr()).toMatch(/^Format error: unknown formatter :jats-unknown/);
  });
});
