// Build district polygons from the OSM-derived 2022 shapefile.
// Usage:
//   node tools/districts.mjs                 # Andhra Pradesh (default)
//   node tools/districts.mjs --state=telangana
// Outputs (AP):   data/districts.geojson, data/ap-outline.geojson, data/district-groups.json
// Outputs (TS):   data/districts-telangana.geojson, data/telangana-outline.geojson, data/district-groups-telangana.json
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, value = "true"] = arg.replace(/^--/, "").split("=");
    return [key, value];
  }),
);
const STATE = args.state ?? "ap";
const IS_TS = STATE === "telangana";

const RAW = resolve(ROOT, `data/raw/${IS_TS ? "tg2022" : "ap2022"}`);
const BASE = IS_TS
  ? "https://raw.githubusercontent.com/arjunaraoc/indiagisdata/master/tg-districts-2022/layers/tg-dist-2022"
  : "https://raw.githubusercontent.com/arjunaraoc/indiagisdata/master/apdistrict-2022/apdistrict2022";
const MAPSHAPER = "0.6.102";
const SIMPLIFY = "8%";
const SHP_NAME = IS_TS ? "tg-dist-2022.shp" : "apdistrict2022.shp";

// locations.txt group -> OSM 2022 district polygon
const ALIASES = IS_TS
  ? {
      "ranga-reddy": "Rangareddy",
      "jayashankar-bhupalpally": "Jayashankar Bhupalapally",
    }
  : {
      "alluri-sitarama-raju": "Alluri Sitharama Raju",
      "dr-b-r-ambedkar-konaseema": "Konaseema",
      "spsr-nellore": "Sri Potti Sriramulu Nellore",
      "ysr-kadapa": "YSR",
      anantapuramu: "Ananthapuramu",
      anakapalle: "Anakapalli",
    };

// Groups in locations.txt that have no official 2022 district polygon.
const EXTRA_GROUPS = IS_TS
  ? {}
  : {
      markapuram: { nameTe: "మార్కాపురం", parent: "prakasam" },
      polavaram: { nameTe: "పోలవరం", parent: "eluru" },
    };

// The shapefile's name_te is occasionally an abbreviation (Konaseema, YSR), so
// overwrite it with the official form used by the AP government.
const TE_FIX = {
  "dr-b-r-ambedkar-konaseema": "డాక్టర్ బి.ఆర్. అంబేద్కర్ కోనసీమ",
  "ysr-kadapa": "వైఎస్ఆర్ కడప",
  ntr: "ఎన్టీఆర్",
};

async function download() {
  await mkdir(RAW, { recursive: true });
  const shpBase = SHP_NAME.replace(/\.shp$/, "");
  for (const ext of [".shp", ".shx", ".dbf", ".prj", ".cpg"]) {
    const file = resolve(RAW, `${shpBase}${ext}`);
    if (existsSync(file)) continue;
    const response = await fetch(BASE + ext);
    if (!response.ok) throw new Error(`download failed ${ext}: ${response.status}`);
    await writeFile(file, Buffer.from(await response.arrayBuffer()));
    console.log(`downloaded ${shpBase}${ext}`);
  }
}

function runMapshaper(args) {
  execFileSync("npx", ["--yes", `mapshaper@${MAPSHAPER}`, ...args], {
    cwd: ROOT,
    stdio: ["ignore", "ignore", "pipe"],
    shell: process.platform === "win32",
  });
}

// --- simplified polylabel (point of inaccessibility) -----------------------
function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function insidePolygon(x, y, rings) {
  if (!rings.length || !pointInRing(x, y, rings[0])) return false;
  for (let i = 1; i < rings.length; i++) if (pointInRing(x, y, rings[i])) return false;
  return true;
}

function segmentDistanceSq(px, py, ax, ay, bx, by) {
  let x = ax;
  let y = ay;
  let dx = bx - ax;
  let dy = by - ay;
  if (dx !== 0 || dy !== 0) {
    const t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy);
    if (t > 1) {
      x = bx;
      y = by;
    } else if (t > 0) {
      x += dx * t;
      y += dy * t;
    }
  }
  dx = px - x;
  dy = py - y;
  return dx * dx + dy * dy;
}

function signedArea(ring) {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
  }
  return sum / 2;
}

