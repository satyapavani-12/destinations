// MapLibre setup: 3D terrain, satellite/terrain/street modes, district polygons,
// 228 place markers with clustering, camera choreography.
const GLYPHS = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";
const VECTOR = "https://tiles.openfreemap.org/planet";
const SATELLITE =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const DEM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";

const AP_CENTER = [79.74, 15.6];
const AP_ZOOM_INTRO = 5.1;

export const CATEGORY_COLORS = {
  temple: "#eab45f",
  beach: "#7ec8e3",
  waterfall: "#6fd3c7",
  fort: "#d08a6a",
  cave: "#b39ddb",
  wildlife: "#8bc77a",
  hill: "#b9c99b",
  lake: "#5fa8d3",
  museum: "#c7a2c0",
  craft: "#e4a0b7",
  other: "#9aa7ae",
};

export const CATEGORY_GLYPHS = {
  temple: "🛕",
  beach: "🏖️",
  waterfall: "💧",
  fort: "🏰",
  cave: "🕳️",
  wildlife: "🐅",
  hill: "⛰️",
  lake: "🌊",
  museum: "🏛️",
  craft: "🧵",
  other: "📍",
};

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const SKY_BASE = {
  "sky-color": "#0a141b",
  "horizon-color": "#2b3f47",
  "fog-color": "#0a141b",
  "sky-horizon-blend": 0.6,
  "horizon-fog-blend": 0.5,
  "fog-ground-blend": 0.4,
  "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 4, 0.9, 8, 0.4, 12, 0],
};

