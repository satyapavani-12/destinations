// Parse locations.txt into structured seed data.
// Output: data/seed.json
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const DISTRICTS_RE = /^\s*📍\s*(\d+)\.\s+(.+?)\s*\((\d+)\)\s*$/;
const PLACE_RE = /^\s*(\d+)\.\s+(.+?)\s*$/;
const SCORE_RE = /My travel score:\s*(\d+)\s*\/\s*(\d+)/i;

export function slugify(input) {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function parse(source) {
  const lines = source.split(/\r?\n/);
  const districts = [];
  let current = null;
  let score = null;

  for (const line of lines) {
    if (!line.trim()) continue;

    const scoreMatch = line.match(SCORE_RE);
    if (scoreMatch) {
      score = { visited: Number(scoreMatch[1]), total: Number(scoreMatch[2]) };
      continue;
    }

    const districtMatch = line.match(DISTRICTS_RE);
    if (districtMatch) {
      current = {
        index: Number(districtMatch[1]),
        name: districtMatch[2].trim(),
        declaredCount: Number(districtMatch[3]),
        places: [],
      };
      districts.push(current);
      continue;
    }

    const placeMatch = line.match(PLACE_RE);
    if (placeMatch && current) {
      current.places.push({ index: Number(placeMatch[1]), name: placeMatch[2].trim() });
      continue;
    }
  }

  return { districts, score };
}

function assignIds(districts) {
  const usedDistrict = new Set();
  for (const district of districts) {
    let id = slugify(district.name);
    if (usedDistrict.has(id)) id = `${id}-${district.index}`;
    usedDistrict.add(id);
    district.id = id;

    const usedPlace = new Set();
    for (const place of district.places) {
      let pid = slugify(place.name);
      if (!pid) pid = `${id}-place-${place.index}`;
      if (usedPlace.has(pid)) pid = `${pid}-${place.index}`;
      usedPlace.add(pid);
      place.id = pid;
      place.districtId = district.id;
    }
  }
}

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, value = "true"] = arg.replace(/^--/, "").split("=");
    return [key, value];
  }),
);
const SOURCE_FILE = args.source ?? "locations.txt";
const DEFAULT_STATE = SOURCE_FILE === "locations.txt" ? "ap" : SOURCE_FILE.replace(/\.txt$/, "").toLowerCase();
const STATE_CODE = (args.state ?? DEFAULT_STATE).replace(/[^a-z0-9-]/g, "-");

async function main() {
  const text = await readFile(resolve(ROOT, SOURCE_FILE), "utf8");
  const { districts, score } = parse(text);
  assignIds(districts);

  const total = districts.reduce((n, d) => n + d.places.length, 0);
  const declaredTotal = districts.reduce((n, d) => n + d.declaredCount, 0);

  const warnings = [];
  for (const d of districts) {
    if (d.places.length !== d.declaredCount) {
      warnings.push(
        `${d.name}: header says ${d.declaredCount}, parsed ${d.places.length}`,
      );
    }
  }
  if (score && score.total !== total) {
    warnings.push(`Score line says ${score.total} destinations, parsed ${total}`);
  }
  if (declaredTotal !== total) {
    warnings.push(`Districts declare ${declaredTotal} places, parsed ${total}`);
  }

  const seed = {
    generatedAt: new Date().toISOString(),
    source: SOURCE_FILE,
    state: STATE_CODE,
    meta: {
      districtCount: districts.length,
      total,
      declaredTotal,
      visitedSeed: score?.visited ?? null,
      scoreTotal: score?.total ?? null,
      warnings,
    },
    districts: districts.map((d) => ({
      id: d.id,
      index: d.index,
      name: d.name,
      declaredCount: d.declaredCount,
      count: d.places.length,
      places: d.places.map((p) => ({
        id: p.id,
        index: p.index,
        name: p.name,
        districtId: p.districtId,
      })),
    })),
  };

  await mkdir(resolve(ROOT, "data"), { recursive: true });
  const outPath =
    STATE_CODE === "ap"
      ? resolve(ROOT, "data/seed.json")
      : resolve(ROOT, `data/seed-${STATE_CODE}.json`);
  await writeFile(outPath, JSON.stringify(seed, null, 2) + "\n", "utf8");

  console.log(
    `Parsed ${seed.meta.districtCount} districts, ${total} places ` +
      `(declared ${declaredTotal}); visited seed ${seed.meta.visitedSeed}/${seed.meta.scoreTotal} → ${outPath}`,
  );
  for (const w of warnings) console.warn("WARN " + w);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
