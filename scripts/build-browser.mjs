// Build the standalone browser bundle for the <asciichem-formula>
// custom element: dist/browser/asciichem-element.js (ESM, self-contained
// — the asciichem runtime, the parsanol browser wasm loader, and the
// PARG artifact at dist/browser/parg/asciichem.json, the default
// `artifact-url`). Uses the repo's existing Vite toolchain.
import { copyFileSync, mkdirSync } from "node:fs";
import { build } from "vite";

await build({
  configFile: false,
  logLevel: "warn",
  build: {
    lib: {
      entry: "src/element.ts",
      formats: ["es"],
      fileName: () => "asciichem-element.js",
    },
    outDir: "dist/browser",
    emptyOutDir: true,
    target: "es2022",
    minify: false,
  },
});

mkdirSync("dist/browser/parg", { recursive: true });
copyFileSync("src/parg/asciichem.json", "dist/browser/parg/asciichem.json");
console.log("built dist/browser/asciichem-element.js");
