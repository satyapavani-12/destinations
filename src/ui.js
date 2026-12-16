// DOM layer: district rail, search results, and the place detail card.
import {
  t,
  placeName,
  districtName,
  secondaryName,
  categoryLabel,
} from "./i18n.js";
import { CATEGORY_GLYPHS } from "./map.js";

const $ = (id) => document.getElementById(id);

export function createUI({ data, handlers }) {
  const els = {
    rail: $("rail"),
    list: $("district-list"),
    railCount: $("rail-count"),
    search: $("search"),
    searchClear: $("search-clear"),
    card: $("place-card"),
    cardClose: $("card-close"),
    photo: $("place-photo"),
    mediaEmpty: $("card-media-empty"),
    mediaGlyph: $("card-media-glyph"),
    districtChip: $("place-district"),
    categoryChip: $("place-category"),
    approxChip: $("place-approx"),
    name: $("place-name"),
    nameTe: $("place-name-te"),
    blurb: $("place-blurb"),
    streetview: $("place-streetview"),
    directions: $("place-directions"),
    wikipedia: $("place-wikipedia"),
    credit: $("place-credit"),
    langToggle: $("lang-toggle"),
    railToggle: $("rail-toggle"),
    hint: $("hint"),
  };

  const districtById = new Map(data.districts.map((district) => [district.id, district]));
  const placeById = new Map();
  for (const district of data.districts) {
    for (const place of district.places) {
      placeById.set(place.id, { ...place, district });
    }
  }

  let lang = "en";
  let activeDistrictId = null;
  let currentPlaceId = null;
  let query = "";

  const allPlaces = [...placeById.values()];

  // ------------------------------------------------------------- language
  function applyLanguage(next) {
    lang = next;
    document.body.dataset.lang = lang;
    document.documentElement.lang = lang;
    els.langToggle.textContent = lang === "en" ? "తెలుగు" : "English";

    for (const node of document.querySelectorAll("[data-i18n]")) {
      node.textContent = t(lang, node.dataset.i18n);
    }
    for (const node of document.querySelectorAll("[data-i18n-placeholder]")) {
      node.placeholder = t(lang, node.dataset.i18nPlaceholder);
    }
    for (const node of document.querySelectorAll("[data-i18n-aria]")) {
      node.setAttribute("aria-label", t(lang, node.dataset.i18nAria));
    }
    renderRail();
    if (currentPlaceId) renderCard(currentPlaceId, { keepPhoto: true });
  }

  // ----------------------------------------------------------------- rail
  function placeMatches(place, needle) {
    if (!needle) return true;
    const haystack = [
      place.name,
      place.nameTe ?? "",
      place.district.name,
      place.district.nameTe ?? "",
      categoryLabel("en", place.category),
      categoryLabel("te", place.category),
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(needle);
  }

  function renderPlaceItem(place) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "place-item";
    button.innerHTML = `
      <span class="place-dot" style="--dot: var(--cat-${place.category}, #9aa7ae)"></span>
      <span class="place-text">
        <span class="place-name"></span>
        <span class="place-meta"></span>
      </span>`;
    button.querySelector(".place-name").textContent = placeName(lang, place);
    button.querySelector(".place-meta").textContent = [
      categoryLabel(lang, place.category),
      place.precision !== "exact" ? t(lang, "approximate") : "",
    ]
      .filter(Boolean)
      .join(" · ");
    button.addEventListener("click", () => handlers.onSelectPlace?.(place.id, { fromRail: true }));
    item.append(button);
    return item;
  }

  function renderDistrictItem(district) {
    const isActive = district.id === activeDistrictId;
    const item = document.createElement("li");
    item.className = "district-row";
    item.dataset.district = district.id;

    const button = document.createElement("button");
    button.type = "button";
    button.className = "district-item";
    button.setAttribute("aria-current", isActive ? "true" : "false");
    button.setAttribute("aria-expanded", isActive ? "true" : "false");

    const index = document.createElement("span");
    index.className = "district-index";
    index.textContent = String(district.index).padStart(2, "0");

    const nameWrap = document.createElement("span");
    nameWrap.className = "district-name";
    const nameEn = document.createElement("span");
    nameEn.className = "district-name-en";
    nameEn.textContent = districtName(lang, district);
    nameWrap.append(nameEn);
    const alt = secondaryName(lang, district);
    if (alt) {
      const altNode = document.createElement("span");
      altNode.className = "district-name-te";
      altNode.setAttribute("lang", lang === "en" ? "te" : "en");
      altNode.textContent = alt;
      nameWrap.append(altNode);
    }

    const count = document.createElement("span");
    count.className = "district-count";
    count.textContent = district.count;

    button.append(index, nameWrap, count);
    button.addEventListener("click", () => handlers.onSelectDistrict?.(district.id));
    item.append(button);

    if (isActive) {
      const places = document.createElement("ul");
      places.className = "place-list";
      for (const place of district.places) places.append(renderPlaceItem(place));
      item.append(places);
    }
    return item;
  }

  function renderRail() {
    els.list.replaceChildren();
    const needle = query.trim().toLowerCase();

    if (needle) {
      const matches = allPlaces.filter((place) => placeMatches(place, needle));
      els.railCount.textContent = `${matches.length} / ${allPlaces.length}`;
      if (!matches.length) {
        const empty = document.createElement("li");
        empty.className = "rail-empty";
        empty.textContent = t(lang, "searchNoResults");
        els.list.append(empty);
        return;
      }
      for (const place of matches.slice(0, 60)) {
        const item = document.createElement("li");
        item.className = "district-row";
        const button = document.createElement("button");
        button.type = "button";
        button.className = "district-item search-hit";
        button.innerHTML = `
          <span class="place-dot" style="--dot: var(--cat-${place.category}, #9aa7ae)"></span>
          <span class="district-name">
            <span class="district-name-en"></span>
            <span class="district-name-te"></span>
          </span>
          <span class="district-count"></span>`;
        button.querySelector(".district-name-en").textContent = placeName(lang, place);
        button.querySelector(".district-name-te").textContent = districtName(
          lang,
          place.district,
        );
        button.querySelector(".district-count").textContent = place.district.count;
        button.addEventListener("click", () =>
          handlers.onSelectPlace?.(place.id, { fromRail: true }),
        );
        item.append(button);
        els.list.append(item);
      }
      return;
    }

    els.railCount.textContent = `${data.districts.length} · ${data.meta.total}`;
    for (const district of data.districts) els.list.append(renderDistrictItem(district));
  }

  function setActiveDistrict(id) {
    activeDistrictId = id;
    renderRail();
    if (!id) return;
    const row = els.list.querySelector(`[data-district="${id}"] .district-item`);
    row?.scrollIntoView({ block: "start" });
  }

  // ----------------------------------------------------------------- card
  function renderCard(placeId, { keepPhoto = false } = {}) {
    const place = placeById.get(placeId);
    if (!place) return;
    currentPlaceId = placeId;

    const photo = place.photo;
    if (photo) {
      if (!keepPhoto || els.photo.getAttribute("src") !== photo.src) {
        els.photo.src = photo.src;
      }
      els.photo.alt = `${placeName("en", place)}, ${place.district.name} district`;
      els.photo.hidden = false;
      els.mediaEmpty.hidden = true;
    } else {
      els.photo.hidden = true;
      els.photo.removeAttribute("src");
      els.mediaEmpty.hidden = false;
      els.mediaGlyph.textContent = CATEGORY_GLYPHS[place.category] ?? "📍";
    }

    els.districtChip.textContent = districtName(lang, place.district);
    els.categoryChip.textContent = categoryLabel(lang, place.category);
    els.approxChip.hidden = place.precision === "exact";

    els.name.textContent = placeName(lang, place);
    const alt = secondaryName(lang, place);
    els.nameTe.textContent = alt;
    els.nameTe.hidden = !alt;
    els.nameTe.setAttribute("lang", lang === "en" ? "te" : "en");

    const blurb = lang === "te" && place.blurbTe ? place.blurbTe : place.blurb;
    els.blurb.textContent = blurb ?? "";
    els.blurb.hidden = !blurb;

    if (place.coords) {
      const [lon, lat] = place.coords;
      els.streetview.href = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lon}`;
      els.directions.href = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`;
    } else {
      els.streetview.removeAttribute("href");
      els.directions.removeAttribute("href");
    }

    const wiki = place.links?.wikipedia;
    els.wikipedia.hidden = !wiki;
    if (wiki) els.wikipedia.href = wiki;

    if (photo?.credit) {
      // Commons sometimes returns "See below" as the artist credit; drop it
      // so the line reads cleanly as "<License> · Wikimedia Commons".
      const credit = photo.credit
        .replace(/^see below,\s*/i, "")
        .replace(/^see below\s*/i, "")
        .trim();
      const label = credit ? `${credit}` : "Wikimedia Commons";
      els.credit.replaceChildren();
      els.credit.append(document.createTextNode(`Photo: ${label}`));
      if (photo.page) {
        const link = document.createElement("a");
        link.href = photo.page;
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = "source";
        els.credit.append(document.createTextNode(" · "), link);
      }
    } else if (photo) {
      const fallback = photo.source?.startsWith("openverse")
        ? "Openverse"
        : "Wikimedia Commons";
      els.credit.textContent = `Photo: ${fallback}`;
      if (photo.page) {
        const link = document.createElement("a");
        link.href = photo.page;
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = "source";
        els.credit.append(document.createTextNode(" · "), link);
      }
    } else {
      els.credit.textContent = "";
    }

    els.card.hidden = false;
  }

  function hideCard() {
    currentPlaceId = null;
    els.card.hidden = true;
  }

  // ------------------------------------------------------------------ wire
  els.cardClose.addEventListener("click", () => handlers.onClearPlace?.());

  els.search.addEventListener("input", (event) => {
    query = event.target.value;
    els.searchClear.hidden = !query;
    renderRail();
    handlers.onSearch?.(query.trim().toLowerCase());
  });

  els.searchClear.addEventListener("click", () => {
    query = "";
    els.search.value = "";
    els.searchClear.hidden = true;
    renderRail();
    handlers.onSearch?.("");
    els.search.focus();
  });

  els.langToggle.addEventListener("click", () => {
    handlers.onLanguageChange?.(lang === "en" ? "te" : "en");
  });

  els.railToggle?.addEventListener("click", () => {
    const open = els.rail.classList.toggle("is-open");
    els.railToggle.setAttribute("aria-expanded", open ? "true" : "false");
  });

  els.card.addEventListener("click", (event) => event.stopPropagation());

  return {
    applyLanguage,
    renderRail,
    setActiveDistrict,
    renderCard,
    hideCard,
    getPlace: (id) => placeById.get(id),
    getDistrict: (id) => districtById.get(id),
    getAllPlaces: () => allPlaces,
    setHintVisible: (visible) => els.hint.classList.toggle("is-hidden", !visible),
    closeRail: () => {
      els.rail.classList.remove("is-open");
      els.railToggle?.setAttribute("aria-expanded", "false");
      const districtsToggle = document.getElementById("districts-toggle");
      if (districtsToggle) districtsToggle.setAttribute("aria-expanded", "false");
    },
    getLang: () => lang,
  };
}
