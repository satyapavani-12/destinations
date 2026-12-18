// App bootstrap: load data, build the map + UI, and wire routing.
import { createMap, CATEGORY_COLORS } from "./map.js";
import { createUI } from "./ui.js";
import { t } from "./i18n.js";

const $ = (id) => document.getElementById(id);

async function loadJson(path) {
  const response = await fetch(path, { cache: "no-cache" });
  if (!response.ok) throw new Error(`${path} → ${response.status}`);
  return response.json();
}

function placesToGeoJSON(data) {
  const features = [];
  for (const district of data.districts) {
    for (const place of district.places) {
      if (!place.coords) continue;
      features.push({
        type: "Feature",
        id: place.id,
        properties: {
          id: place.id,
          name: place.name,
          nameTe: place.nameTe ?? null,
          category: place.category,
          districtId: district.id,
          district: district.name,
          color: CATEGORY_COLORS[place.category] ?? CATEGORY_COLORS.other,
          hasPhoto: Boolean(place.photo),
        },
        geometry: { type: "Point", coordinates: place.coords },
      });
    }
  }
  return { type: "FeatureCollection", features };
}

// Normalize raw seed data (names only) into the enriched destinations shape
// so the UI and map layers can consume it without missing-field errors.
function normalizeSeed(seed) {
  const total = seed.districts.reduce((n, d) => n + d.places.length, 0);
  return {
    generatedAt: seed.generatedAt,
    source: seed.source,
    state: seed.state,
    meta: {
      districtCount: seed.districts.length,
      total,
      declaredTotal: seed.meta?.declaredTotal ?? total,
      warnings: seed.meta?.warnings ?? [],
    },
    districts: seed.districts.map((d) => ({
      id: d.id,
      index: d.index,
      name: d.name,
      nameTe: null,
      count: d.count,
      declaredCount: d.declaredCount,
      hasPolygon: false,
      polygonId: null,
      parentId: null,
      label: null,
      places: d.places.map((p) => ({
        id: p.id,
        index: p.index,
        name: p.name,
        nameTe: null,
        districtId: p.districtId,
        coords: null,
        category: "other",
        blurb: null,
        photo: null,
      })),
    })),
  };
}