function ringbbox(ring) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of ring) {
    if (x < box[0]) box[0] = x;
    if (y < box[1]) box[1] = y;
    if (x > box[2]) box[2] = x;
    if (y > box[3]) box[3] = y;
  }
  return box;
}

function cellDistances(x, y, ring) {
  let min = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const d = segmentDistanceSq(x, y, ring[j][0], ring[j][1], ring[i][0], ring[i][1]);
    if (d < min) min = d;
  }
  return Math.sqrt(min);
}

function polylabel(rings, bbox, precision = 0.002) {
  let best = null;
  let queue = [];

  const push = (x, y, h) => {
    const d = insidePolygon(x, y, rings) ? cellDistances(x, y, rings[0]) : 0;
    const cell = { x, y, h, d, max: d + h * Math.SQRT2 };
    queue.push(cell);
    if (!best || d > best.d) best = cell;
  };

  const [minX, minY, maxX, maxY] = bbox;
  const size = Math.min(maxX - minX, maxY - minY);
  if (!(size > 0)) return [(minX + maxX) / 2, (minY + maxY) / 2];

  let h = size / 2;
  for (let x = minX; x < maxX; x += size) {
    for (let y = minY; y < maxY; y += size) push(x + h, y + h, h);
  }

  while (queue.length) {
    if (best && best.d > 0) {
      // cheap prune: keep only cells that could beat the best
      queue = queue.filter((c) => c.max > best.d);
      if (!queue.length) break;
    }
    let index = 0;
    for (let i = 1; i < queue.length; i++) if (queue[i].max > queue[index].max) index = i;
    const cell = queue.splice(index, 1)[0];
    if (cell.d > best.d) best = cell;
    if (cell.max - best.d <= precision) continue;
    h = cell.h / 2;
    push(cell.x - h, cell.y - h, h);
    push(cell.x + h, cell.y - h, h);
    push(cell.x - h, cell.y + h, h);
    push(cell.x + h, cell.y + h, h);
  }

  return [best.x, best.y];
}

// --- geometry helpers ------------------------------------------------------
function polygonsOf(geometry) {
  // returns array of polygons, each array of rings [[ [x,y], ... ], ...]
  const { type, coordinates } = geometry;
  if (type === "Polygon") return [coordinates];
  if (type === "MultiPolygon") return coordinates;
  return [];
}

function districtLabelPoint(geometry) {
  const polygons = polygonsOf(geometry);
  if (!polygons.length) return null;
  let best = null;
  for (const polygon of polygons) {
    const rings = [...polygon].sort(
      (a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)),
    );
    const outer = rings[0];
    if (!outer || outer.length < 4) continue;
    const bbox = ringbbox(outer);
    const point = polylabel([...rings], bbox);
    const dist = insidePolygon(point[0], point[1], [outer]) ? cellDistances(point[0], point[1], outer) : 0;
    if (!best || dist > best.dist) best = { point, dist, ring: outer };
  }
  return best;
}

const round = (value) => Math.round(value * 1e5) / 1e5;

// mapshaper -dissolve emits a GeometryCollection (or a Feature/FeatureCollection
// depending on version); normalise it to a single Polygon/MultiPolygon.
function stateOutline(doc) {
  const collect = [];
  const add = (geometry) => {
    if (!geometry) return;
    if (geometry.type === "Polygon") collect.push(geometry.coordinates);
    else if (geometry.type === "MultiPolygon") collect.push(...geometry.coordinates);
    else if (geometry.type === "GeometryCollection") geometry.geometries.forEach(add);
  };

  if (doc.type === "GeometryCollection") doc.geometries.forEach(add);
  else if (doc.type === "FeatureCollection") doc.features.forEach((f) => add(f.geometry));
  else if (doc.type === "Feature") add(doc.geometry);
  else add(doc);

  return collect.length === 1
    ? { type: "Polygon", coordinates: collect[0] }
    : { type: "MultiPolygon", coordinates: collect };
}

