# Destinations 3D Explorer — Andhra Pradesh & Telangana

An interactive, key-free 3D atlas of destinations across **Andhra Pradesh and Telangana**: choose a state from the top-middle dropdown, then explore every destination pinned on satellite terrain — **228 destinations across 28 district groups in Andhra Pradesh**, **235 across 33 districts in Telangana**, each with a real photograph and a short description. English and తెలుగు.

Everything is static — plain HTML, CSS and ES modules. Open it on any static host;
there is no build step, no server code and no API key.

## What it does

- **State switcher** — dropdown at the top middle chooses Andhra Pradesh or Telangana. The header, district rail, place counts and map all re-frame to the chosen state.
- **3D state view** — MapLibre GL JS with real terrain (Terrarium DEM) draped under satellite imagery, hillshade, a 3D sky and extruded buildings at street level.
- **Three map modes** — Satellite, Terrain, Streets. The choice is remembered.
- **District rail** — all districts with counts and Telugu names. Districts are clickable on the map too; the camera flies to the boundary and highlights it.
- **Place pins** — one clustered GeoJSON source for all destinations, coloured by category (temple, beach, waterfall, fort, wildlife, cave, hills, water, museum, craft). Clicking a pin flies the camera down and opens the detail card. All destinations are always shown — there is no category filter.
- **Detail card** — photo with credit and licence, English + Telugu name, category, district, blurb, Street View and Directions deep links, Wikipedia link. Places without a Wikimedia photo get a designed placeholder instead of a broken image.
- **Search** — filters the rail and the map pins as you type.
- **Deep links** — `#/place/araku-valley`, `#/district/alluri-sitarama-raju` (shareable,
  back button works).
- **Telugu** — the toggle switches UI strings, place names, district names *and* map labels.
- **Reduced motion and no-WebGL** — camera animations collapse to jumps when the OS asks for it, and a WebGL-less browser still gets the full district list.
- **Telangana in progress** — when Telangana is selected a top banner notes the state is "Banned in Telangana · In progress" (coverage and photos are a work in progress).

## Run it

```powershell
python -m http.server 5173
```

Then open <http://localhost:5173>. `file://` will not work — ES modules and `fetch` need
HTTP.

## Data pipeline

Source of truth is `locations.txt` (district → places → visited flag). Pipeline stages are
resumable and cache to `data/raw/enrich-cache.json`:

```powershell
node tools/parse.mjs                    # locations.txt -> data/seed.json (AP)
node tools/parse.mjs --source=telangana.txt --state=telangana  # telangana.txt -> data/seed-telangana.json
node tools/districts.mjs      # AP 2022 shapefile -> districts.geojson + ap-outline.geojson
node tools/districts.mjs --state=telangana  # Telangana shapefile -> districts-telangana.geojson + telangana-outline.geojson
node tools/enrich.mjs         # geocode + blurbs + photos + Telugu (paced, resumable)
node tools/verify.mjs         # QC report: coverage, bad matches, duplicates
```

`tools/enrich.mjs` accepts `--stage=bulk|rest|discover|nominatim|photo|te|assemble` and
`--limit=N` for smoke tests. Manual corrections go in `data/overrides.json`, keyed by place
id, and are applied at assemble time.

Why it is shaped this way: this network allows roughly **12 requests per 30 s** to
Wikimedia, so the pipeline opens with a single Wikidata SPARQL query covering ~24 000 AP
items (coordinates, English and Telugu labels, Commons images, enwiki titles) instead of
per-place API calls. Photos download through `Special:FilePath`, which is not API-quota
limited, and credits are fetched in batches of 35 files.

## Layout

```
index.html              page shell
src/app.js              bootstrap, routing, search wiring, state switcher
src/map.js              MapLibre style, layers, camera choreography
src/ui.js               district rail, detail card, language switch
src/i18n.js             EN/TE strings
src/styles.css          design system
vendor/                 MapLibre GL JS 4.7.1 (vendored, no CDN at runtime)
data/                   seed, polygons, enriched destinations, overrides
assets/photos/          downloaded photos
tools/                  pipeline scripts
plan.md                 build plan, status and hand-off notes
```

## Attribution

- Map data © OpenStreetMap contributors, tiles by [OpenFreeMap](https://openfreemap.org).
- Satellite imagery © Esri, Maxar, Earthstar Geographics.
- Terrain tiles from the AWS Open Data terrain set (Terrarium encoding).
- Photographs from Wikimedia Commons, each credited individually in the detail card with
  author and licence.
- Boundary data from `arjunaraoc/indiagisdata` (AP 2022 districts, OSM-derived).
