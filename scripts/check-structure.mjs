#!/usr/bin/env node
/**
 * Lightweight structural guardrails for Clinical Dashboard.
 * Enforces the module boundaries and hygiene invariants established during
 * the structural refactor:
 *   1. Zero circular dependencies across client/src, src, and shared.
 *   2. No direct localStorage access outside storage.ts and diagnostics.ts.
 *   3. No client imports reaching into server code (src/ or server.ts).
 *   4. Lower layers (client/src/lib, client/src/evidence) never import
 *      from higher layers (client/src/app, client/src/features).
 */
import fs from "node:fs";
import path from "node:path";

const roots = ["client/src", "src", "shared"];
const exts = [".ts", ".tsx", ".js", ".jsx"];
const localStorageAllowlist = new Set([
  "client/src/storage.ts",
  "client/src/github/diagnostics.ts",
]);

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
      out.push(p);
    }
  }
  return out;
}

function resolveImport(from, spec) {
  let base;
  if (spec.startsWith("@/")) base = path.posix.join("client/src", spec.slice(2));
  else if (spec.startsWith(".")) {
    base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  } else {
    return null;
  }
  for (const candidate of [
    base,
    ...exts.map((ext) => base + ext),
    ...exts.map((ext) => path.posix.join(base, `index${ext}`)),
  ]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

const files = roots.flatMap((r) => walk(r));
const graph = new Map();
const errors = [];

const importRe =
  /(?:import|export)\s+(?:type\s+)?(?:[^"']*?\s+from\s+)?["']([^"']+)["']/g;

for (const file of files) {
  const src = fs.readFileSync(file, "utf8");
  const deps = new Set();

  // Check 2: direct localStorage usage in client/src
  if (
    file.startsWith("client/src/") &&
    !localStorageAllowlist.has(file) &&
    /\blocalStorage\s*\./.test(src)
  ) {
    errors.push(`Direct localStorage access in ${file} (use storage.ts helpers)`);
  }

  let match;
  importRe.lastIndex = 0;
  while ((match = importRe.exec(src))) {
    const target = resolveImport(file, match[1]);
    if (!target || target === file) continue;
    deps.add(target);

    // Check 3: client must not import server code
    if (
      file.startsWith("client/src/") &&
      (target.startsWith("src/") || target === "server.ts")
    ) {
      errors.push(`Client file ${file} imports server module ${target}`);
    }

    // Check 4: lower layers must not import from app/ or features/
    if (
      (file.startsWith("client/src/lib/") || file.startsWith("client/src/evidence/")) &&
      (target.startsWith("client/src/app/") || target.startsWith("client/src/features/"))
    ) {
      errors.push(`Lower-layer module ${file} imports higher-layer module ${target}`);
    }
  }
  graph.set(file, [...deps]);
}

// Check 1: circular dependencies
const visiting = new Set();
const visited = new Set();
const stack = [];
const cycles = [];

function dfs(node) {
  visiting.add(node);
  stack.push(node);
  for (const dep of graph.get(node) ?? []) {
    if (visiting.has(dep)) {
      cycles.push([...stack.slice(stack.indexOf(dep)), dep]);
    } else if (!visited.has(dep) && graph.has(dep)) {
      dfs(dep);
    }
  }
  stack.pop();
  visiting.delete(node);
  visited.add(node);
}

for (const file of files) {
  if (!visited.has(file)) dfs(file);
}

if (cycles.length > 0) {
  for (const cycle of cycles) {
    errors.push(`Circular dependency: ${cycle.join(" -> ")}`);
  }
}

if (errors.length > 0) {
  console.error(`Structure check failed (${errors.length} issue(s)):`);
  for (const err of errors) console.error(`  - ${err}`);
  process.exit(1);
}

console.log(`Structure check passed (${files.length} files, 0 cycles, 0 boundary violations).`);
