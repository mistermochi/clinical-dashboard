/**
 * Static client build.
 *
 * Bun bundles client/src/main.tsx (+ theme.css via Tailwind) into
 * dist/ with hashed names; dist/index.html is generated here from
 * client/index.html by swapping the dev script tag for the hashed
 * JS/CSS. client/public/* (PWA manifest, icons, service worker) is
 * copied over verbatim.
 *
 * (Bun's HTML entrypoint mode tries to resolve the PWA's absolute
 * /icons/… URLs at build time, hence the manual template step.)
 */
import tailwind from "bun-plugin-tailwind";
import { cp, readFile, rm, writeFile } from "node:fs/promises";
import { basename } from "node:path";

await rm("dist", { recursive: true, force: true });

const result = await Bun.build({
  entrypoints: ["client/src/main.tsx"],
  outdir: "dist",
  naming: "[name]-[hash].[ext]",
  minify: true,
  target: "browser",
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [tailwind],
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

const js = result.outputs.find((o) => o.path.endsWith(".js"));
const css = result.outputs.find((o) => o.path.endsWith(".css"));
if (!js) {
  console.error("build produced no JS bundle");
  process.exit(1);
}

const template = await readFile("client/index.html", "utf8");
const html = template.replace(
  '<script src="./src/main.tsx" type="module"></script>',
  [
    css ? `<link rel="stylesheet" href="/${basename(css.path)}" />` : "",
    `<script src="/${basename(js.path)}" type="module"></script>`,
  ]
    .filter(Boolean)
    .join("\n    "),
);
if (html === template) {
  console.error("client/index.html: dev script tag not found to replace");
  process.exit(1);
}
await writeFile("dist/index.html", html);
await cp("client/public", "dist", { recursive: true });

for (const out of result.outputs) {
  console.log(`${out.path}  ${(out.size / 1024).toFixed(0)} KB`);
}
console.log("build ok -> dist/");
