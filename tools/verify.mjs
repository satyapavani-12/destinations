// QC report for the enriched dataset.
//   node tools/verify.mjs            # summary + issue lists
//   node tools/verify.mjs --verbose  # every place, one line each
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const VERBOSE = process.argv.includes("--verbose");

const load = async (path) => JSON.parse(await readFile(resolve(ROOT, path), "utf8"));

function distanceKm([lon1, lat1], [lon2, lat2]) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

const data = await load("data/destinations.json");
const geo = await load("data/districts.geojson");
const featureById = new Map(geo.features.map((f) => [f.properties.id, f]));

const places = [];
for (const district of data.districts) {
  const feature = featureById.get(district.id);
  for (const place of district.places) {
    places.push({ ...place, districtName: district.name, feature, districtLabel: district.label });
  }
}

const approx = places.filter((p) => p.precision !== "exact");
const noPhoto = places.filter((p) => !p.photo);
const noBlurb = places.filter((p) => !p.blurb);
const noTe = places.filter((p) => !p.nameTe);
const outside = places.filter((p) => p.feature && p.precision === "exact" && !p.inPolygon);
const noCredit = places.filter((p) => p.photo && !p.photo.credit);

// duplicate coordinate detection (~100 m grid)
const buckets = new Map();
for (const place of places) {
  if (!place.coords) continue;
  const key = place.coords.map((n) => n.toFixed(3)).join(",");
  const list = buckets.get(key) ?? [];
  list.push(place);
  buckets.set(key, list);
}
const duplicates = [...buckets.values()].filter((list) => list.length > 1);

const categoryCounts = {};
for (const place of places) categoryCounts[place.category] = (categoryCounts[place.category] ?? 0) + 1;

const pct = (n) => `${((n / places.length) * 100).toFixed(0)}%`;

console.log("Andhra Pradesh 3D Explorer — data QC");
console.log("=".repeat(46));
console.log(`generated         ${data.generatedAt}`);
console.log(`districts         ${data.districts.length} (${data.districts.filter((d) => d.hasPolygon).length} with polygon)`);
console.log(`places            ${places.length}`);
console.log(`exact coords      ${places.length - approx.length} (${pct(places.length - approx.length)})`);
console.log(`inside district   ${places.filter((p) => p.inPolygon).length} (${pct(places.filter((p) => p.inPolygon).length)})`);
console.log(`photos            ${places.length - noPhoto.length} (${pct(places.length - noPhoto.length)})`);
console.log(`blurbs            ${places.length - noBlurb.length} (${pct(places.length - noBlurb.length)})`);
console.log(`telugu names      ${places.length - noTe.length} (${pct(places.length - noTe.length)})`);
console.log(`photos w/o credit ${noCredit.length}`);
console.log("");
console.log("categories");
for (const [category, count] of Object.entries(categoryCounts).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${category.padEnd(12)} ${count}`);
}

function section(title, list, formatter) {
  console.log("");
  console.log(`${title} (${list.length})`);
  if (!list.length) {
    console.log("  —");
    return;
  }
  for (const item of list) console.log("  " + formatter(item));
}

section("approximate coordinates (district centre fallback)", approx, (p) =>
  `${p.districtName.padEnd(26)} ${p.name} [${p.id}]`,
);
section("photos missing", noPhoto, (p) => `${p.districtName.padEnd(26)} ${p.name}`);
section("blurbs missing", noBlurb, (p) => `${p.districtName.padEnd(26)} ${p.name}`);
section("telugu missing", noTe, (p) => `${p.districtName.padEnd(26)} ${p.name}`);
section("exact coords outside own district polygon", outside, (p) => {
  const fromLabel = p.districtLabel
    ? `${distanceKm(p.coords, p.districtLabel).toFixed(1)} km from district label`
    : "";
  return `${p.districtName.padEnd(26)} ${p.name.padEnd(34)} ${fromLabel}`;
});
section("duplicate coordinates (~100 m grid)", duplicates, (list) =>
  `${list[0].districtName}: ${list.map((p) => p.name).join(" / ")}`,
);

if (VERBOSE) {
  console.log("");
  console.log("all places");
  for (const place of places) {
    const flags = [
      place.precision !== "exact" ? "APPROX" : "",
      place.photo ? "img" : "no-img",
      place.blurb ? "txt" : "no-txt",
      place.nameTe ? "te" : "no-te",
      place.feature && place.precision === "exact" && !place.inPolygon ? "OUTSIDE" : "",
    ]
      .filter(Boolean)
      .join(" ");
    console.log(`${place.districtName.padEnd(26)} ${place.name.padEnd(40)} ${flags}`);
  }
}