async function boot() {
  const loader = $("loader");
  const loaderText = $("loader-text");

  // ---- state selection from URL (?state=ap|ts) --------------------------
  const urlState = new URLSearchParams(window.location.search).get("state");
  const state = (urlState === "ap" || urlState === "ts") ? urlState : "ap";
  const stateLabel = state === "ap" ? "Andhra Pradesh" : "Telangana";
  const stateCode = state === "ap" ? "ap" : "telangana";

  // File naming: AP keeps original names (no suffix); Telangana gets "-telangana".
  const destFile = state === "ap" ? "data/destinations.json" : `data/destinations-${stateCode}.json`;
  const seedFile = state === "ap" ? "data/seed.json" : `data/seed-${stateCode}.json`;
  const districtsFile = state === "ap" ? "data/districts.geojson" : `data/districts-${stateCode}.geojson`;
  const outlineFile = state === "ap" ? "data/ap-outline.geojson" : `data/${stateCode}-outline.geojson`;

  let data;
  let districts;
  let outline;
  try {
    // Prefer enriched destinations file; fall back to raw seed (names only).
    let loaded = false;
    try {
      data = await loadJson(destFile);
      loaded = true;
    } catch {
      // destinations file missing → use seed
    }
    if (!loaded) {
      const seed = await loadJson(seedFile);
      data = normalizeSeed(seed);
    }
    districts = await loadJson(districtsFile);
  } catch (error) {
    console.error(error);
    loaderText.textContent = `Could not load ${stateLabel} destination data.`;
    return;
  }

  // outline: state polygon for framing; fall back to a bbox rectangle
  let outlineLoaded = false;
  try {
    outline = await loadJson(outlineFile);
    outlineLoaded = true;
  } catch {
    // no outline file → build a bbox rectangle from district label points
  }
  if (!outlineLoaded) {
    const coords = (districts.features || []).flatMap((f) =>
      f.properties.label ? [f.properties.label] : [],
    );
    if (coords.length) {
      const xs = coords.map((c) => c[0]);
      const ys = coords.map((c) => c[1]);
      const pad = 0.3;
      outline = {
        type: "Feature",
        geometry: {
          type: "Polygon",
          coordinates: [[
            [xs[0] - pad, ys[0] - pad],
            [xs[xs.length - 1] + pad, ys[0] - pad],
            [xs[xs.length - 1] + pad, ys[ys.length - 1] + pad],
            [xs[0] - pad, ys[ys.length - 1] + pad],
            [xs[0] - pad, ys[0] - pad],
          ]],
        },
        properties: { name: stateLabel, id: stateCode },
      };
    } else {
      outline = { type: "Feature", geometry: { type: "Polygon", coordinates: [[]] }, properties: { name: stateLabel, id: stateCode } };
    }
  }

  if (loaderText) loaderText.textContent = `Loading ${data.meta?.total ?? data.districts.reduce((n, d) => n + d.count, 0)} destinations…`;

  const stateSelect = $("state-select");

  if (stateSelect) {
    const apOption = stateSelect.querySelector('option[value="ap"]');
    const tsOption = stateSelect.querySelector('option[value="ts"]');
    // Telangana header renders in Telugu; Andhra Pradesh follows the UI language.
    // On initial load the UI language is English ("en"), set by applyLanguage below.
    // On mobile use short labels (AP/TS) to leave room for the language toggle.
    const isMobile = window.innerWidth <= 860;
    const displayLang = state === "ts" ? "te" : "en";
    const apKey = isMobile ? "stateApShort" : "stateAp";
    const tsKey = isMobile ? "stateTsShort" : "stateTs";
    if (apOption) apOption.textContent = t(displayLang, apKey);
    if (tsOption) tsOption.textContent = t(displayLang, tsKey);
    stateSelect.value = state;
    stateSelect.addEventListener("change", () => {
      const next = stateSelect.value;
      const url = new URL(window.location);
      url.searchParams.set("state", next);
      url.hash = ""; // clear any place/district hash when switching state
      window.location.href = url.toString();
    });
  }

  const ui = createUI({
    data,
    handlers: {
      onSelectPlace: (id) => selectPlace(id, { fly: true }),
      onSelectDistrict: (id) => selectDistrict(id),
      onSearch: (needle) => searchChanged(needle),
      onClearPlace: () => clearPlace(),
      onLanguageChange: (lang) => {
        ui.applyLanguage(lang);
        mapApi?.setLanguage(lang);
        // Re-apply state-specific brand & dropdown: applyLanguage re-renders
        // data-i18n nodes, so re-assert the Telugu Telangana header & options.
        const brandTitle = document.querySelector(".brand-title");
        const brandSub = document.querySelector(".brand-sub");
        if (brandTitle) {
          brandTitle.textContent =
            state === "ts" ? t(lang, "stateTs") : t(lang, "stateAp");
        }
        if (brandSub) {
          const total =
            data.meta?.total ?? data.districts.reduce((n, d) => n + d.count, 0);
          const subLang = lang;
          brandSub.textContent = `${total} ${t(subLang, "places")} · 3D atlas`;
        }
        const stateSelect = $("state-select");
        if (stateSelect) {
          // Selection box options stay in English on both states.
          const isMobile = window.innerWidth <= 860;
          const apOption = stateSelect.querySelector('option[value="ap"]');
          const tsOption = stateSelect.querySelector('option[value="ts"]');
          if (apOption) apOption.textContent = t("en", isMobile ? "stateApShort" : "stateAp");
          if (tsOption) tsOption.textContent = t("en", isMobile ? "stateTsShort" : "stateTs");
        }
        const stateLabelEl = document.querySelector(".state-label");
        if (stateLabelEl) {
          stateLabelEl.textContent = t("en", "stateLabel");
        }
        const brandMark = document.getElementById("brand-mark");
        if (brandMark) {
          brandMark.textContent = state === "ts" ? "తెల" : "ఆం";
        }
      },
    },
  });

  // ------------------------------------------------------------ map setup
  let mapApi = null;
  const supported = (() => {
    try {
      return Boolean(window.maplibregl) && window.maplibregl.supported?.() !== false;
    } catch {
      return false;
    }
  })();

  if (supported) {
    try {
      mapApi = createMap({
        districts,
        outline,
        places: placesToGeoJSON(data),
        state,
        skipIntro: Boolean(window.location.hash),
        onPlace: (id) => (id ? selectPlace(id, { fly: true }) : clearPlace()),
        onDistrict: (id) => selectDistrict(id),
      });
      mapApi.map.on("load", () => {
        loader.classList.add("is-done");
        setTimeout(() => {
          ui.setHintVisible(true);
        }, 4200);

        // Sponsor card — show only at high level (zoom <= 7) over Bay of Bengal
        const sponsorCard = document.getElementById("sponsor-card");
        function updateSponsorVisibility() {
          const z = mapApi.map.getZoom();
          if (z > 7) {
            sponsorCard.classList.add("hidden");
          } else {
            sponsorCard.classList.remove("hidden");
          }
        }
        updateSponsorVisibility();
        mapApi.map.on("zoom", updateSponsorVisibility);
      });
      mapApi.map.on("error", (event) => {
        // tile hiccups are normal; only log real errors
        if (event?.error && !/tiles|sprite|glyph|network/i.test(event.error.message ?? "")) {
          console.warn(event.error);
        }
      });
    } catch (error) {
      console.error(error);
      mapApi = null;
    }
  }

  if (!mapApi) {
    $("fallback").hidden = false;
    loader.classList.add("is-done");
    ui.setActiveDistrict(null);
    return;
  }

  // --------------------------------------------------------------- 3D view
  $("place-3d")?.addEventListener("click", () => {
    const place = currentPlaceId ? ui.getPlace(currentPlaceId) : null;
    if (place) {
      is3DView = true;
      mapApi.flyToPlace3D(place);
    }
  });

  // ------------------------------------------------------------- routing
  let currentPlaceId = null;
  let currentDistrictId = null;
  let is3DView = false;
  let searchTimer = 0;

  function writeHash(value, { push = true } = {}) {
    const next = value ? `#${value}` : window.location.pathname + window.location.search;
    if (push) history.pushState(null, "", next);
    else history.replaceState(null, "", next);
  }

  function selectPlace(id, { fly = true, fromRoute = false } = {}) {
    const place = ui.getPlace(id);
    if (!place) return;
    currentPlaceId = id;
    ui.renderCard(id);
    ui.closeRail();
    if (fly) {
      // Stay in 3D view (close zoom, high pitch) when clicking places while
      // in 3D view; otherwise use the normal 2D-style fly so the user doesn't
      // zoom back out when switching locations.
      if (is3DView) mapApi.flyToPlace3D(place);
      else mapApi.flyToPlace(place);
    }
    mapApi?.setSelectedPlace(id);
    if (!fromRoute) writeHash(`/place/${id}`);
    const district = ui.getDistrict(place.districtId);
    if (district && district.id !== currentDistrictId) {
      currentDistrictId = district.id;
      ui.setActiveDistrict(district.id);
    }
  }

  function clearPlace() {
    if (!currentPlaceId) return;
    currentPlaceId = null;
    is3DView = false;
    ui.hideCard();
    mapApi?.setSelectedPlace(null);
    writeHash("", { push: false });
  }

  function selectDistrict(id, { fromRoute = false } = {}) {
    const district = ui.getDistrict(id);
    if (!district) return;
    is3DView = false;
    // Toggle: if clicking the already-active district, clear selection
    if (currentDistrictId === id) {
      currentDistrictId = null;
      currentPlaceId = null;
      ui.hideCard();
      mapApi?.setSelectedPlace(null);
      ui.setActiveDistrict(null);
      mapApi.resetView();
      if (!fromRoute) writeHash("");
      return;
    }
    currentDistrictId = id;
    currentPlaceId = null;
    ui.hideCard();
    ui.setActiveDistrict(id);
    const fitPolygon = mapApi.flyToDistrict(id);
    if (!fitPolygon) {
      // proposed districts (Markapuram, Polavaram) have no boundary — frame their places
      mapApi.fitToPlaces(district.places.map((place) => place.coords).filter(Boolean));
    }
    if (!fromRoute) writeHash(`/district/${id}`);
  }

  function searchChanged(needle) {
    window.clearTimeout(searchTimer);
    const all = ui.getAllPlaces();
    if (!needle) {
      mapApi.setPlaceFilter(null);
      return;
    }
    searchTimer = window.setTimeout(() => {
      const matches = all.filter((place) =>
        [place.name, place.nameTe ?? "", place.district.name, place.district.nameTe ?? ""]
          .join(" ")
          .toLowerCase()
          .includes(needle),
      );
      if (!matches.length) {
        mapApi.setPlaceFilter([]);
        return;
      }
      mapApi.setPlaceFilter(matches.map((place) => place.id));
      const coords = matches.map((place) => place.coords).filter(Boolean);
      if (matches.length > 1) mapApi.fitToPlaces(coords);
      else if (coords[0]) mapApi.flyToPlace(matches[0]);
    }, 220);
  }

  function applyRoute() {
    const hash = window.location.hash.replace(/^#/, "");
    const placeMatch = /^\/place\/([\w-]+)$/.exec(hash);
    const districtMatch = /^\/district\/([\w-]+)$/.exec(hash);
    if (placeMatch && ui.getPlace(placeMatch[1])) {
      selectPlace(placeMatch[1], { fly: true, fromRoute: true });
      return;
    }
    if (districtMatch && ui.getDistrict(districtMatch[1])) {
      selectDistrict(districtMatch[1], { fromRoute: true });
      return;
    }
    if (hash === "" || hash === "/") {
      currentPlaceId = null;
      ui.hideCard();
    }
  }

  window.addEventListener("hashchange", applyRoute);
  window.addEventListener("popstate", applyRoute);

  // ------------------------------------------------------------- controls
  const modeButtons = [...document.querySelectorAll("#layer-switch button")];

  function setMode(next) {
    for (const button of modeButtons) {
      button.setAttribute("aria-pressed", button.dataset.mode === next ? "true" : "false");
    }
    mapApi.setMode(next);
    localStorage.setItem("ap.mode", next);
  }

  for (const button of modeButtons) {
    button.addEventListener("click", () => setMode(button.dataset.mode));
  }

  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (currentPlaceId) clearPlace();
      else if (currentDistrictId) {
        currentDistrictId = null;
        ui.setActiveDistrict(null);
        mapApi.resetView();
        writeHash("");
      }
    }
    if (event.key === "/" && document.activeElement !== $("search")) {
      event.preventDefault();
      $("search").focus();
    }
  });

  $("rail-toggle").addEventListener("click", () => {
    // ui.js owns the toggle class; keep the hint out of the way
    ui.setHintVisible(false);
  });

  // Districts slide toggle — mobile only (arrow on left side)
  const districtsToggle = $("districts-toggle");
  const railEl = $("rail");
  if (districtsToggle) {
    districtsToggle.addEventListener("click", () => {
      const isOpen = railEl.classList.toggle("is-open");
      districtsToggle.setAttribute("aria-expanded", isOpen ? "true" : "false");
      ui.setHintVisible(false);
    });
  }

  document.querySelector(".brand")?.addEventListener("click", (event) => {
    event.preventDefault();
    currentPlaceId = null;
    currentDistrictId = null;
    ui.hideCard();
    ui.setActiveDistrict(null);
    mapApi.resetView();
    writeHash("");
  });

  let hintHidden = false;
  mapApi.map.once("dragstart", () => {
    if (!hintHidden) {
      hintHidden = true;
      ui.setHintVisible(false);
    }
  });

  ui.applyLanguage("en");

  // apply state-specific brand text (after i18n so it isn't overridden)
  const brandTitle = document.querySelector(".brand-title");
  const brandSub = document.querySelector(".brand-sub");
  const stateLabelEl = document.querySelector(".state-label");
  const brandMark = document.getElementById("brand-mark");
  const brandLang = ui.getLang();
  if (brandTitle) {
    brandTitle.textContent = state === "ts" ? t(brandLang, "stateTs") : t(brandLang, "stateAp");
  }
  if (brandSub) {
    const total = data.meta?.total ?? data.districts.reduce((n, d) => n + d.count, 0);
    brandSub.textContent = `${total} ${t(brandLang, "places")} · 3D atlas`;
  }
  if (stateLabelEl) {
    // Selection box label stays in English on both states.
    stateLabelEl.textContent = t("en", "stateLabel");
  }
  // Selection box options stay in English on both states.
  if (stateSelect) {
    const isMobile = window.innerWidth <= 860;
    const apOption = stateSelect.querySelector('option[value="ap"]');
    const tsOption = stateSelect.querySelector('option[value="ts"]');
    if (apOption) apOption.textContent = t("en", isMobile ? "stateApShort" : "stateAp");
    if (tsOption) tsOption.textContent = t("en", isMobile ? "stateTsShort" : "stateTs");
  }
  if (brandMark) {
    brandMark.textContent = state === "ts" ? "తెల" : "ఆం";
  }

  setMode(localStorage.getItem("ap.mode") ?? "satellite");
  applyRoute();
  if (!window.location.hash) {
    currentDistrictId = null;
    ui.setActiveDistrict(null);
  }
}

boot().catch((error) => {
  console.error(error);
  const loader = document.getElementById("loader");
  loader?.classList.add("is-done");
});
