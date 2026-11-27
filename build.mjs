// Builds the unpacked extension into dist/.
//   node build.mjs            release build (minified), version taken from package.json
//   node build.mjs --watch    development: rebuild on change, inline source maps
import * as esbuild from "esbuild";
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const watch = process.argv.includes("--watch");
const { version } = JSON.parse(readFileSync("package.json", "utf8"));

// Empty dist/ rather than deleting it: while the unpacked extension is loaded, the browser
// holds the folder open and Windows refuses to remove it (EPERM).
mkdirSync("dist", { recursive: true });
for (const entry of readdirSync("dist")) rmSync(path.join("dist", entry), { recursive: true, force: true });
cpSync("static", "dist", { recursive: true });

// package.json is the one place the version lives.
const manifest = JSON.parse(readFileSync("static/manifest.json", "utf8"));
manifest.version = version;
writeFileSync("dist/manifest.json", JSON.stringify(manifest, null, 2) + "\n");

const options = {
  entryPoints: {
    background: "src/background/index.ts",
    content: "src/content/index.ts",
    bridge: "src/page/bridge.ts",
    options: "src/options/index.ts",
  },
  outdir: "dist",
  bundle: true,
  // Content scripts can't be ES modules; IIFE everywhere keeps one format.
  format: "iife",
  target: "chrome116",
  sourcemap: watch ? "inline" : false,
  // Minify whitespace and syntax but keep names, so the store's reviewers (and users) can
  // still read the shipped code.
  minifyWhitespace: !watch,
  minifySyntax: !watch,
  legalComments: "none", // licenses are collected into THIRD_PARTY_LICENSES.txt instead
  metafile: true,
  logLevel: "info",
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  const result = await esbuild.build(options);
  writeThirdPartyLicenses(result.metafile);
  console.log(`Built TL;DW ${version} into dist/`);
}

/** Ships the license text of every npm package bundled into dist/, as their licenses require. */
function writeThirdPartyLicenses(metafile) {
  const pkgs = new Set();
  for (const input of Object.keys(metafile.inputs)) {
    const m = /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(input.split(path.sep).join("/"));
    if (m) pkgs.add(m[1]);
  }
  const parts = [...pkgs].sort().map((name) => {
    const dir = path.join("node_modules", name);
    const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
    // Dual-licensed packages (the Anthropic SDK: Apache-2.0 and MIT) ship several files.
    const files = readdirSync(dir).filter((f) => /^(licen[cs]e|notice)/i.test(f));
    const text = files.length
      ? files.map((f) => readFileSync(path.join(dir, f), "utf8").trim()).join(`\n\n${"-".repeat(72)}\n\n`)
      : `License: ${pkg.license}`;
    return `${name} ${pkg.version}\n${"=".repeat(72)}\n${text}\n`;
  });
  writeFileSync("dist/THIRD_PARTY_LICENSES.txt", `TL;DW for YouTube bundles the following packages.\n\n${parts.join("\n")}`);
}