function tidyRings(geometry) {
  const polygons = polygonsOf(geometry)
    .map((polygon) =>
      polygon
        .map((ring) => {
          const cleaned = [];
          for (const [x, y] of ring) {
            const point = [round(x), round(y)];
            const prev = cleaned[cleaned.length - 1];
            if (!prev || prev[0] !== point[0] || prev[1] !== point[1]) cleaned.push(point);
          }
          if (cleaned.length > 1) {
            const first = cleaned[0];
            const last = cleaned[cleaned.length - 1];
            if (first[0] === last[0] && first[1] === last[1]) cleaned.pop();
          }
          return cleaned;
        })
        .filter((ring) => ring.length >= 4),
    )
    .filter((polygon) => polygon.length > 0);

  return polygons.length === 1
    ? { type: "Polygon", coordinates: polygons[0] }
    : { type: "MultiPolygon", coordinates: polygons };
}

async function main() {
  await download();

  const shp = resolve(RAW, SHP_NAME);
  const full = resolve(RAW, `${IS_TS ? "tg-districts-raw" : "ap-districts-raw"}.geojson`);
  console.log("converting shapefile -> geojson (mapshaper)…");
  runMapshaper([
    shp,
    "-filter-fields",
    "name,name_te",
    "-simplify",
    "visvalingam",
    SIMPLIFY,
    "keep-shapes",
    "-clean",
    "-o",
    full,
    "format=geojson",
    "precision=0.00001",
  ]);

  const outlinePath = resolve(RAW, `${IS_TS ? "tg-outline-raw" : "ap-outline-raw"}.geojson`);
  runMapshaper([full, "-dissolve", "-o", outlinePath, "format=geojson", "precision=0.0001"]);

  const districts = JSON.parse(await readFile(full, "utf8"));
  const outline = JSON.parse(await readFile(outlinePath, "utf8"));
  const seed = JSON.parse(
    await readFile(resolve(ROOT, `data/seed${IS_TS ? "-telangana" : ""}.json`), "utf8"),
  );

  const byName = new Map(
    districts.features.map((feature) => [feature.properties.name, feature]),
  );

  const features = [];
  const groups = [];
  const unmatched = [];

  for (const group of seed.districts) {
    const polygonName = ALIASES[group.id] ?? group.name;
    const feature = byName.get(polygonName);
    const extra = EXTRA_GROUPS[group.id];
    const nameTe =
      TE_FIX[group.id] ?? feature?.properties.name_te ?? extra?.nameTe ?? null;

    groups.push({
      id: group.id,
      index: group.index,
      name: group.name,
      nameTe,
      count: group.count,
      polygonId: feature ? group.id : null,
      parentId: feature ? null : (extra?.parent ?? null),
    });

    if (!feature) {
      unmatched.push(`${group.name} (no 2022 polygon)`);
      continue;
    }

    const label = districtLabelPoint(feature.geometry);
    const geometry = tidyRings(feature.geometry);
    features.push({
      type: "Feature",
      properties: {
        id: group.id,
        name: group.name,
        nameTe,
        count: group.count,
        label: label ? [round(label.point[0]), round(label.point[1])] : null,
      },
      geometry,
    });
  }

  const missingPolygons = features.length;
  features.sort((a, b) => a.properties.id.localeCompare(b.properties.id));

  const districtsOut = IS_TS
    ? resolve(ROOT, "data/districts-telangana.geojson")
    : resolve(ROOT, "data/districts.geojson");
  const outlineOut = IS_TS
    ? resolve(ROOT, "data/telangana-outline.geojson")
    : resolve(ROOT, "data/ap-outline.geojson");
  const groupsOut = IS_TS
    ? resolve(ROOT, "data/district-groups-telangana.json")
    : resolve(ROOT, "data/district-groups.json");

  await writeFile(
    districtsOut,
    JSON.stringify({ type: "FeatureCollection", features }) + "\n",
    "utf8",
  );
  await writeFile(
    outlineOut,
    JSON.stringify(stateOutline(outline)) + "\n",
    "utf8",
  );
  await writeFile(
    groupsOut,
    JSON.stringify({ generatedAt: new Date().toISOString(), groups }, null, 2) + "\n",
    "utf8",
  );

  const sizeOf = (path) =>
    existsSync(path) ? `${(statSync(path).size / 1024).toFixed(0)} KB` : "?";
  console.log(
    `wrote ${features.length} district polygons (${sizeOf(districtsOut)})`,
  );
  console.log(`groups: ${groups.length}, with polygon: ${groups.filter((g) => g.polygonId).length}`);
  for (const name of unmatched) console.warn("WARN " + name);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
