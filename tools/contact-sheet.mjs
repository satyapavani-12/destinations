// Builds a visual contact sheet of every downloaded photo so bad matches can be
// spotted at a glance:  node tools/contact-sheet.mjs  →  data/contact-sheet.html
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const data = JSON.parse(await readFile(resolve(ROOT, "data/destinations.json"), "utf8"));

const rows = [];
for (const district of data.districts) {
  for (const place of district.places) {
    if (!place.photo) continue;
    rows.push({ place, district });
  }
}

const cards = rows
  .map(
    ({ place, district }) => `
    <figure>
      <img src="${place.photo.src}" alt="" loading="lazy" />
      <figcaption>
        <strong>${place.name}</strong><br />
        <span>${district.name}</span><br />
        <em>${place.photo.source ?? "?"}</em><br />
        <small>${(place.photo.credit ?? "").slice(0, 80)}</small>
      </figcaption>
    </figure>`,
  )
  .join("\n");

const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>Photo QC — ${rows.length} images</title>
<style>
  body { margin: 0; padding: 16px; background: #0b1116; color: #eee; font: 13px/1.4 system-ui, sans-serif; }
  h1 { font-size: 18px; margin: 0 0 14px; }
  .grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px; }
  figure { margin: 0; background: #131b22; border-radius: 8px; overflow: hidden; }
  img { width: 100%; height: 150px; object-fit: cover; display: block; background: #223; }
  figcaption { padding: 8px 9px 10px; font-size: 11px; line-height: 1.45; }
  figcaption strong { font-size: 12px; }
  figcaption span, figcaption em, figcaption small { color: #93a3ad; font-style: normal; }
</style></head>
<body>
  <h1>${rows.length} photos · ${rows.filter(({ place }) => place.photo.source?.startsWith("openverse")).length} from Openverse</h1>
  <div class="grid">${cards}</div>
</body></html>`;

await writeFile(resolve(ROOT, "contact-sheet.html"), html, "utf8");
console.log(`wrote contact-sheet.html with ${rows.length} photos`);
