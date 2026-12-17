// Assemble a clean, deploy-only directory (dist/) for Cloudflare Workers assets.
// Includes only files the static site needs at runtime.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const DIST = resolve(ROOT, "dist");

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });

const files = [
  "index.html",
  "about.html",
  "contact.html",
  "privacy.html",
  "terms.html",
  "disclaimer.html",
  "data/destinations.json",
  "data/destinations-telangana.json",
  "data/seed.json",
  "data/seed-telangana.json",
  "data/districts.geojson",
  "data/districts-telangana.geojson",
  "data/ap-outline.geojson",
  "data/telangana-outline.geojson",
];

for (const rel of files) {
  cpSync(resolve(ROOT, rel), resolve(DIST, rel));
}

for (const dir of ["src", "vendor", "assets"]) {
  cpSync(resolve(ROOT, dir), resolve(DIST, dir), { recursive: true });
}

function walk(dir) {
  let count = 0;
  let bytes = 0;
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      const sub = walk(full);
      count += sub.count;
      bytes += sub.bytes;
    } else {
      count++;
      bytes += st.size;
    }
  }
  return { count, bytes };
}

if (!existsSync(resolve(DIST, "index.html"))) throw new Error("dist build failed");
const { count, bytes } = walk(DIST);
console.log(`dist ready: ${count} files, ${(bytes / 1048576).toFixed(1)} MB`);
