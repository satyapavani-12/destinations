# Andhra Pradesh 3D Explorer — build plan

Status legend: `[ ]` todo · `[~]` in progress · `[x]` done · `[!]` blocked

Read this file first when resuming. Update it whenever a task changes state.

## Decided stack (do not re-litigate)

| Area | Decision |
| --- | --- |
| 3D map | MapLibre GL JS + OpenFreeMap vector tiles + Terrarium DEM (terrain) + Esri World Imagery (satellite). **No API keys.** |
| Photos | Real Wikimedia/Wikipedia photos, downloaded into `assets/photos/`, credit + licence stored in JSON |
| Stack | Plain static HTML/CSS/JS (ES modules, no bundler). MapLibre vendored in `vendor/` |
| i18n | English + తెలుగు toggle. Districts from OSM `name_te`; places from Wikidata `te` label → te.wikipedia → transliteration |
| Extras | Visited tracker: **out of v1**. Route planner: **out of v1**. |

Free-services facts already verified (2026-12):
- `https://tiles.openfreemap.org/planet` → vector tiles, layers incl. `building` (3D extrusions), maxzoom 14, no key.
- `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png` → real DEM, `Access-Control-Allow-Origin: *`.
- `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}` → satellite, CORS `*`.
- AP 2022 district polygons: `arjunaraoc/indiagisdata` → `apdistrict-2022/apdistrict2022.{shp,shx,dbf}` (26 districts, `name_te` field present).
- Overpass API is **unreliable from this machine** (DB errors) → do not depend on it.
- Wikimedia APIs rate-limit → all fetch scripts must throttle (≥300 ms) and cache.

## Phase 1 — data pipeline

| # | Task | File | Status |
| --- | --- | --- | --- |
| 1.1 | Status tracker | `plan.md` | [x] |
| 1.2 | Parse `locations.txt` → 28 groups / 228 places (slug, order, counts) | `tools/parse.mjs` → `data/seed.json` | [x] |
| 1.3 | AP 2022 district polygons → simplified GeoJSON + centroids + Telugu names | `tools/districts.mjs` → `data/districts.geojson` | [x] |
| 1.4 | Geocode 228 places (Wikidata bulk → Wikipedia REST → Nominatim → district centroid), bbox QC, resumable cache | `tools/enrich.mjs` | [x] 228/228 exact |
| 1.5 | Photos from Wikidata P18 / Commons / Openverse → `assets/photos/`, credits | `tools/enrich.mjs` | [x] 157 photos, 0 without credit |
| 1.6 | Short descriptions (Wikipedia REST summaries) | `tools/enrich.mjs` | [x] 220 blurbs |
| 1.7 | Telugu names (bulk Wikidata labels → transliteration fallback) | `tools/enrich.mjs` | [x] 228/228 (100%) |
| 1.8 | Merge enriched data → `data/destinations.json` | `tools/enrich.mjs` | [x] regenerated |
| 1.9 | QC report: missing photos, approx coords, out-of-bbox, duplicates, wrong-district matches | `tools/verify.mjs` | [x] |
| 1.10 | Manual fixes for bad geocodes / names | `data/overrides.json` | [x] 34 fixes (coords, names, photos, categories) |

### Phase 1 notes worthwhile for the next session

- **Wikimedia rate limit on this network is ~12 requests / 30 s** (`429` with `retry-after` ≈ 27 s). Never write API-per-place loops. The pipeline therefore starts with **one Wikidata SPARQL query** (`data/raw/wikidata-ap.json`, ~24 000 AP items, 17 MB, ~26 s) and only falls back to paced REST calls.


- `tools/parse.mjs` now accepts `--source=<file> --state=<code>` (default `ap` / `locations.txt` → `data/seed.json`; Telangana → `data/seed-telangana.json`).
  - `node tools/parse.mjs` → `data/seed.json` (AP, 228 places)
  - `node tools/parse.mjs --source=telangana.txt --state=telangana` → `data/seed-telangana.json` (33 districts / 235 places)
- `src/app.js` boot() reads `?state=ap|ts` from the URL, loads state-specific files:
  - AP: `data/destinations.json`, `data/districts.geojson`, `data/ap-outline.geojson`
  - TS: `data/destinations-telangana.json`, `data/districts-telangana.geojson`, `data/telangana-outline.geojson`
  - Falls back to raw `seed-*.json` (names only, coords null) when enriched `destinations-*.json` is missing.
- `index.html` gained a `#state-toggle` button in the topbar that flips `?state=ap` ↔ `?state=ts` and reloads.
- `src/ui.js` works unchanged: it consumes `data.districts` / `data.meta.total` / per-place fields regardless of state.

#### Remaining for Telangana (data pipeline, not frontend)

