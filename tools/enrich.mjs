// Enrich seed destinations with coordinates, photos, blurbs and Telugu names.
//
// Wikimedia rate-limits this network to roughly a dozen requests per 30 s, so the
// pipeline is bulk-first:
//   bulk     1 Wikidata SPARQL query -> coordinates + Telugu labels + Commons
//            images + enwiki titles + descriptions for ~24k AP items
//   rest     paced Wikipedia REST summaries for the matched articles (blurbs)
//   discover paced REST search for places bulk matching missed
//   nominatim OSM fallback for whatever is still missing
//   photo    Commons P18 files downloaded via Special:FilePath (no API quota),
//            Openverse as a secondary source, credits batched afterwards
//   te       bulk Telugu labels, transliteration for the rest
//   assemble writes data/destinations.json
//
//   node tools/enrich.mjs                  # everything (resumable)
//   node tools/enrich.mjs --stage=bulk
//   node tools/enrich.mjs --limit=20
//
// Outputs: data/destinations.json, data/raw/*.json, assets/photos/*
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PHOTO_DIR = resolve(ROOT, "assets/photos");
const UA = "AP3DExplorerBuild/0.2 (personal offline travel-map project)";

// ---- state selection ----------------------------------------------------
const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, value = "true"] = arg.replace(/^--/, "").split("=");
    return [key, value];
  }),
);
const LIMIT = args.limit ? Number(args.limit) : Infinity;
const ONLY_STAGE = args.stage && args.stage !== "all" ? args.stage : null;
const wants = (stage) => !ONLY_STAGE || ONLY_STAGE === stage;

const STATE = (args.state ?? "ap").toLowerCase();
const IS_TS = STATE === "telangana";
const STATE_NAME = IS_TS ? "Telangana" : "Andhra Pradesh";
const STATE_CODE = IS_TS ? "telangana" : "ap";

// Wikidata Q ID for the state (used in the bulk SPARQL P131+ query)
const STATE_QID = IS_TS ? "Q677037" : "Q1159";

// State bounding box (minLon, minLat, maxLon, maxLat)
const STATE_BBOX = IS_TS ? [77.5, 15.5, 81.5, 20.0] : [76.5, 12.5, 85.5, 20.0];

const BULK_PATH = resolve(ROOT, `data/raw/wikidata-${STATE_CODE}.json`);
const CACHE_PATH = resolve(ROOT, `data/raw/enrich-cache-${STATE_CODE}.json`);
const OUT_PATH = resolve(ROOT, `data/destinations-${IS_TS ? "telangana" : ""}.json`);
const DISTRICTS_PATH = resolve(ROOT, `data/districts-${IS_TS ? "telangana" : ""}.geojson`);
const OUTLINE_PATH = resolve(ROOT, `data/${IS_TS ? "telangana-outline" : "ap-outline"}.geojson`);
const GROUPS_PATH = resolve(ROOT, `data/district-groups-${IS_TS ? "telangana" : ""}.json`);
const SEED_PATH = resolve(ROOT, `data/seed-${IS_TS ? "telangana" : ""}.json`);

// ---------------------------------------------------------------- utilities
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const chunk = (array, size) => {
  const out = [];
  for (let i = 0; i < array.length; i += size) out.push(array.slice(i, i + size));
  return out;
};

const normalize = (value) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

function similarityNorm(na, nb) {
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const at = new Set(na.split(" "));
  const bt = new Set(nb.split(" "));
  if (at.has("district") || bt.has("district")) return 0.2;
  let shared = 0;
  for (const token of at) if (bt.has(token)) shared++;
  const jaccard = shared / (at.size + bt.size - shared);
  const containment = na.includes(nb) || nb.includes(na) ? 0.35 : 0;
  return Math.min(0.99, jaccard * 0.7 + containment);
}

function similarity(a, b) {
  return similarityNorm(normalize(a), normalize(b));
}

const inBbox = ([lon, lat]) =>
  lon >= STATE_BBOX[0] && lon <= STATE_BBOX[2] && lat >= STATE_BBOX[1] && lat <= STATE_BBOX[3];

function pointInGeometry(point, geometry) {
  const [x, y] = point;
  const polygons =
    geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;

  const inRing = (ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };

  for (const polygon of polygons) {
    if (!inRing(polygon[0])) continue;
    let inHole = false;
    for (let i = 1; i < polygon.length; i++) if (inRing(polygon[i])) inHole = true;
    if (!inHole) return true;
  }
  return false;
}

const stripHtml = (value) =>
  String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// --------------------------------------------------------------- classifier
const CATEGORY_RULES = [
  ["beach", /\b(beach|shore|coast|sea|bay|lighthouse)\b/i],
  ["waterfall", /\b(waterfall|cascade|falls|theertham)\b/i],
  ["temple", /\b(temple|swamy|swami|ammavaru|devi|peetham|matha|shrine|church|dargah|stupa|buddhist|iskcon|gudi)\b/i],
  ["fort", /\b(fort|buruju|kota|qila|palace|durg)\b/i],
  ["cave", /\b(cave|caves|guhalu)\b/i],
  ["wildlife", /\b(sanctuary|wildlife|national park|tiger reserve|biosphere|zoo|zoological|bird)\b/i],
  ["hill", /\b(hills|hill|valley|view ?point|viewpoint|peak|konda|ghat)\b/i],
  ["lake", /\b(lake|tank|reservoir|dam|barrage|backwater|river|weir)\b/i],
  ["museum", /\b(museum|gallery|science centre|science center|memorial|planetarium)\b/i],
  ["craft", /\b(toys|saree|sarees|khadi|brassware|handloom|craft|crochet|carpet|veena|bommala|cluster)\b/i],
];

