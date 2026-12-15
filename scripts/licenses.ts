// The licenses of the third-party packages wild-thread ships (bundled into the server, the admin, /overlay.js, the npm
// package and the extension, and the fonts): every runtime dependency of the shipped workspace packages, followed
// down through theirs. MIT and Apache-2.0 ask for the notice to go with the copies, OFL-1.1 for the fonts' license.
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

/** The workspace packages whose code or files go out; the fixtures stay in the repository. */
const shipped = ["apps/server", "apps/admin", "apps/extension", "packages/overlay"];

type Found = { name: string; version: string; license: string; text: string | null };

/** Node's lookup: node_modules/<name> in `from` and each folder above it. */
function packageDir(name: string, from: string): string | null {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", name);
    if (existsSync(join(candidate, "package.json"))) return realpathSync(candidate);
    if (dirname(dir) === dir) return null;
  }
}

function licenseText(dir: string): string | null {
  const file = readdirSync(dir).find((name) => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(name));
  return file ? readFileSync(join(dir, file), "utf8").trim() : null;
}

export function thirdPartyLicenses(repository: string): string {
  // Without a trailing slash, so that the workspace's own folders are told apart below.
  const root = resolve(repository);
  const found = new Map<string, Found>();
  const visited = new Set<string>();
  const inWorkspace = (dir: string) => dir.startsWith(`${root}${sep}`) && !dir.includes(`${sep}node_modules${sep}`);

  const visit = (dir: string) => {
    if (visited.has(dir)) return;
    visited.add(dir);
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
      name: string;
      version?: string;
      license?: string;
      dependencies?: Record<string, string>;
    };
    if (!inWorkspace(dir))
      found.set(`${pkg.name}@${pkg.version}`, {
        name: pkg.name,
        version: pkg.version ?? "",
        license: pkg.license ?? "(no license field)",
        text: licenseText(dir),
      });
    for (const name of Object.keys(pkg.dependencies ?? {})) {
      const next = packageDir(name, dir);
      if (!next) throw new Error(`${pkg.name}: cannot find its dependency ${name}`);
      visit(next);
    }
  };
  for (const workspace of shipped) visit(realpathSync(join(root, workspace)));

  const entries = [...found.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
  );
  return `${[
    "wild-thread ships code and fonts from the packages below. Each is listed with its license.",
    ...entries.map(
      (e) =>
        `${e.name}@${e.version} (${e.license})\n\n${e.text ?? `The package carries no license file; its license is ${e.license}.`}`,
    ),
  ].join(`\n\n${"-".repeat(80)}\n\n`)}\n`;
}