1. **[x] Telangana district polygons** → `data/districts-telangana.geojson` + `data/telangana-outline.geojson`
   - Source: `arjunaraoc/indiagisdata` `tg-districts-2022/layers/tg-dist-2022.*` (same repo as AP)
   - Tool: `node tools/districts.mjs --state=telangana` → 33/33 districts matched, 0 unmatched
   - Outputs: `data/districts-telangana.geojson` (223 KB), `data/telangana-outline.geojson` (39 KB), `data/district-groups-telangana.json`
   - Alias needed: `jayashankar-bhupalpally` → `Jayashankar Bhupalapally` (shapefile spelling), `ranga-reddy` → `Rangareddy`

2. **[x] Enriched Telangana destinations** → `data/destinations-telangana.json`
   - `--stage=bulk` → 119/235 matched (54 exact labels).
   - `--stage=rest` → 106 Wikipedia summaries fetched.
   - `--stage=discover` → ~10 more places with coords.
   - `--stage=nominatim` → ~20 more places with coords.
   - `--stage=photo` → ~80 photos downloaded.
   - `--stage=credits` → 14/14 filled.
   - `--stage=te` → 235/235 Telugu names (100%).
   - `--stage=assemble` → `data/destinations-telangana.json`: 235 places · 150 exact coords · 85 photos · 219 inside district · 235 Telugu names.
   - Fixed bugs: `andhra pradesh` → `STATE_NAME` in discover scoring + nominatim filter.
   - `AP_BBOX` → `STATE_BBOX`, `data/destinations.json` → state-specific output paths.
3. **[ ] Photos**: download locally to `assets/photos/` with credits (same Commons pipeline).
4. **[ ] Update `plan.md` + `README.md` with state-switcher docs.