function classify(name, blurb = "") {
  const text = `${name} ${blurb}`;
  for (const [category, pattern] of CATEGORY_RULES) if (pattern.test(text)) return category;
  return "other";
}

// --------------------------------------------------------------- persistence
async function loadJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return fallback;
  }
}

async function saveJson(path, value) {
  await writeFile(path, JSON.stringify(value, null, 2) + "\n", "utf8");
}

// --------------------------------------------------------------- pacing
const WIKI_WINDOW_MS = 30000;
const WIKI_BUCKET = 11; // observed allowance is ~12 requests / 30 s
let wikiStamps = [];
let cooldownUntil = 0;
let requestCount = 0;

async function paceWiki() {
  for (;;) {
    const now = Date.now();
    wikiStamps = wikiStamps.filter((stamp) => now - stamp < WIKI_WINDOW_MS);
    if (now < cooldownUntil) {
      await sleep(Math.min(2000, cooldownUntil - now));
      continue;
    }
    if (wikiStamps.length < WIKI_BUCKET) {
      wikiStamps.push(now);
      requestCount++;
      return;
    }
    await sleep(1000);
  }
}

async function wikiJson(url, { retries = 4 } = {}) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    await paceWiki();
    let response;
    try {
      response = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "application/json" },
      });
    } catch (error) {
      if (attempt === retries) throw error;
      await sleep(2500 * (attempt + 1));
      continue;
    }

    if (response.status === 429) {
      const retryAfter = Number(response.headers.get("retry-after")) || 30;
      cooldownUntil = Date.now() + retryAfter * 1000;
      console.warn(`  429 → cooldown ${retryAfter}s`);
      continue;
    }
    if (response.status >= 500) {
      const retryAfter = Number(response.headers.get("retry-after")) || 5;
      cooldownUntil = Date.now() + retryAfter * 1000;
      console.warn(`  ${response.status} → cooldown ${retryAfter}s`);
      continue;
    }
    if (!response.ok) return null;
    try {
      return await response.json();
    } catch {
      await sleep(3000);
    }
  }
  return null;
}

let nominatimAt = 0;
async function nominatimJson(url) {
  const wait = Math.max(0, nominatimAt + 1300 - Date.now());
  if (wait > 0) await sleep(wait);
  nominatimAt = Date.now();
  requestCount++;
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": UA, "Accept-Language": "en" },
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

// --------------------------------------------------------------- aliases
// Destination names in locations.txt carry suffixes ("Temple", "View Point", …)
// that Wikidata labels often drop, and a few names use local spellings.
const ALIAS_STRIP = [
  /\bview ?points?\b/gi, /\bwater ?falls?\b/gi, /\bwater ?cascades?\b/gi, /\bhill station\b/gi,
  /\beco ?tourism (area|trail)\b/gi, /\bnature camp\b/gi, /\bforest treks\b/gi,
  /\bzoological park\b/gi, /\bnational park\b/gi, /\bwildlife sanctuary\b/gi,
  /\bbiosphere reserve\b/gi, /\btiger reserve\b/gi, /\bbackwaters\b/gi,
  /\breservoir\b/gi, /\bbarrage\b/gi, /\bdargah\b/gi, /\bshrine\b/gi,
  /\bhandloom village\b/gi, /\bcraft cluster\b/gi, /\bcrochet cluster\b/gi,
  /\bmining site\b/gi, /\bbuddhist (site|stupa)\b/gi, /\brock garden\b/gi,
  /\bfort\b/gi, /\bbeach\b/gi, /\btemple\b/gi, /\bswamy\b/gi, /\bswami\b/gi,
  /\bmuseum\b/gi, /\bpark\b/gi, /\bsarees?\b/gi, /\bveena\b/gi, /\btoys\b/gi,
];

// Explicit search labels for places whose name differs from the article title.
const SEARCH_ALIASES = {
  "rk-beach": ["Ramakrishna Beach"],
  papikondalu: ["Papi Hills"],
  "ethipothala-waterfalls": ["Ethipothala Falls"],
  "kolleru-lake": ["Kolleru Lake"],
  "iskcon-temple": ["ISKCON Temple Rajahmundry"],
  "japali-theertham": ["Japali Tirtham", "Japali Theertham"],
  "gudisa-hill-station": ["Gudisa"],
  "timmamma-marrimanu": ["Timmamma Marrimanu"],
  "ameen-peer-dargah": ["Ameen Peer Dargah"],
  "brahmamgari-matam": ["Brahmamgari Matham", "Bramhamgari Matham"],
  "sri-venkateswara-zoological-park": ["Sri Venkateswara Zoological Park"],
  "indira-gandhi-zoological-park": ["Indira Gandhi Zoological Park"],
  "nagarjuna-sagar-dam": ["Nagarjuna Sagar Dam"],
  "sullurpet-chengalamma-temple": ["Chengalamma Temple"],
  "pushkar-ghat-and-godavari-riverfront": ["Pushkar Ghat"],
  "gandikota-fort-and-pennar-gorge": ["Gandikota Fort"],
  "nagarjunasagar-srisailam-tiger-reserve": ["Nagarjunsagar-Srisailam Tiger Reserve"],
  "bojjannakonda-lingalakonda": ["Bojjannakonda", "Lingalakonda"],
};

function aliasVariants(place) {
  const variants = new Set([place.name]);
  for (const explicit of SEARCH_ALIASES[place.id] ?? []) variants.add(explicit);
  const stripped = ALIAS_STRIP.reduce((text, pattern) => text.replace(pattern, " "), place.name)
    .replace(/\s+/g, " ")
    .trim();
  if (stripped) variants.add(stripped);
  for (const part of place.name.split(/\s*(?:&|\bthe\b)\s*/i)) {
    const piece = part.trim();
    if (piece.length > 3) variants.add(piece);
  }
  return [...variants].filter(Boolean);
}

function geometryBbox(geometry) {
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (const [x, y] of ring) {
        if (x < box[0]) box[0] = x;
        if (y < box[1]) box[1] = y;
        if (x > box[2]) box[2] = x;
        if (y > box[3]) box[3] = y;
      }
    }
  }
  return box;
}