function buildStyle({ districts, outline, places }) {
  // District names are drawn from their polylabel anchor points (computed in
  // tools/districts.mjs) so coastal districts do not label themselves in the sea.
  const districtLabels = {
    type: "FeatureCollection",
    features: districts.features
      .filter((feature) => Array.isArray(feature.properties.label))
      .map((feature) => ({
        type: "Feature",
        properties: {
          name: feature.properties.name,
          nameTe: feature.properties.nameTe,
          count: feature.properties.count,
        },
        geometry: {
          type: "Point",
          coordinates: feature.properties.label,
        },
      })),
  };

  return {
    version: 8,
    name: "AP Explorer",
    glyphs: GLYPHS,
    sources: {
      ofm: {
        type: "vector",
        url: VECTOR,
        attribution:
          '© <a href="https://openfreemap.org">OpenFreeMap</a> · © OpenStreetMap contributors',
      },
      satellite: {
        type: "raster",
        tiles: [SATELLITE],
        tileSize: 256,
        // Esri has no imagery at z19 in many rural areas (returns a
        // "Map data not yet available" placeholder); overzoom z18 instead.
        maxzoom: 18,
        attribution: "Imagery © Esri, Maxar, Earthstar Geographics",
      },
      dem: {
        type: "raster-dem",
        tiles: [DEM],
        encoding: "terrarium",
        tileSize: 256,
        maxzoom: 13,
      },
      demHillshade: {
        type: "raster-dem",
        tiles: [DEM],
        encoding: "terrarium",
        tileSize: 256,
        maxzoom: 13,
      },
      districts: { type: "geojson", data: districts, promoteId: "id" },
      districtLabels: { type: "geojson", data: districtLabels },
      outline: { type: "geojson", data: outline },
      places: {
        type: "geojson",
        data: places,
        cluster: true,
        clusterRadius: 42,
        clusterMaxZoom: 9,
      },
    },
    sky: { ...SKY_BASE },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": "#071115" } },

      {
        id: "satellite",
        type: "raster",
        source: "satellite",
        paint: {
          "raster-opacity": 0.96,
          "raster-saturation": -0.08,
          "raster-contrast": 0.04,
        },
      },

      {
        id: "water",
        type: "fill",
        source: "ofm",
        "source-layer": "water",
        paint: { "fill-color": "#0d2b35", "fill-opacity": 0.92 },
      },
      {
        id: "landcover",
        type: "fill",
        source: "ofm",
        "source-layer": "landcover",
        paint: {
          "fill-color": [
            "match",
            ["get", "class"],
            "wood",
            "#0c211c",
            "grass",
            "#122a21",
            "farmland",
            "#14251f",
            "#0e1c1d",
          ],
          "fill-opacity": 0.6,
        },
      },
      {
        id: "hillshade",
        type: "hillshade",
        source: "demHillshade",
        paint: {
          "hillshade-exaggeration": 0.55,
          "hillshade-shadow-color": "#04080a",
          "hillshade-highlight-color": "#5d7a6d",
          "hillshade-accent-color": "#0a171b",
        },
      },

      {
        id: "district-fill",
        type: "fill",
        source: "districts",
        paint: {
          "fill-color": [
            "case",
            ["boolean", ["feature-state", "active"], false],
            "#eab45f",
            "#5b7d84",
          ],
          "fill-opacity": [
            "case",
            ["boolean", ["feature-state", "active"], false],
            0.11,
            ["boolean", ["feature-state", "hover"], false],
            0.09,
            0.03,
          ],
        },
      },
      {
        id: "district-line",
        type: "line",
        source: "districts",
        paint: {
          "line-color": [
            "case",
            ["boolean", ["feature-state", "active"], false],
            "#f6cd8a",
            ["boolean", ["feature-state", "hover"], false],
            "rgba(234,180,95,0.75)",
            "rgba(126,166,176,0.5)",
          ],
          "line-width": [
            "case",
            ["boolean", ["feature-state", "active"], false],
            2.2,
            1,
          ],
          "line-blur": 0.4,
        },
      },
      {
        id: "state-line",
        type: "line",
        source: "outline",
        paint: {
          "line-color": "rgba(246,205,138,0.62)",
          "line-width": ["interpolate", ["linear"], ["zoom"], 4, 1.1, 8, 1.8, 12, 2.4],
          "line-blur": 0.3,
        },
      },

      {
        id: "roads",
        type: "line",
        source: "ofm",
        "source-layer": "transportation",
        minzoom: 7,
        paint: {
          "line-color": [
            "match",
            ["get", "class"],
            "motorway",
            "#e0a75f",
            "trunk",
            "#c9a06a",
            "primary",
            "#8ea3aa",
            "#5d737c",
          ],
          "line-opacity": ["interpolate", ["linear"], ["zoom"], 7, 0.35, 11, 0.6],
          "line-width": ["interpolate", ["linear"], ["zoom"], 7, 0.5, 12, 2, 16, 4],
        },
      },

      {
        id: "buildings",
        type: "fill-extrusion",
        source: "ofm",
        "source-layer": "building",
        minzoom: 13.5,
        paint: {
          // Warm sandstone / stone tones so buildings look like real structures
          // instead of crude black boxes when the camera gets close.
          "fill-extrusion-color": [
            "interpolate",
            ["linear"],
            ["coalesce", ["get", "render_height"], 8],
            0,
            "#d9c099",
            20,
            "#e3cfa8",
            60,
            "#c8a97f",
            120,
            "#b59168",
            300,
            "#8d6e63",
          ],
          "fill-extrusion-height": ["coalesce", ["get", "render_height"], 8],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
          "fill-extrusion-opacity": 0.92,
        },
      },

      {
        id: "district-label",
        type: "symbol",
        source: "districtLabels",
        minzoom: 5.2,
        maxzoom: 9.6,
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["Noto Sans Regular"],
          "text-transform": "uppercase",
          "text-letter-spacing": 0.16,
          "text-size": ["interpolate", ["linear"], ["zoom"], 5.2, 10, 8, 13],
          "text-max-width": 8,
          "text-padding": 6,
        },
        paint: {
          "text-color": "rgba(242,236,226,0.62)",
          "text-halo-color": "rgba(5,9,12,0.85)",
          "text-halo-width": 1.6,
        },
      },

      {
        id: "places-cluster",
        type: "circle",
        source: "places",
        filter: ["has", "point_count"],
        paint: {
          "circle-color": "rgba(234,180,95,0.94)",
          "circle-radius": ["interpolate", ["linear"], ["get", "point_count"], 2, 11, 10, 15, 25, 19],
          "circle-stroke-color": "rgba(10,16,21,0.9)",
          "circle-stroke-width": 1.6,
          "circle-opacity": 0.94,
        },
      },
      {
        id: "places-cluster-count",
        type: "symbol",
        source: "places",
        filter: ["has", "point_count"],
        layout: {
          "text-field": ["get", "point_count_abbreviated"],
          "text-font": ["Noto Sans Regular"],
          "text-size": ["interpolate", ["linear"], ["get", "point_count"], 2, 10, 25, 12],
        },
        paint: { "text-color": "#1d1408" },
      },

      {
        id: "places-halo",
        type: "circle",
        source: "places",
        filter: ["!", ["has", "point_count"]],
        paint: {
          "circle-color": ["get", "color"],
          // Dots grow up to zoom 14, then shrink past it so they don't overwhelm
          // the 3D close-up view of buildings.
          "circle-radius": [
            "interpolate",
            ["linear"],
            ["zoom"],
            9,
            8,
            12,
            14,
            14,
            10,
            18,
            4,
          ],
          "circle-opacity": [
            "interpolate",
            ["linear"],
            ["zoom"],
            9,
            0.16,
            14,
            0.12,
            18,
            0.05,
          ],
        },
      },
      {
        id: "places-dot",
        type: "circle",
        source: "places",
        filter: ["!", ["has", "point_count"]],
        paint: {
          "circle-color": ["get", "color"],
          "circle-radius": [
            "interpolate",
            ["linear"],
            ["zoom"],
            8.5,
            3,
            12,
            4.5,
            14,
            3,
            18,
            1.5,
          ],
          "circle-stroke-color": "rgba(7,12,16,0.9)",
          "circle-stroke-width": 1.2,
        },
      },
      {
        id: "places-selected",
        type: "circle",
        source: "places",
        filter: ["==", ["get", "id"], ""],
        paint: {
          "circle-color": "#f6cd8a",
          "circle-radius": [
            "interpolate",
            ["linear"],
            ["zoom"],
            9,
            6,
            12,
            10,
            14,
            7,
            18,
            3,
          ],
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2,
          "circle-opacity": 1,
        },
      },
      {
        id: "places-label",
        type: "symbol",
        source: "places",
        minzoom: 10.6,
        filter: ["!", ["has", "point_count"]],
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["Noto Sans Regular"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 10.6, 10.5, 14, 12.5],
          "text-offset": [0, 1.15],
          "text-anchor": "top",
          "text-max-width": 9,
          "text-padding": 3,
          "text-optional": true,
        },
        paint: {
          "text-color": "rgba(247,242,234,0.92)",
          "text-halo-color": "rgba(5,9,12,0.88)",
          "text-halo-width": 1.6,
        },
      },
    ],
  };
}

