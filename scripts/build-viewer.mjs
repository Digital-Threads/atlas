import { readFile, readdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "esbuild";

const { metafile } = await build({
  metafile: true,
  entryPoints: { flow: "viewer/main.tsx" },
  outdir: "dist/viewer",
  bundle: true,
  minify: true,
  legalComments: "inline",
  target: "es2022",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
});

if (Object.keys(metafile.inputs).some(path => /node_modules\/(cytoscape|elkjs)\//.test(path))) {
  throw new Error("The comparison tools must stay outside the shipped viewer.");
}

// Include the full notices for the actual bundled dependency tree, even
// when a package does not embed its license in minified source.
const roots = new Set();
for (const input of Object.keys(metafile.inputs)) {
  const root = input.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];
  if (root) roots.add(root);
}
const notices = [];
for (const root of [...roots].sort()) {
  const pkg = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
  // This runtime is distributed from the React repository without a copy of its MIT text.
  const licenseRoot = pkg.name === "react-compiler-runtime" && pkg.license === "MIT" ? "node_modules/react" : root;
  const license = (await readdir(licenseRoot)).find(file => /^licen[cs]e(?:\.(md|txt))?$/i.test(file));
  if (!license) throw new Error("Missing viewer license for " + pkg.name);
  notices.push(pkg.name + "@" + pkg.version + "\n" + await readFile(resolve(licenseRoot, license), "utf8"));
}
await writeFile("dist/viewer/THIRD-PARTY.txt", notices.join("\n\n"));