function nearGeometry(point, geometry, pad = 0.14) {
  const [minX, minY, maxX, maxY] = geometryBbox(geometry);
  const [x, y] = point;
  return x >= minX - pad && x <= maxX + pad && y >= minY - pad && y <= maxY + pad;
}

// --------------------------------------------------------------- stage: bulk
const BULK_QUERY = `
SELECT ?item ?label ?coord ?image ?teLabel ?desc ?enwiki WHERE {
  ?item wdt:P131+ wd:${STATE_QID} ;
        wdt:P625 ?coord ;
        rdfs:label ?label .
  FILTER(lang(?label) = "en")
  OPTIONAL { ?item wdt:P18 ?image }
  OPTIONAL { ?item rdfs:label ?teLabel . FILTER(lang(?teLabel) = "te") }
  OPTIONAL { ?item schema:description ?desc . FILTER(lang(?desc) = "en") }
  OPTIONAL { ?enwiki schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> }
}
`;

function parsePoint(wkt) {
  const match = /Point\(\s*(-?[\d.]+)\s+(-?[\d.]+)\s*\)/.exec(String(wkt));
  return match ? [Number(match[1]), Number(match[2])] : null;
}

async function loadBulkRows() {
  const cached = await loadJson(BULK_PATH, null);
  if (cached) return cached.results.bindings;

  console.log("bulk: querying Wikidata (one request, ~30 s)…");
  await mkdir(resolve(ROOT, "data/raw"), { recursive: true });
  let doc = null;
  for (let attempt = 0; attempt < 3 && !doc; attempt++) {
    try {
      const response = await fetch(
        "https://query.wikidata.org/sparql?format=json&query=" + encodeURIComponent(BULK_QUERY),
        {
          headers: { "User-Agent": UA, Accept: "application/sparql-results+json" },
        },
      );
      if (!response.ok) throw new Error(`SPARQL HTTP ${response.status}`);
      doc = await response.json();
    } catch (error) {
      console.warn(`  bulk attempt ${attempt + 1} failed: ${error.message}`);
      await sleep(4000 * (attempt + 1));
    }
  }
  if (!doc) throw new Error("bulk Wikidata query failed");
  requestCount++;
  await saveJson(BULK_PATH, doc);
  return doc.results.bindings;
}

function buildItemIndex(rows) {
  const items = new Map();
  for (const row of rows) {
    const id = row.item.value.split("/").pop();
    let item = items.get(id);
    if (!item) {
      item = {
        id,
        label: row.label.value,
        norm: normalize(row.label.value),
        coords: parsePoint(row.coord.value),
        te: row.teLabel?.value ?? null,
        desc: row.desc?.value ?? null,
        enwiki: row.enwiki?.value ?? null,
        images: [],
      };
      items.set(id, item);
    }
    if (!item.te && row.teLabel?.value) item.te = row.teLabel.value;
    if (!item.desc && row.desc?.value) item.desc = row.desc.value;
    if (!item.enwiki && row.enwiki?.value) item.enwiki = row.enwiki.value;
    if (row.image?.value) {
      const file = decodeURIComponent(new URL(row.image.value).pathname.split("/").pop() ?? "");
      if (file && !item.images.includes(file)) item.images.push(file);
    }
  }
  return items;
}