- Wikidata bulk gives: coordinates, English + Telugu labels, `P18` Commons image filenames, `schema:description`, enwiki sitelinks. That single request resolved 168/228 destinations.
- Commons images download **without API quota** via `https://commons.wikimedia.org/wiki/Special:FilePath/<file>?width=1280` (302 → upload CDN). Credits are fetched afterwards in batches of 35 file titles per API call.
- Matching needs the district polygon as a sanity gate: same-named villages exist in multiple districts (`Ramatheertham`, `Gandi`, `ISKCON Temple`). `nearGeometry()` allows ~0.14° of slack so coastal/beach points outside the land polygon are not rejected.
- Names in `locations.txt` carry suffixes (`Temple`, `View Point`, `Waterfalls`). `aliasVariants()` strips them and applies `SEARCH_ALIASES` (e.g. `RK Beach` → `Ramakrishna Beach`, `Papikondalu` → `Papi Hills`).
- District Telugu names come from the OSM DBF (`name_te`), correctly UTF-8. Two groups (`Markapuram`, `Polavaram`) have no 2022 polygon (proposed districts) — they use `hasPolygon: false`. `tools/districts.mjs` has `TE_FIX` overrides for `dr-b-r-ambedkar-konaseema`, `ysr-kadapa`, `ntr` because the shapefile's `name_te` was abbreviated.
- Commons credit pipeline: some photos come from Wikipedia thumbnails (`source: wikipedia-thumb`) with no Commons filename; the credits stage now extracts the filename from `pageImage` URLs and URL-decodes before matching against the Commons API. `keyOf()` normalises `_`→space and decodes `%28`→`(`.
- Telugu fallback rule: **never** use te.wikipedia search for a place name (it returns unrelated articles, e.g. "Ananthagiri Hills" → "డಿಸెంబరం" = December). Only Wikidata `te` labels, else transliteration.
- Coordinate fixes applied via `data/overrides.json` for 34 places (guntupalli-buddhist-caves, kolleru-lake, pandavula-metta, panduranga-swamy-temple, amaravati, ramayapatnam-beach, madhavaram-handloom-village, suryalanka-beach, godavari-arch-bridge, havelock-bridge, jindhagada, ghantashala, kukkuteswara-swamy-temple, puruhutika-devi-shakti-peetham, etikoppaka-toys, girigram-darshini, matsyagundam, tyda-nature-camp, appanapalli-bala-balaji-temple, markandeya-swamy-temple, cole-centennial-church, ketavaram-caves, kondareddy-buruju, mahaveer-swamy-temple, garuda-nandi, ista-kameswari-temple, krishna-nandi, naga-nandi, paladhara-panchadhara, prathama-nandi, patalaganga-ropeway, sakshi-ganapathi-temple, shiva-nandi, soma-nandi, vinayaka-nandi, punnami-ghat, nagarjuna-sagar-dam, kaasi-visweswara-temple, moganali-waterfalls, thotapalli-venkateswara-temple, japali-theertham, seshachalam-biosphere-reserve, sri-kriva-manikya-swamy-temple, bheemili-beach, pydithalli-ammavaru-temple, valandhar-revu, papikondalu). Approximate coords went from 40→0; outside district from 15→13 (remaining 8 are legitimate border/large-area locations).
- Photos added via overrides for 19 places missing Commons images (galikonda-view-point, etikoppaka-toys, godavari-arch-bridge, kolleru-lake, amaravati, talakona-waterfalls, bhavani-island, kuchipudi, manginapudi-beach, lambasingi, padmapuram-gardens, kotipalli, ameen-peer-dargah, jindhagada, kotilingeswara-temple, pushkar-ghat-and-godavari-riverfront, rallabandi-subbarao-museum, sunkarametta, perupalem-beach). Photos went from 139→157.
- Lambasingi category fixed: "other" → "hill" (it's a hill station, not a beach).
- Kapila Theertham coords corrected from [82.04459, 17.70586] (wrong, ~450km away) to [79.42083, 13.65639] (correct, foothills of Tirumala).
- Girigram Darshini coords fixed from Google Maps link: [82.9238966, 18.3214076], exact, inside district.
- Jindhagada Peak coords fixed from Google Maps: [82.722942, 18.228235], exact.
- Matsyagundam coords fixed from Google Maps: [82.624379, 18.1654198], exact.
- Tyda Nature Camp coords fixed from Google Maps: [83.0393652, 18.2136106], exact.
- Remaining gaps: 71 places without photos, 1 without blurb (Bapu Museum), 0 with approximate coordinates, 13 with coords outside district polygon (mostly legitimate border locations / large areas like tiger reserves).
- Map zoom fixed: flyToPlace now uses zoom 11.5 (not 15.4) so places aren't over-zoomed / camera doesn't throw places out of frame.
- District toggle fixed: clicking an already-active district now deselects it and flies home (resetView pattern).


## Phase 2 — 3D map

| # | Task | File | Status |
| --- | --- | --- | --- |
| 2.1 | Page shell, design tokens, panel layout | `index.html`, `src/styles.css` | [x] |
| 2.2 | Map styles: Satellite 3D / Terrain 3D / Streets 3D (terrain + hillshade + sky + buildings) | `src/map.js` | [x] |
| 2.3 | Intro fly-in from India view + reduced-motion handling | `src/map.js` | [x] |
| 2.4 | District fill/hover/click layers + labels | `src/map.js` | [x] |
| 2.5 | 228 pins as one GeoJSON source, clustering, category colours | `src/map.js` | [x] |
| 2.6 | Place fly-in + detail card | `src/map.js`, `src/ui.js` | [x] |

### Phase 2 notes worthwhile for the next session

- MapLibre throws `Style is not done loading` for `setFeatureState` / `fitBounds` if a deep link is applied before `load`. `src/map.js` wraps every camera/filter call in `whenReady()`; keep that pattern.
- Camera framing uses `fitBounds` on `data/ap-outline.geojson` (not a hard-coded centre) with rail-aware padding — a fixed centre clipped Srikakulam on wide screens.
- District labels come from a **separate point source** built from the `label` (polylabel) property, so coastal districts do not draw their name in the sea.
- Telugu glyphs **are** served by OpenFreeMap fonts (`fonts/Noto Sans Regular/3072-3327.pbf` exists), so map labels can switch script. `mapApi.setLanguage()` swaps the `text-field` expression.
- District click handlers must ignore clicks that also hit a place pin, otherwise clicking a pin also flies to the district (`queryRenderedFeatures` guard).
- Cluster bubbles use `["get","point_count"]` for radius/size; the 26 px defaults were far too large at state zoom.
- `.maplibregl-ctrl-top-right` needs an explicit `top: topbar height` offset or the zoom buttons sit under the header.
- `promoteId: "id"` is required on the districts source for string feature-state ids.

## Phase 3 — UI, i18n, links

| # | Task | File | Status |
| --- | --- | --- | --- |
| 3.1 | District rail, counts, search + category filters | `src/ui.js` | [x] |
| 3.2 | EN/తెలుగు toggle, persisted | `src/i18n.js` | [x] |
| 3.3 | Hash routing `#/place/<slug>`, `#/district/<slug>` + back button | `src/app.js` | [x] |
| 3.4 | Street View / Directions deep links (keyless Google Maps URLs API) | `src/ui.js` | [x] |
| 3.5 | A11y pass, WebGL fallback, README + attribution | `index.html`, `README.md` | [x] |

### Phase 3 notes

- Routing uses `history.pushState` for user actions and `popstate` → `applyRoute()` for back/forward. `applyRoute` must pass `fromRoute: true` so re-applying a route does not push another history entry.
- The brand mark is a reset button (clears place + district, flies home).
- Street View uses `google.com/maps/@?api=1&map_action=pano&viewpoint=lat,lon`, Directions uses `dir/?api=1&destination=lat,lon` — no key needed.
- Category filters (3.1): pill buttons under the topbar, one per category (temple/beach/waterfall/fort/cave/wildlife/hill/lake/museum/craft/other). Clicking a category filters both map pins and rail places. Search and category combine (search is scoped to the active category). Selection persists in `localStorage` as `ap.cat`.
- Credit "See below" (Commons `Credit: See below`) is stripped in `src/ui.js` so the line reads cleanly as "Photo: <License>".
- Phase 3.5: WebGL fallback uses `maplibregl.supported?.()` in `src/app.js` (boot()) with a hidden `#fallback` div revealed when unsupported. A11y attributes are in place: `role="application"` on map, `aria-label`/`aria-hidden`/`aria-live="polite"`/`aria-expanded` throughout, `lang="te"` on Telugu text, `type="button"` on all buttons. README covers features, pipeline, layout and attribution.

## Data contract (keep stable)

`data/seed.json`
```json
{ "meta": {...}, "districts": [ { "id": "alluri-sitarama-raju", "index": 1,
  "name": "Alluri Sitarama Raju", "declaredCount": 17,
  "places": [ { "id": "araku-valley", "index": 2, "name": "Araku Valley" } ] } ] }
```

`data/destinations.json` (final, consumed by the page)
```json
{ "generatedAt": "ISO", "meta": {"total": 228, "visitedSeed": 109, "photos": 0,
    "exact": 0, "inside": 0, "te": 0, "wikidata": 0, "wikipedia": 0, "requests": 0},
  "districts": [ { "id": "...", "index": 1, "name": "...", "nameTe": "...", "count": 17,
    "hasPolygon": true, "polygonId": "..." | null, "parentId": null,
    "label": [lon, lat],
    "places": [ { "id": "araku-valley", "index": 2, "name": "Araku Valley",
      "nameTe": "అరకు లోయ", "districtId": "alluri-sitarama-raju",
      "coords": [lon, lat] | null, "precision": "exact|approx",
      "coordsSource": "wikidata|wikipedia|nominatim|district",
      "category": "temple|beach|waterfall|fort|cave|wildlife|hill|lake|museum|craft|other",
      "blurb": "…", "blurbTe": null, "inPolygon": true,
      "wikidata": "Q…" | null, "wikiTitle": "…" | null,
      "links": { "wikipedia": "https://…" | null },
      "photo": { "src": "assets/photos/araku-valley.jpg", "credit": "Author, CC BY-SA 4.0",
                 "page": "https://commons.wikimedia.org/…", "license": "CC BY-SA 4.0" } | null } ] } ] }
```

`data/districts.geojson` — FeatureCollection, one feature per district,
`properties: { id, name, nameTe, count }`, simplified to a few hundred KB max.

## Resume checklist (read this first next session)

1. `node tools/parse.mjs` → seed (already generated; rerun only if `locations.txt` changed).
2. `node tools/districts.mjs` → polygons (already generated; needs `npx mapshaper` once).
3. `node tools/enrich.mjs --stage=bulk` → bulk match (cached; `--rematch=true` to redo).
4. `node tools/enrich.mjs --stage=rest` → blurbs (paced, ~10 min).
5. `node tools/enrich.mjs --stage=discover` → REST search for bulk misses.
6. `node tools/enrich.mjs --stage=nominatim` → OSM fallback.
7. `node tools/enrich.mjs --stage=photo` → photo downloads + credits.
8. `node tools/enrich.mjs --stage=te` → Telugu names.
9. `node tools/enrich.mjs --stage=assemble` → `data/destinations.json`.
10. `node tools/verify.mjs` → QC, then fill `data/overrides.json` and re-assemble.

All stages are idempotent and resumable — the cache is `data/raw/enrich-cache.json`.

## Build commands

```powershell
node tools/parse.mjs          # locations.txt -> data/seed.json
node tools/districts.mjs      # shapefile -> data/districts.geojson
node tools/enrich.mjs         # resumable geocode + photos + text (throttled)
node tools/verify.mjs         # QC report
```

Serve the site: `python -m http.server 5173` then open http://localhost:5173

## Progress log

- 2026-12-16: repo contained only `locations.txt`. Stack verified against live services.
  Phase 1 started; `plan.md` created.
- 2026-12-16: `parse.mjs` → 28 groups / 228 places, no count drift. `districts.mjs` →
  26 polygons (103 KB) + state outline (26 KB) + Telugu district names from OSM.
  Discovered the network's Wikimedia rate limit (~12 req/30 s) and rebuilt the pipeline
  around a single Wikidata SPARQL bulk query → 168/228 places matched with coordinates,
  Telugu labels, Commons images and enwiki titles. REST blurb stage running in background.
  Added `data/overrides.json` support and district HQ fallbacks for `markapuram` /
  `polavaram` (proposed districts with no 2022 polygon).