function bboxOfGeometry(geometry) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  const walk = (coords) => {
    if (typeof coords[0] === "number") {
      box[0] = Math.min(box[0], coords[0]);
      box[1] = Math.min(box[1], coords[1]);
      box[2] = Math.max(box[2], coords[0]);
      box[3] = Math.max(box[3], coords[1]);
      return;
    }
    for (const child of coords) walk(child);
  };
  walk(geometry.coordinates);
  return box;
}

export function createMap({ districts, outline, places, skipIntro = false, onPlace, onDistrict }) {
  const map = new maplibregl.Map({
    container: "map",
    style: buildStyle({ districts, outline, places }),
    center: AP_CENTER,
    zoom: AP_ZOOM_INTRO,
    pitch: 0,
    bearing: 0,
    maxPitch: 78,
    minZoom: 4,
    maxZoom: 18,
    antialias: true,
    attributionControl: false,
    dragRotate: true,
    pitchWithRotate: true,
  });

  map.addControl(
    new maplibregl.NavigationControl({ visualizePitch: true, showZoom: true, showCompass: true }),
    "top-right",
  );
  map.addControl(new maplibregl.ScaleControl({ maxWidth: 90, unit: "metric" }), "bottom-right");

  // handy for debugging and for the user's console
  window.__apMap = map;

  let activeDistrictId = null;
  let hoveredDistrictId = null;
  let styleReady = false;
  let pendingMode = null;
  let currentMode = "satellite";

  const placeLayerIds = ["places-halo", "places-dot", "places-label"];

  // Camera and feature-state calls throw until the style finishes loading, and
  // deep links can arrive before that. Queue anything that needs the style.
  const whenReady = (fn) => {
    if (styleReady) fn();
    else map.once("load", fn);
  };

  const setFeatureState = (id, key, value) => {
    if (id == null || !styleReady) return;
    map.setFeatureState({ source: "districts", id }, { [key]: value });
  };

  let lang = "en";

  function escapeHtml(value) {
    return String(value ?? "").replace(
      /[&<>"']/g,
      (char) =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char],
    );
  }

  function setLanguage(next) {
    lang = next;
    if (!styleReady) return;
    const pick = (base, alt) =>
      lang === "te"
        ? ["coalesce", ["get", alt], ["get", base]]
        : ["get", base];
    map.setLayoutProperty("district-label", "text-field", pick("name", "nameTe"));
    map.setLayoutProperty("places-label", "text-field", pick("name", "nameTe"));
  }

  map.on("load", () => {
    styleReady = true;
    setLanguage(lang);
    setMode(pendingMode ?? "satellite");
    if (skipIntro) {
      homeView({ animate: false });
      return;
    }
    map.jumpTo({ center: AP_CENTER, zoom: 4.4, pitch: 0, bearing: 0 });
    window.setTimeout(() => homeView({ animate: !reducedMotion }), 380);
  });

  // One definition of "the whole state", used by the intro and by Escape.
  function homeView({ animate = true } = {}) {
    const [minX, minY, maxX, maxY] = bboxOfGeometry(outline);
    const bounds = [
      [minX, minY],
      [maxX, maxY],
    ];
    // Settle the framing flat first (fitBounds is authoritative), then tilt a
    // little; a heavy pitch would throw the northern districts out of frame.
    if (!animate) {
      map.fitBounds(bounds, { padding: homePadding(), duration: 0, pitch: 0, bearing: 0 });
      map.easeTo({ pitch: 22, bearing: -5, duration: 0 });
      return;
    }
    map.fitBounds(bounds, {
      padding: homePadding(),
      duration: 2100,
      pitch: 0,
      bearing: 0,
      easing: (t) => 1 - (1 - t) ** 3,
    });
    map.once("moveend", () => {
      map.easeTo({ pitch: 22, bearing: -5, duration: 1500, easing: (t) => 1 - (1 - t) ** 3 });
    });
  }

  function homePadding() {
    const wide = window.innerWidth > 860;
    return {
      top: wide ? 130 : 90,
      bottom: wide ? 70 : 170,
      left: wide ? 336 : 32,
      right: wide ? 56 : 32,
    };
  }

  // ---------------------------------------------------------------- modes
  const modes = {
    satellite: {
      satellite: true,
      water: true,
      landcover: true,
      hillshade: true,
      buildings: true,
      exaggeration: 1.35,
      roads: "rgba(255,255,255,0.34)",
      background: "#071115",
    },
    terrain: {
      satellite: false,
      water: true,
      landcover: true,
      hillshade: true,
      buildings: false,
      exaggeration: 1.55,
      roads: "#5d737c",
      background: "#0a151a",
    },
    streets: {
      satellite: false,
      water: true,
      landcover: false,
      hillshade: false,
      buildings: true,
      exaggeration: 1.3,
      roads: "#7d949c",
      background: "#0b141a",
    },
  };

  function setMode(mode) {
    const nextMode = modes[mode] ? mode : "satellite";
    currentMode = nextMode;
    if (!styleReady) {
      pendingMode = nextMode;
      return;
    }
    const config = modes[nextMode];
    const visibility = (id, visible) =>
      map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");

    visibility("satellite", config.satellite);
    visibility("water", config.water);
    visibility("landcover", config.landcover);
    visibility("hillshade", config.hillshade);
    visibility("buildings", config.buildings);
    map.setPaintProperty("bg", "background-color", config.background);
    map.setPaintProperty("roads", "line-color", config.roads);
    if (!config.satellite) {
      map.setPaintProperty("roads", "line-opacity", 0.75);
    } else {
      map.setPaintProperty("roads", "line-opacity", 0.9);
    }
    map.setTerrain({ source: "dem", exaggeration: config.exaggeration });
  }

  // ------------------------------------------------------------ districts
  const districtPopup = new maplibregl.Popup({
    closeButton: false,
    closeOnClick: false,
    offset: 12,
    className: "district-tip",
  });

  map.on("mousemove", "district-fill", (event) => {
    const feature = event.features?.[0];
    if (!feature) return;
    map.getCanvas().style.cursor = "pointer";
    if (hoveredDistrictId !== feature.id) {
      setFeatureState(hoveredDistrictId, "hover", false);
      hoveredDistrictId = feature.id;
      setFeatureState(hoveredDistrictId, "hover", true);
    }
    const { name, nameTe, count } = feature.properties;
    const title = lang === "te" && nameTe ? nameTe : name;
    districtPopup
      .setLngLat(event.lngLat)
      .setHTML(
        `<strong>${escapeHtml(title)}</strong><br><span style="opacity:.65">${count} ${lang === "te" ? "ప్రదేశాలు" : "places"}</span>`,
      )
      .addTo(map);
  });

  map.on("mouseleave", "district-fill", () => {
    map.getCanvas().style.cursor = "";
    setFeatureState(hoveredDistrictId, "hover", false);
    hoveredDistrictId = null;
    districtPopup.remove();
  });

  map.on("click", "district-fill", (event) => {
    const feature = event.features?.[0];
    if (!feature) return;
    // A place pin on top of the district should win the click.
    const placeHit = map.queryRenderedFeatures(event.point, {
      layers: [...placeLayerIds, "places-cluster"],
    });
    if (placeHit.length) return;
    onDistrict?.(feature.properties.id);
  });

  // --------------------------------------------------------------- places
  const placePopup = new maplibregl.Popup({
    closeButton: false,
    closeOnClick: false,
    offset: 10,
  });

  map.on("mousemove", "places-dot", (event) => {
    const feature = event.features?.[0];
    if (!feature) return;
    map.getCanvas().style.cursor = "pointer";
    placePopup
      .setLngLat(feature.geometry.coordinates)
      .setHTML(`<strong>${escapeHtml(feature.properties.name)}</strong>`)
      .addTo(map);
  });

  map.on("mouseleave", "places-dot", () => {
    map.getCanvas().style.cursor = "";
    placePopup.remove();
  });

  for (const layerId of [...placeLayerIds, "places-cluster"]) {
    map.on("click", layerId, (event) => {
      const feature = event.features?.[0];
      if (!feature) return;
      if (feature.properties.cluster) {
        const clusterId = feature.properties.cluster_id;
        map
          .getSource("places")
          .getClusterExpansionZoom(clusterId)
          .then((zoom) => {
            map.easeTo({
              center: feature.geometry.coordinates,
              zoom: Math.max(zoom + 0.2, map.getZoom() + 0.5),
              duration: reducedMotion ? 0 : 700,
            });
          })
          .catch(() => {});
        return;
      }
      onPlace?.(feature.properties.id);
    });
  }

  map.on("click", (event) => {
    const hits = map.queryRenderedFeatures(event.point, {
      layers: ["district-fill", ...placeLayerIds, "places-cluster"],
    });
    if (!hits.length) onPlace?.(null);
  });

  // -------------------------------------------------------------- camera
  function flyToPlace(place) {
    if (!place?.coords) return;
    whenReady(() => {
      const options = {
        center: place.coords,
        // Don't over-zoom: use a moderate level so the whole place stays in view
        zoom: place.precision === "exact" ? 11.5 : 10.5,
        pitch: place.precision === "exact" ? 42 : 40,
        bearing: -16,
      };
      if (reducedMotion) map.jumpTo(options);
      else map.flyTo({ ...options, duration: 2600, curve: 1.55, essential: true });
    });
  }

  // Fly to a place with a dramatic low-angle 3D camera so buildings stand out.
  // Centers exactly on the landmark coordinates with a steep pitch for a
  // dramatic "building pops up" 3D view.
  function flyToPlace3D(place) {
    if (!place?.coords) return;
    const [lng, lat] = place.coords;
    // Guard against malformed coords: must be two finite numbers [lng, lat].
    if (typeof lng !== "number" || typeof lat !== "number" || !isFinite(lng) || !isFinite(lat)) {
      console.warn(`flyToPlace3D: invalid coords for ${place.id}:`, place.coords);
      return;
    }
    whenReady(() => {
      const options = {
        center: [lng, lat],
        // Closer zoom + steeper pitch for a dramatic "building pops up" 3D view.
        zoom: place.precision === "exact" ? 15.2 : 14.2,
        pitch: place.precision === "exact" ? 68 : 62,
        bearing: -20,
      };
      if (reducedMotion) map.jumpTo(options);
      else map.flyTo({ ...options, duration: 2600, curve: 1.55, essential: true });
    });
  }

  function flyToDistrict(districtId) {
    const feature = districts.features.find((f) => f.properties.id === districtId);
    if (!feature) return false;

    whenReady(() => {
      // clear previous
      setFeatureState(activeDistrictId, "active", false);
      activeDistrictId = districtId;
      setFeatureState(activeDistrictId, "active", true);

      const [minX, minY, maxX, maxY] = bboxOfGeometry(feature.geometry);
      const wide = window.innerWidth > 860;
      map.fitBounds(
        [
          [minX, minY],
          [maxX, maxY],
        ],
        {
          padding: { top: wide ? 120 : 90, bottom: wide ? 170 : 240, left: wide ? 350 : 28, right: 56 },
          pitch: 40,
          bearing: -8,
          duration: reducedMotion ? 0 : 1900,
          easing: (t) => 1 - (1 - t) ** 3,
        },
      );
    });
    return true;
  }

  function focusPlaceWithoutMoving(place) {
    // highlight a place without a full camera move (used by search results)
    if (!place?.coords) return;
    map.easeTo({
      center: place.coords,
      zoom: Math.max(map.getZoom(), 11.5),
      duration: reducedMotion ? 0 : 900,
    });
  }

  function resetView() {
    whenReady(() => {
      setFeatureState(activeDistrictId, "active", false);
      activeDistrictId = null;
      homeView({ animate: !reducedMotion });
    });
  }

  function setPlaceFilter(ids) {
    whenReady(() => {
      if (!ids) {
        for (const layerId of placeLayerIds)
          map.setFilter(layerId, ["!", ["has", "point_count"]]);
        map.setFilter("places-cluster", ["has", "point_count"]);
        return;
      }
      const filter = ["in", ["get", "id"], ["literal", ids]];
      map.setFilter("places-halo", ["all", ["!", ["has", "point_count"]], filter]);
      map.setFilter("places-dot", ["all", ["!", ["has", "point_count"]], filter]);
      map.setFilter("places-label", ["all", ["!", ["has", "point_count"]], filter]);
      map.setFilter("places-cluster", ["==", ["get", "point_count"], -1]); // hide clusters
    });
  }

  function fitToPlaces(coordsList) {
    if (!coordsList.length) return;
    whenReady(() => {
      const bounds = coordsList.reduce(
        (acc, coords) => acc.extend(coords),
        new maplibregl.LngLatBounds(coordsList[0], coordsList[0]),
      );
      map.fitBounds(bounds, {
        padding: { top: 120, bottom: 140, left: 60, right: 60 },
        maxZoom: 12.5,
        duration: reducedMotion ? 0 : 1400,
      });
    });
  }

  function setSelectedPlace(id) {
    whenReady(() => {
      map.setFilter(
        "places-selected",
        id
          ? ["all", ["!", ["has", "point_count"]], ["==", ["get", "id"], id]]
          : ["==", ["get", "id"], ""],
      );
    });
  }

  return {
    map,
    setMode,
    setLanguage,
    flyToPlace,
    flyToDistrict,
    focusPlaceWithoutMoving,
    resetView,
    setPlaceFilter,
    setSelectedPlace,
    fitToPlaces,
    flyToPlace,
    flyToPlace3D,
    getLanguage: () => lang,
  };
}