function pickItem(norms, candidates, polygon) {
  let best = null;
  for (const item of candidates) {
    if (!item.coords) continue;
    const inside = polygon ? pointInGeometry(item.coords, polygon) : true;
    const near = polygon ? inside || nearGeometry(item.coords, polygon) : true;
    // A same-named place in a different part of the state is the classic
    // failure mode (e.g. Ramatheertham exists in both Vizianagaram and Nandyal).
    if (polygon && !near) continue;

    let score = 0;
    for (const norm of norms) score = Math.max(score, similarityNorm(norm, item.norm));
    if (score < 0.45) continue;
    // "Etikoppaka Toys" must not resolve to "State Bank of India, Etikoppaka branch"
    const haystack = `${item.norm} ${(item.desc ?? "").toLowerCase()}`;
    if (/\b(bank|railway station|bus station|school|college|hospital|police station)\b/.test(haystack)) {
      if (!/\b(station|bank|school|college|hospital)\b/.test(norms[0])) continue;
    }
    if (inside) score += 0.3;
    else if (near) score += 0.08;
    if (item.enwiki) score += 0.05;
    if (/^(village|town|city|mandal|district|census town|neighbourhood)\b/i.test(item.desc ?? "")) {
      score -= 0.03;
    }
    if (!best || score > best.score) best = { item, score };
  }
  return best && best.score >= 0.62 ? best.item : null;
}

// Common words that would otherwise pull in thousands of unrelated items.
const STOP_TOKENS = new Set([
  "temple", "temples", "beach", "fort", "caves", "cave", "waterfalls", "waterfall",
  "falls", "hills", "hill", "valley", "view", "viewpoint", "point", "park", "museum",
  "lake", "tank", "dam", "reservoir", "barrage", "backwaters", "river", "ghat",
  "national", "sanctuary", "wildlife", "reserve", "tiger", "biosphere", "zoo",
  "palace", "garden", "gardens", "cluster", "village", "memorial", "church",
  "devi", "swamy", "swami", "sri", "shri", "sree", "andar", "upper", "lower",
]);

function isUsableImage(file) {
  if (!file) return false;
  if (/\.(svg|gif|tif|tiff|webm|ogv|pdf|djvu)$/i.test(file)) return false;
  if (/logo|icon|map of|diagram|symbol|banner|coat of arms|location|locator|flag/i.test(file)) {
    return false;
  }
  return true;
}

// --------------------------------------------------------------- stage: rest
const wikipediaSummary = async (title) => {
  const url = "https://en.wikipedia.org/api/rest_v1/page/summary/" + encodeURIComponent(title);
  const doc = await wikiJson(url);
  if (!doc || doc.type === "disambiguation") return null;
  return {
    title: doc.title,
    extract: doc.extract ? stripHtml(doc.extract).slice(0, 800) : null,
    coords: doc.coordinates ? [doc.coordinates.lon, doc.coordinates.lat] : null,
    pageImage: doc.thumbnail?.source ?? null,
    description: doc.description ?? null,
    url: doc.content_urls?.desktop?.page ?? null,
  };
};

const wikipediaSearchREST = async (query) => {
  const url =
    "https://en.wikipedia.org/w/rest.php/v1/search/page?limit=4&q=" +
    encodeURIComponent(query);
  const doc = await wikiJson(url);
  return (doc?.pages ?? []).map((page) => ({
    title: page.title,
    description: page.description ?? "",
    snippet: stripHtml(page.excerpt ?? ""),
  }));
};

// --------------------------------------------------------------- stage: photo
function commonsFilePath(file, width = 1280) {
  return (
    "https://commons.wikimedia.org/wiki/Special:FilePath/" +
    encodeURIComponent(file) +
    `?width=${width}`
  );
}

function extensionFor(url, contentType) {
  const type = String(contentType ?? "").toLowerCase();
  if (type.includes("png")) return "png";
  if (type.includes("webp")) return "webp";
  const match = /\.([a-z0-9]+)(?:\?|$)/i.exec(new URL(url).pathname);
  return match ? match[1].toLowerCase() : "jpg";
}

async function downloadPhoto(placeId, url, { retries = 2 } = {}) {
  await mkdir(PHOTO_DIR, { recursive: true });
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(url, { headers: { "User-Agent": UA } });
      if (response.status === 429) {
        await sleep(3000 * (attempt + 1));
        continue;
      }
      if (!response.ok) return null;
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length < 6000) return null;
      const ext = extensionFor(url, response.headers.get("content-type"));
      const file = `${placeId}.${ext}`;
      await writeFile(resolve(PHOTO_DIR, file), buffer);
      return `assets/photos/${file}`;
    } catch (error) {
      if (attempt === retries) return null;
      await sleep(1500);
    }
  }
  return null;
}

