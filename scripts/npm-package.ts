// Assembles the npm package `wild-thread` (ADR-008) in packages/overlay/npm-dist, after make build's ES module and type
// declaration builds: package.json from packages/overlay/npm-package.json with release/version's version (ADR-019),
// index.d.ts, README.md and LICENSE. The workspace's own package.json stays the one the repository builds with.
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { thirdPartyLicenses } from "./licenses.ts";

const root = process.cwd();
const overlay = join(root, "packages/overlay");
const out = join(overlay, "npm-dist");
const version = readFileSync(join(root, "release/version"), "utf8").trim();
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`release/version is not x.y.z: "${version}"`);

const manifest = JSON.parse(readFileSync(join(overlay, "npm-package.json"), "utf8")) as Record<string, unknown>;
writeFileSync(join(out, "package.json"), `${JSON.stringify({ ...manifest, version }, null, 2)}\n`);

// The published types are index.d.ts alone: one that imports other files would point into packages not published.
const types = readFileSync(join(overlay, "npm-dist-types/packages/overlay/src/index.d.ts"), "utf8");
if (/^\s*(import|export .* from)\b|\bimport\(|^\/\/\/\s*<reference/m.test(types))
  throw new Error("index.d.ts refers to other files");
writeFileSync(join(out, "index.d.ts"), types);

copyFileSync(join(overlay, "README.md"), join(out, "README.md"));
copyFileSync(join(root, "LICENSE"), join(out, "LICENSE"));
// The libraries bundled into the package (licenses.ts).
writeFileSync(join(out, "THIRD_PARTY_LICENSES.txt"), thirdPartyLicenses(root));

// Pages that render on the server import the package there: it must load, and init must do nothing, without window.
const { init } = (await import(join(out, "index.js"))) as { init: (options: { server: string }) => void };
init({ server: "http://localhost:4310" });
console.log(`packages/overlay/npm-dist: wild-thread@${version}`);
