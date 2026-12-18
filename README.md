# Destinations 3D Explorer — Andhra Pradesh & Telangana

An interactive, key-free 3D atlas of destinations across **Andhra Pradesh and Telangana**: choose a state from the top-middle dropdown, then explore every destination pinned on satellite terrain — **230 destinations across 28 district groups in Andhra Pradesh**, **235 across 33 districts in Telangana**, each with a real photograph and a short description. English and తెలుగు.

Everything is static — plain HTML, CSS and ES modules, plus static JSON data and images. Open it on any static host; there is no server code, runtime framework, bundler or API key. (`tools/build-dist.mjs` is only a packaging helper that copies the runtime files into `dist/` for Cloudflare deployment; it does not compile or transpile the site.)

**Live site:** <https://attractions.eazyutils.com/>  
**Repository:** <https://github.com/satyapavani-12/destinations>

## What it does

- **State switcher** — dropdown at the top middle chooses Andhra Pradesh or Telangana (default Andhra Pradesh). The header, district rail, place counts and map all re-frame to the chosen state, and switching clears any place/district deep-link hash.
- **3D state view** — MapLibre GL JS with real terrain (Terrarium DEM) draped under satellite imagery, hillshade, a 3D sky and extruded buildings at street level. Satellite imagery uses Esri World Imagery capped at zoom 18 so MapLibre overzooms cleanly instead of showing missing-tile placeholders.
- **Three map modes** — Satellite, Terrain, Streets. The choice is remembered.
- **District rail** — all districts with counts and Telugu names. Districts are clickable on the map too; the camera flies to the boundary and highlights it. On mobile the rail opens as a left slider below the header.
- **Place pins** — one clustered GeoJSON source for all destinations, coloured by category (temple, beach, waterfall, fort, wildlife, cave, hills, water, museum, craft). Clicking a pin flies the camera down and opens the detail card. All destinations are always shown — there is no category filter.
- **Detail card** — full-bleed photo with credit/link, English + Telugu name, category, district, blurb, Street View and Directions deep links, Wikipedia link. On mobile the card sits at the bottom with the image as a full-card background and text overlaid. Places without a photo get a designed placeholder instead of a broken image.
- **Search** — filters the rail and the map pins as you type.
- **Deep links** — `#/place/araku-valley`, `#/district/alluri-sitarama-raju` (shareable, back button works).
- **Telugu** — the toggle switches UI strings, place names, district names *and* map labels.
- **Reduced motion and no-WebGL** — camera animations collapse to jumps when the OS asks for it, and a WebGL-less browser still gets the full district list.
- **Sponsor card** — a small EazyUtils card appears in the bottom-right at low zoom (`z <= 7`) and hides as you zoom into the map.
- **Site information pages** — About, Contact (`hello@eazyutils.com`), Privacy Policy, Terms of Use and Disclaimer, linked from the desktop footer, the mobile district rail, and each page's header/footer. A **Follow on X** button links to <https://x.com/ajaymanimala>.

## Run it locally

```powershell
python -m http.server 5173
```

Then open <http://localhost:5173>. `file://` will not work — ES modules and `fetch` need
HTTP.

## Deploy

The site is deployed as a static-assets **Cloudflare Worker** named `destinations`
(custom domain `attractions.eazyutils.com`, configured in `wrangler.jsonc`).
`tools/build-dist.mjs` assembles a clean `dist/` directory containing only runtime files,
which avoids Cloudflare's dashboard upload-file limit.

```powershell
node tools/build-dist.mjs
npx wrangler deploy
```

Wrangler uses a local OAuth login (`npx wrangler login`, `npx wrangler whoami`) or, in CI,
`CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`. `workers.dev` and preview URLs are
disabled in `wrangler.jsonc`.

## Data pipeline

Source of truth is `locations.txt` for Andhra Pradesh and `telangana.txt` for Telangana
(district → places → visited flag). Pipeline stages are resumable and cache to
`data/raw/enrich-cache*.json`:

```powershell
node tools/parse.mjs                    # locations.txt -> data/seed.json (AP)
node tools/parse.mjs --source=telangana.txt --state=telangana  # telangana.txt -> data/seed-telangana.json
node tools/districts.mjs      # AP 2022 shapefile -> districts.geojson + ap-outline.geojson
node tools/districts.mjs --state=telangana  # Telangana shapefile -> districts-telangana.geojson + telangana-outline.geojson
node tools/enrich.mjs         # geocode + blurbs + photos + Telugu (paced, resumable)
node tools/verify.mjs         # QC report: coverage, bad matches, duplicates
node tools/contact-sheet.mjs  # visual review sheet for place photos
```

`tools/enrich.mjs` accepts `--stage=bulk|rest|discover|nominatim|photo|te|assemble` and
`--limit=N` for smoke tests. Manual corrections go in `data/overrides.json`, keyed by place
id, and are applied at assemble time. Photos missing from Wikimedia/Wikidata were filled
from openly available web images and Google Maps place photos; each place's `photo` object
stores `src`, `credit`, `page`, `license` and `source`, and the same corrections are
mirrored in `data/overrides.json`.

Why it is shaped this way: this network allows roughly **12 requests per 30 s** to
Wikimedia, so the pipeline opens with a single Wikidata SPARQL query covering ~24 000 AP
items (coordinates, English and Telugu labels, Commons images, enwiki titles) instead of
per-place API calls. Photos download through `Special:FilePath`, which is not API-quota
limited, and credits are fetched in batches of 35 files.

## Layout

```
index.html              main map page shell
about.html              About page
contact.html            Contact page (hello@eazyutils.com)
privacy.html            Privacy Policy
terms.html              Terms of Use
disclaimer.html         Disclaimer
src/app.js              bootstrap, routing, search wiring, state switcher
src/map.js              MapLibre style, layers, camera choreography
src/ui.js               district rail, detail card, language switch
src/i18n.js             EN/TE strings
src/styles.css          main design system
src/pages.css           styling for standalone information pages
vendor/                 MapLibre GL JS 4.7.1 (vendored, no CDN at runtime)
data/                   seed, polygons, enriched destinations, overrides
assets/photos/          downloaded photos
tools/                  data pipeline and build-dist scripts
wrangler.jsonc          Cloudflare Worker (assets-only) deployment config
plan.md                 build plan, status and hand-off notes
```

## Attribution

- Map data © OpenStreetMap contributors, vector tiles and fonts by [OpenFreeMap](https://openfreemap.org).
- Satellite imagery © Esri, Maxar, Earthstar Geographics.
- Terrain tiles from the AWS Open Data terrain set (Terrarium encoding).
- Photographs come from Wikimedia Commons (under their credited open licences), Openverse
  and publicly available web/Google Maps sources; each is credited individually in the
  detail card. If you own a photo and want it credited differently or removed, email
  [hello@eazyutils.com](mailto:hello@eazyutils.com).
- Boundary data from `arjunaraoc/indiagisdata` (AP 2022 districts, OSM-derived).
- Built with [MapLibre GL JS](https://maplibre.org/); sponsored by
  [EazyUtils](https://eazyutils.com/).
