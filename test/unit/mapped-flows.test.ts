// Atom-mapped mechanism flows (#351): `:N` flow endpoints bind the
// electron-flow arrow to mapped atoms in the step's reaction — the
// canonical text round-trips them, the wire carries sourceAtomMap /
// targetAtomMap, and the mechanism_flow linter check validates the
// reaction centre. Real model instances throughout; CML rides the
// leptris engine after initCml().
import { beforeAll, describe, expect, it } from "vitest";
import "../../src/index.js";
import {
  Mechanism,
  fromModelJSON,
  initCml,
  parse,
  parseCmlToFormula,
  runLinter,
} from "../../src/index.js";

const CLEAN_INPUT =
  "mechanism{\n  s1: C@map(1)-Br@map(2) + O@map(3) -> C@map(1)-O@map(3) + Br@map(2) | flow: :2 > :3\n}";

function stepOf(text: string): Mechanism["steps"][number] {
  return (parse(text).nodes[0] as Mechanism).steps[0]!;
}

interface WireFlow {
  source: string;
  target: string;
  sourceAtomMap?: string;
  targetAtomMap?: string;
}

function firstWireFlow(text: string): WireFlow {
  const wire = parse(text).toModelJSON() as unknown as {
    nodes: { steps: { flows: WireFlow[] }[] }[];
  };
  return wire.nodes[0]!.steps[0]!.flows[0]!;
}

function messages(text: string): [string, string][] {
  return runLinter(parse(text)).map((d) => [d.severity, d.message]);
}

beforeAll(async () => {
  await initCml();
});

describe("atom-mapped mechanism flows (#351)", () => {
  describe("parsing and canonical text", () => {
    it("binds :N endpoints to atom-map ids and round-trips", () => {
      const formula = parse(CLEAN_INPUT);
      const flow = (formula.nodes[0] as Mechanism).steps[0]!.flows[0]!;
      expect(flow.source).toBe(":2");
      expect(flow.target).toBe(":3");
      expect(flow.sourceMap).toBe("2");
      expect(flow.targetMap).toBe("3");
      expect(formula.toText()).toBe(CLEAN_INPUT);
    });

    it("allows a plain endpoint beside a mapped endpoint", () => {
      const text = "mechanism{\n  s1: C@map(1)-Br@map(2) -> C@map(1) + Br@map(2) | flow: C-Br > :1\n}";
      const flow = stepOf(text).flows[0]!;
      expect(flow.source).toBe("C-Br");
      expect(flow.sourceMap).toBeUndefined();
      expect(flow.target).toBe(":1");
      expect(flow.targetMap).toBe("1");
      expect(parse(text).toText()).toBe(text);
    });

    it("keeps plain-text flows unchanged", () => {
      const text = "mechanism{\n  s1: A-B -> A + B | flow: A-B > A; B > B-C\n}";
      const flows = stepOf(text).flows;
      expect(flows.map((f) => [f.source, f.target])).toEqual([
        ["A-B", "A"],
        ["B", "B-C"],
      ]);
      expect(flows.map((f) => f.sourceMap)).toEqual([undefined, undefined]);
      expect(flows.map((f) => f.targetMap)).toEqual([undefined, undefined]);
      expect(parse(text).toText()).toBe(text);
    });
  });

  describe("wire form", () => {
    it("emits sourceAtomMap and targetAtomMap and restores them", () => {
      const formula = parse(CLEAN_INPUT);
      expect(firstWireFlow(CLEAN_INPUT)).toEqual({
        source: ":2",
        target: ":3",
        sourceAtomMap: "2",
        targetAtomMap: "3",
      });
      const restored = fromModelJSON(JSON.stringify(formula.toModelJSON()));
      expect(restored.toText()).toBe(CLEAN_INPUT);
    });

    it("omits the atom-map keys for plain flows", () => {
      const text = "mechanism{\n  s1: A-B -> A + B | flow: A-B > A\n}";
      expect(firstWireFlow(text)).toEqual({ source: "A-B", target: "A" });
    });
  });

  describe("CML round-trip", () => {
    it("round-trips a mapped mechanism through the mechanism text carrier", () => {
      const formula = parse(CLEAN_INPUT);
      expect(parseCmlToFormula(formula.toCml()).toText()).toBe(CLEAN_INPUT);
    });
  });

  describe("reaction-centre validation", () => {
    it("leaves a clean mapped mechanism clean", () => {
      expect(runLinter(parse(CLEAN_INPUT))).toEqual([]);
    });

    it("flags a source atom that keeps its bonds", () => {
      const text = CLEAN_INPUT.replace("flow: :2 > :3", "flow: :1 > :3");
      const diagnostics = messages(text);
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]![0]).toBe("error");
      expect(diagnostics[0]![1]).toContain("flow-source-not-broken");
      expect(diagnostics[0]![1]).toContain("bond order 1 -> 1");
    });

    it("flags a target atom that gains no bond", () => {
      const text = CLEAN_INPUT.replace("flow: :2 > :3", "flow: :2 > :1");
      const diagnostics = messages(text);
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]![0]).toBe("error");
      expect(diagnostics[0]![1]).toContain("flow-target-not-formed");
    });

    it("flags a source map absent from the reactants", () => {
      const text = CLEAN_INPUT.replace("flow: :2 > :3", "flow: :9 > :3");
      const diagnostics = messages(text);
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]![0]).toBe("error");
      expect(diagnostics[0]![1]).toContain("unmapped-flow");
      expect(diagnostics[0]![1]).toContain("source :9");
    });

    it("flags a target map absent from the products", () => {
      const text = CLEAN_INPUT.replace("flow: :2 > :3", "flow: :2 > :9");
      const diagnostics = messages(text);
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]![0]).toBe("error");
      expect(diagnostics[0]![1]).toContain("unmapped-flow");
      expect(diagnostics[0]![1]).toContain("target :9");
    });

    it("warns on a plain-text flow without atom maps", () => {
      const text = "mechanism{\n  s1: C-Br -> C + Br | flow: C-Br > C\n}";
      const diagnostics = messages(text);
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]![0]).toBe("warning");
      expect(diagnostics[0]![1]).toContain("unmapped-flow");
    });

    it("warns for the plain endpoint and errors for the mapped endpoint's failure together", () => {
      const text = CLEAN_INPUT.replace("flow: :2 > :3", "flow: C-Br > :1");
      const diagnostics = messages(text);
      expect(diagnostics.map((d) => d[0]).sort()).toEqual(["error", "warning"]);
      const joined = diagnostics.map((d) => d[1]).join("\n");
      expect(joined).toContain("flow-target-not-formed");
      expect(joined).toContain("unmapped-flow");
    });

    it("compares bond-order sums across double bonds", () => {
      const text = "mechanism{\n  s1: C@map(1)=O@map(2) -> C@map(1)-O@map(2) | flow: :1 > :2\n}";
      const diagnostics = messages(text);
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]![1]).toContain("flow-target-not-formed");
      expect(diagnostics[0]![1]).toContain("bond order 2 -> 1");
    });
  });
});
