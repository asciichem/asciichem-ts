// OMML output for embedded math (asciichem-ruby#350): the Plurimath
// OMML writer when the math extra is present, the documented
// math-less degradation otherwise, and FormatError for non-math.
import { describe, expect, it, beforeAll } from "vitest";
import { parse, FormatError, plurimathAvailable, registerPlurimathMath, renderOmml } from "../../src/index.js";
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

describe("omml", () => {
  beforeAll(async () => {
    if (plurimathAvailable()) await registerPlurimathMath();
  });

  it("renders embedded math through Plurimath when the math extra is present", () => {
    const omml = parse("`K_c = 1`").toOmml();
    if (plurimathAvailable()) {
      expect(omml.startsWith("<m:oMathPara ")).toBe(true);
      expect(omml).toContain("<m:oMath>");
      expect(omml).toContain("<m:sSub>");
      expect(omml).toContain("<m:t>K</m:t>");
      expect(omml).toContain("<m:t>c</m:t>");
      expect(omml).toContain("</m:oMath>\n</m:oMathPara>");
    } else {
      expect(omml).toBe("<m:oMath><m:r><m:t>K_c = 1</m:t></m:r></m:oMath>");
    }
  });

  it("renders each embedded-math node as its own OMML document", () => {
    const omml = parse("`a = b` `c = d`").toOmml();
    expect(omml.split("<m:oMath").length - 1).toBeGreaterThanOrEqual(2);
  });

  it("rejects non-math nodes with FormatError", () => {
    expect(() => parse("H_2O").toOmml()).toThrow(FormatError);
    expect(() => parse("H_2O `K_c = 1`").toOmml()).toThrow(/omml output needs embedded math/);
    expect(() => renderOmml(parse("H_2O"))).toThrow(FormatError);
  });

  it("emits OMML with convert -t omml", async () => {
    const cli = run(["convert", "-i", "`K_c = 1`", "-t", "omml"]);
    expect(await cli.code()).toBe(0);
    expect(cli.stdout()).toContain("<m:oMath");
  });

  it("exits 2 with a Format error prefix for non-math input", async () => {
    const cli = run(["convert", "-i", "H_2O", "-t", "omml"]);
    expect(await cli.code()).toBe(2);
    expect(cli.stderr()).toMatch(/^Format error: omml output needs embedded math/);
  });
});