async function openverseSearch(query) {
  const url =
    "https://api.openverse.org/v1/images/?page_size=5&license_type=all&q=" +
    encodeURIComponent(query);
  try {
    const response = await fetch(url, { headers: { "User-Agent": UA } });
    if (!response.ok) return null;
    const doc = await response.json();
    const usable = (doc.results ?? []).filter((result) => {
      if (!result.url) return false;
      if (!/^image\//.test(result.filetype ?? "image")) return false;
      return similarity(result.title ?? "", query) >= 0.2;
    });
    return usable[0] ?? null;
  } catch {
    return null;
  }
}

// Normalises a Commons file name for use as a map key: decodes URL encoding,
// replaces underscores with spaces, and trims.
const keyOf = (file) => decodeURIComponent(String(file)).replace(/_/g, " ").trim();

async function commonsCreditBatch(files) {
  const credits = new Map();
  for (const group of chunk([...new Set(files)], 35)) {
    if (!group.length) continue;
    const url =
      "https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*" +
      `&titles=${encodeURIComponent(group.map((file) => `File:${file}`).join("|"))}` +
      "&prop=imageinfo&iiprop=url|extmetadata|size";
    const doc = await wikiJson(url);
    for (const page of Object.values(doc?.query?.pages ?? {})) {
      const info = page.imageinfo?.[0];
      if (!info) continue;
      const meta = info.extmetadata ?? {};
      const credit = [stripHtml(meta.Artist?.value), stripHtml(meta.LicenseShortName?.value)]
        .filter(Boolean)
        .join(", ");
      credits.set(keyOf(page.title.replace(/^File:/, "")), {
        credit,
        license: stripHtml(meta.LicenseShortName?.value) || null,
        page: meta.DescriptionUrl?.value ?? null,
      });
    }
  }
  return credits;
}

// --------------------------------------------------------------- stage: telugu
async function transliterate(name) {
  const url =
    "https://inputtools.google.com/request?text=" +
    encodeURIComponent(name) +
    "&itc=te-t-i0-und&num=1";
  try {
    const response = await fetch(url, { headers: { "User-Agent": UA } });
    const parsed = JSON.parse(await response.text());
    const candidate = parsed?.[1]?.[0]?.[1]?.[0];
    return candidate && /[\u0C00-\u0C7F]/.test(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

// --------------------------------------------------------------- helpers
// Groups in locations.txt that are proposed districts and therefore have no
// 2022 boundary; their unmatched places fall back to the district HQ.
const DISTRICT_HQ = {
  markapuram: [79.2718, 15.7385],
  polavaram: [81.6426, 17.2473],
};

function meanCoords(places) {
  const withCoords = places.filter((place) => Array.isArray(place.coords));
  if (!withCoords.length) return null;
  const sum = withCoords.reduce(
    (acc, place) => [acc[0] + place.coords[0], acc[1] + place.coords[1]],
    [0, 0],
  );
  return [
    Math.round((sum[0] / withCoords.length) * 1e5) / 1e5,
    Math.round((sum[1] / withCoords.length) * 1e5) / 1e5,
  ];
}

// Pins that resolve to the same point stack on top of each other (the eleven
// Nandi shrines around Srisailam, the Bobbili craft cluster, …). Nudge each one
// onto a small deterministic ring so every place stays clickable.
function spreadDuplicates(places) {
  const groups = new Map();
  for (const place of places) {
    if (!place.coords) continue;
    const key = place.coords.map((n) => n.toFixed(5)).join(",");
    const list = groups.get(key) ?? [];
    list.push(place);
    groups.set(key, list);
  }
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.forEach((place, index) => {
      if (index === 0) return;
      const radius = (place.precision === "exact" ? 0.0016 : 0.0042) * (1 + index * 0.28);
      const angle = index * 2.399963; // golden angle, so rings look organic
      place.coords = [
        Math.round((place.coords[0] + Math.cos(angle) * radius) * 1e5) / 1e5,
        Math.round((place.coords[1] + Math.sin(angle) * radius) * 1e5) / 1e5,
      ];
    });
  }
  return places;
}

// --------------------------------------------------------------- main
async function main() {
  const seed = await loadJson(SEED_PATH, null);
  if (!seed) throw new Error(`data/seed-${STATE_CODE}.json missing — run tools/parse.mjs --state=${STATE} first`);

  const { groups = [] } = await loadJson(GROUPS_PATH, { groups: [] });
  const groupById = new Map(groups.map((group) => [group.id, group]));
  const districtsGeo = await loadJson(DISTRICTS_PATH, { features: [] });
  const outline = await loadJson(OUTLINE_PATH, null);
  const featureById = new Map(districtsGeo.features.map((f) => [f.properties.id, f]));

  const cache = await loadJson(CACHE_PATH, { version: 3, places: {} });
  if (cache.version !== 3) cache.places = {};
  cache.version = 3;
  cache.places ??= {};

  const places = [];
  for (const district of seed.districts) {
    for (const place of district.places) {
      const feature = featureById.get(district.id);
      places.push({
        ...place,
        districtName: district.name,
        polygon: feature?.geometry ?? null,
        polygonLabel: feature?.properties.label ?? null,
        group: groupById.get(district.id),
      });
    }
  }
  const work = places.slice(0, Number.isFinite(LIMIT) ? LIMIT : places.length);
  console.log(`processing ${work.length} of ${places.length} places`);

  // ---- bulk
  if (wants("bulk")) {
    const rows = await loadBulkRows();
    const items = buildItemIndex(rows);
    console.log(`bulk: ${items.size} Wikidata items with coordinates`);

    const byLabel = new Map();
    const byToken = new Map();
    for (const item of items.values()) {
      const key = item.norm;
      const list = byLabel.get(key) ?? [];
      list.push(item);
      byLabel.set(key, list);
      for (const token of new Set(key.split(" "))) {
        if (token.length < 4 || STOP_TOKENS.has(token)) continue;
        const bucket = byToken.get(token) ?? [];
        bucket.push(item);
        byToken.set(token, bucket);
      }
    }

    let matched = 0;
    let exact = 0;
    let improved = 0;
    let rejected = 0;
    for (const place of work) {
      const entry = (cache.places[place.id] ??= {});
      const rematch = args.rematch === "true";
      if (entry.item && !rematch) continue;

      const variants = aliasVariants(place);
      const norms = [...new Set([normalize(place.name), ...variants.map(normalize)])];

      const seen = new Set();
      const candidates = [];
      const push = (item) => {
        if (seen.has(item.id)) return;
        seen.add(item.id);
        candidates.push(item);
      };

      for (const norm of norms) for (const item of byLabel.get(norm) ?? []) push(item);
      if (!candidates.length) {
        for (const norm of norms.slice(0, 3)) {
          for (const token of new Set(norm.split(" "))) {
            if (token.length < 4 || STOP_TOKENS.has(token)) continue;
            for (const item of byToken.get(token) ?? []) push(item);
          }
        }
      }

      const item = pickItem(norms, candidates, place.polygon);
      if (item === entry.item) {
        entry.bulkDone = true;
        continue;
      }
      if (item) {
        if (entry.item) improved++;
        entry.item = {
          id: item.id,
          label: item.label,
          te: item.te,
          desc: item.desc,
          enwiki: item.enwiki,
          images: item.images,
        };
        entry.coords = item.coords;
        entry.precision = "exact";
        entry.source = "wikidata";
        entry.bulkDone = true;
        matched++;
        if (norms.includes(normalize(item.label))) exact++;
      } else {
        if (entry.item) rejected++;
        entry.item = null;
        entry.coords = null;
        entry.precision = "approx";
        entry.source = "district";
        entry.bulkDone = true;
      }
      entry.category = classify(place.name, entry.item?.desc ?? "");
    }
    await saveJson(CACHE_PATH, cache);
    console.log(
      `bulk: matched ${matched}/${work.length} (${exact} exact labels` +
        `${improved ? `, ${improved} improved` : ""}${rejected ? `, ${rejected} rejected by district check` : ""})`,
    );
  }

  // ---- rest summaries (blurbs, thumbnails, coordinates)
  if (wants("rest")) {
    const pending = work.filter((place) => {
      const entry = cache.places[place.id];
      return entry?.item?.enwiki && !entry.restDone;
    });
    console.log(`rest: ${pending.length} Wikipedia summaries queued`);
    for (const [index, place] of pending.entries()) {
      const entry = (cache.places[place.id] ??= {});
      const title = entry.item.enwiki.split("/wiki/")[1];
      if (!title) continue;
      const summary = await wikipediaSummary(decodeURIComponent(title));
      if (summary) {
        entry.blurb = entry.blurb ?? summary.extract;
        entry.wikiTitle = summary.title;
        entry.wikiUrl = summary.url;
        if (!entry.coords && summary.coords) {
          entry.coords = summary.coords;
          entry.precision = "exact";
          entry.source = "wikipedia";
        }
        if (!entry.pageImage && summary.pageImage) entry.pageImage = summary.pageImage;
      }
      entry.restDone = true;
      if ((index + 1) % 10 === 0) await saveJson(CACHE_PATH, cache);
      console.log(`  rest [${index + 1}/${pending.length}] ${place.name} → ${entry.blurb ? "blurb" : "none"}`);
    }
    await saveJson(CACHE_PATH, cache);
  }

  // ---- discover coordinates for places bulk missed
  if (wants("discover")) {
    const pending = work.filter((place) => {
      const entry = cache.places[place.id];
      return entry && !entry.item && !entry.coords && !entry.discoverDone;
    });
    console.log(`discover: ${pending.length} places need a lookup`);
    for (const [index, place] of pending.entries()) {
      const entry = (cache.places[place.id] ??= {});
      const results = await wikipediaSearchREST(`${place.name} ${place.districtName} ${STATE_NAME}`);
      const best = results
        .map((result) => ({
          ...result,
          score:
            similarity(result.title, place.name) +
            (new RegExp(STATE_NAME, "i").test(result.description) ? 0.15 : 0),
        }))
        .sort((a, b) => b.score - a.score)[0];

      if (best && best.score >= 0.6) {
        const summary = await wikipediaSummary(best.title);
        if (summary) {
          entry.wikiTitle = summary.title;
          entry.wikiUrl = summary.url;
          entry.blurb = summary.extract;
          entry.pageImage = entry.pageImage ?? summary.pageImage;
          if (summary.coords && inBbox(summary.coords)) {
            entry.coords = summary.coords;
            entry.precision = "exact";
            entry.source = "wikipedia";
          }
          entry.category = classify(place.name, summary.extract ?? "");
        }
      }
      entry.discoverDone = true;
      await saveJson(CACHE_PATH, cache);
      console.log(
        `  discover [${index + 1}/${pending.length}] ${place.name} → ` +
          `${entry.wikiTitle ?? "no article"} ${entry.coords ? "coords ok" : "no coords"}`,
      );
    }
  }

  // ---- nominatim fallback
  if (wants("nominatim")) {
    const pending = work.filter((place) => {
      const entry = cache.places[place.id];
      return entry && !entry.coords && !entry.nominatimDone;
    });
    console.log(`nominatim: ${pending.length} places`);
    for (const [index, place] of pending.entries()) {
      const entry = (cache.places[place.id] ??= {});
      const queries = [
        `${place.name}, ${place.districtName} district, ${STATE_NAME}, India`,
        `${place.name}, ${STATE_NAME}, India`,
      ];
      for (const query of queries) {
        const url =
          "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=3&addressdetails=1" +
          `&q=${encodeURIComponent(query)}`;
        const rows = await nominatimJson(url);
        const hit = (Array.isArray(rows) ? rows : [])
          .map((row) => ({
            coords: [Number(row.lon), Number(row.lat)],
            label: row.display_name,
          }))
          .find(
            (row) =>
              inBbox(row.coords) &&
              new RegExp(STATE_NAME, "i").test(String(row.label ?? "")),
          );
        if (hit) {
          entry.coords = hit.coords;
          entry.precision = "exact";
          entry.source = "nominatim";
          entry.nominatimLabel = hit.label;
          break;
        }
      }
      entry.nominatimDone = true;
      await saveJson(CACHE_PATH, cache);
      console.log(`  nominatim [${index + 1}/${pending.length}] ${place.name} → ${entry.coords ? "ok" : "none"}`);
    }
  }

  // ---- photos
  if (wants("photo")) {
    const candidates = work.filter((place) => {
      const entry = cache.places[place.id];
      return entry && !entry.photo && !entry.photoDone;
    });
    console.log(`photo: ${candidates.length} places to try`);

    const chosenFiles = [];
    for (const [index, place] of candidates.entries()) {
      const entry = (cache.places[place.id] ??= {});
      const p18 = (entry.item?.images ?? []).find((file) => isUsableImage(file));
      let src = null;
      let source = null;
      let fileName = null;

      if (p18) {
        src = await downloadPhoto(place.id, commonsFilePath(p18));
        if (src) {
          source = "commons-p18";
          fileName = p18;
        }
      }

      if (!src) {
        const openverse = await openverseSearch(`${place.name} ${STATE_NAME}`);
        if (openverse?.url) {
          src = await downloadPhoto(place.id, openverse.url);
          if (src) source = `openverse:${openverse.source}`;
        }
      }

      if (!src) {
        const pageImage = entry.pageImage;
        if (pageImage) {
          src = await downloadPhoto(place.id, pageImage);
          if (src) source = "wikipedia-thumb";
        }
      }

      if (src) {
        entry.photo = { src, source, credit: "", page: null, license: null, file: fileName };
        if (fileName) chosenFiles.push(fileName);
      }
      entry.photoDone = true;
      await saveJson(CACHE_PATH, cache);
      await sleep(300); // be gentle with upload.wikimedia.org
      console.log(
        `  photo [${index + 1}/${candidates.length}] ${place.name} → ${src ? source : "none"}`,
      );
    }

    if (chosenFiles.length) {
      console.log(`credits: ${chosenFiles.length} Commons files in ${Math.ceil(chosenFiles.length / 35)} requests`);
      const credits = await commonsCreditBatch(chosenFiles);
      for (const place of work) {
        const entry = cache.places[place.id];
        if (!entry?.photo?.file) continue;
        const credit = credits.get(String(entry.photo.file).replace(/_/g, " ").trim());
        if (credit) {
          entry.photo.credit = credit.credit;
          entry.photo.license = credit.license;
          entry.photo.page = credit.page;
        }
      }
      await saveJson(CACHE_PATH, cache);
    }
  }

  // ---- photo credits (re-runnable: fills in missing author/licence)
  if (wants("credits")) {
    // Build (place, commonsFileName) for every photo lacking a credit.
    // Some photos come from Wikipedia thumbnails (source "wikipedia-thumb")
    // and have no Commons filename in photo.file, but the original pageImage
    // URL often encodes the Commons file name.
    const pending = [];
    for (const place of work) {
      const entry = cache.places[place.id];
      if (!entry?.photo || entry.photo.credit) continue;
      let fileName = entry.photo.file;
      if (!fileName && entry.pageImage) {
        const m = String(entry.pageImage).match(
          /\/commons\/thumb\/[^/]+\/[^/]+\/([^/?]+)/,
        );
        if (m) fileName = decodeURIComponent(m[1]);
      }
      if (fileName) pending.push({ place, fileName });
    }
    console.log(`credits: ${pending.length} photos without credit`);
    if (pending.length) {
      const credits = await commonsCreditBatch(
        pending.map((p) => p.fileName),
      );
      for (const { place, fileName } of pending) {
        const entry = cache.places[place.id];
        const credit = credits.get(keyOf(fileName));
        if (credit) {
          entry.photo.credit = credit.credit;
          entry.photo.license = credit.license;
          entry.photo.page = credit.page;
        }
      }
      await saveJson(CACHE_PATH, cache);
      const filled = pending.filter(
        ({ place }) => cache.places[place.id].photo.credit,
      ).length;
      console.log(`credits: filled ${filled}/${pending.length}`);
    }
  }

  // ---- telugu names
  if (wants("te")) {
    const pending = work.filter((place) => {
      const entry = cache.places[place.id];
      return entry && !entry.teDone;
    });
    console.log(`telugu: ${pending.length} places`);
    for (const [index, place] of pending.entries()) {
      const entry = (cache.places[place.id] ??= {});
      entry.nameTe = entry.item?.te ?? null;
      if (!entry.nameTe) entry.nameTe = await transliterate(place.name);
      entry.teDone = true;
      if ((index + 1) % 10 === 0) await saveJson(CACHE_PATH, cache);
    }
    await saveJson(CACHE_PATH, cache);
  }

  // ---- assemble
  if (wants("assemble")) {
    const overrides = await loadJson(resolve(ROOT, "data/overrides.json"), {});
    const out = [];
    const stats = { photos: 0, exact: 0, inside: 0, te: 0, wikidata: 0, wikipedia: 0 };

    for (const district of seed.districts) {
      const group = groupById.get(district.id);
      const feature = featureById.get(district.id);
      const polygon = feature ? feature.geometry : null;
      const polygonLabel = feature?.properties.label ?? null;

      // fallback anchor for places with neither a match nor a polygon
      const known = district.places
        .map((place) => cache.places[place.id]?.coords)
        .filter(Boolean);
      const anchor =
        polygonLabel ?? meanCoords(known.map((coords) => ({ coords }))) ?? DISTRICT_HQ[district.id] ?? null;

      const placesOut = district.places.map((place) => {
        const entry = cache.places[place.id] ?? {};
        const override = overrides[place.id] ?? {};
        let coords = override.coords ?? entry.coords ?? anchor;
        let precision = override.precision ?? (entry.coords ? entry.precision ?? "exact" : "approx");
        if (coords && outline && !pointInGeometry(coords, outline)) {
          coords = anchor ?? coords;
          precision = "approx";
        }
        const inPolygon = Boolean(coords && polygon && pointInGeometry(coords, polygon));
        const photoOverride = override.photo
          ? { src: override.photo, credit: override.photoCredit ?? "Wikimedia Commons", page: null, license: null }
          : null;
        const photo = override.noPhoto
          ? null
          : photoOverride
            ? photoOverride
            : entry.photo
              ? {
                  src: entry.photo.src,
                  credit: entry.photo.credit || "",
                  page: entry.photo.page,
                  license: entry.photo.license,
                  source: entry.photo.source ?? null,
                }
              : null;

        if (photo) stats.photos++;
        if (precision === "exact") stats.exact++;
        if (inPolygon) stats.inside++;
        if (override.nameTe ?? entry.nameTe) stats.te++;
        if (entry.item) stats.wikidata++;
        if (entry.source === "wikipedia") stats.wikipedia++;

        const wikiTitle =
          override.wikiTitle ??
          entry.wikiTitle ??
          entry.item?.enwiki?.split("/wiki/")[1]?.replace(/_/g, " ");

        return {
          id: place.id,
          index: place.index,
          name: override.name ?? place.name,
          nameTe: override.nameTe ?? entry.nameTe ?? null,
          districtId: place.districtId,
          coords,
          precision,
          coordsSource: entry.source ?? "district",
          category: override.category ?? entry.category ?? classify(place.name),
          blurb: override.blurb ?? entry.blurb ?? entry.item?.desc ?? null,
          blurbTe: entry.blurbTe ?? null,
          photo,
          wikidata: entry.item?.id ?? null,
          wikiTitle: wikiTitle ?? null,
          links: {
            wikipedia: wikiTitle
              ? `https://en.wikipedia.org/wiki/${encodeURIComponent(wikiTitle.replace(/ /g, "_"))}`
              : entry.wikiUrl ?? null,
          },
          inPolygon,
        };
      });

      spreadDuplicates(placesOut);

      out.push({
        id: district.id,
        index: district.index,
        name: district.name,
        nameTe: group?.nameTe ?? null,
        count: district.places.length,
        hasPolygon: Boolean(polygon),
        polygonId: polygon ? district.id : null,
        parentId: group?.parentId ?? null,
        label: polygonLabel ?? meanCoords(placesOut),
        places: placesOut,
      });
    }

    const payload = {
      generatedAt: new Date().toISOString(),
      meta: {
        districtCount: out.length,
        total: out.reduce((n, d) => n + d.places.length, 0),
        visitedSeed: seed.meta.visitedSeed,
        scoreTotal: seed.meta.scoreTotal,
        ...stats,
        requests: requestCount,
      },
      districts: out,
    };
    await saveJson(OUT_PATH, payload);
    console.log(
      `wrote data/destinations${IS_TS ? "-telangana" : ""}.json — ${payload.meta.total} places · ` +
        `${stats.exact} exact coords · ${stats.photos} photos · ` +
        `${stats.inside} inside their district · ${stats.te} Telugu names`,
    );
  }

  await saveJson(CACHE_PATH, cache);
  console.log(`done (${requestCount} requests this run)`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
