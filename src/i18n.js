// UI strings + place-name resolution for English and Telugu.
export const STRINGS = {
  en: {
    brand: "Andhra Pradesh",
    brandSub: "228 places · 3D atlas",
    searchPlaceholder: "Search 228 places…",
    viewLabel: "Map view",
    satellite: "Satellite",
    terrain: "Terrain",
    streets: "Streets",
    districts: "Districts",
    railNote: "Pick a district to fly in, then tap a place.",
    noPhoto: "Photo not available",
    approximate: "Approximate location",
    streetView: "Street View",
    directions: "Directions",
    wikipedia: "Wikipedia",
    hint: "Drag to tilt · scroll to zoom · click a district",
    loading: "Loading 228 places…",
    fallbackTitle: "3D view unavailable",
    fallbackBody:
      "This browser or device does not support WebGL, which the 3D map needs. All 228 destinations are still listed in the district rail.",
    builtWith: "Built with MapLibre",
    places: "places",
    place: "place",
    searchNoResults: "No place matches that search",
    showAll: "Show all",
    categoryAll: "All",
    catTemple: "Temple",
    catBeach: "Beach",
    catWaterfall: "Waterfall",
    catFort: "Fort",
    catCave: "Cave",
    catWildlife: "Wildlife",
    catHill: "Hill",
    catLake: "Lake",
    catMuseum: "Museum",
    catCraft: "Craft",
    catOther: "Other",
  },
  te: {
    brand: "ఆంధ్రప్రదేశ్",
    brandSub: "228 ప్రదేశాలు · 3D",
    searchPlaceholder: "228 ప్రదేశాల్లో వెతకండి…",
    viewLabel: "మ్యాప్ వీక్షణ",
    satellite: "ఉపగ్రహం",
    terrain: "భూభాగం",
    streets: "వీధులు",
    districts: "జిల్లాలు",
    railNote: "జిల్లాను ఎంచుకోండి, తర్వాత ప్రదేశాన్ని తట్టండి.",
    noPhoto: "ఫోటో అందుబాటులో లేదు",
    approximate: "సుమారు స్థానం",
    streetView: "స్ట్రీట్ వ్యూ",
    directions: "దారి",
    wikipedia: "వికీపీడియా",
    hint: "లాగి తిప్పండి · స్క్రోల్ · జిల్లాను నొక్కండి",
    loading: "228 ప్రదేశాలు లోడ్ అవుతున్నాయి…",
    fallbackTitle: "3D వీక్షణ అందుబాటులో లేదు",
    fallbackBody:
      "ఈ బ్రౌజర్ WebGLకు మద్దతు ఇవ్వదు. అయినా 228 ప్రదేశాల జాబితా జిల్లాల పట్టికలో ఉంది.",
    builtWith: "MapLibre తో నిర్మించబడింది",
    places: "ప్రదేశాలు",
    place: "ప్రదేశం",
    searchNoResults: "ఈ శోధనకు ప్రదేశం లేదు",
    showAll: "అన్నీ చూపించు",
    categoryAll: "అన్నీ",
    catTemple: "దేవాలయం",
    catBeach: "సముద్ర తీరం",
    catWaterfall: "జలపాతం",
    catFort: "కోట",
    catCave: "గుహ",
    catWildlife: "వన్యప్రాణి",
    catHill: "కొండ",
    catLake: "జలాశయం",
    catMuseum: "మ్యూజియం",
    catCraft: "హస్తకళ",
    catOther: "ఇవి ఇతర",
  },
};

export const CATEGORY_LABELS = {
  en: {
    temple: "Temple",
    beach: "Beach",
    waterfall: "Waterfall",
    fort: "Fort",
    cave: "Cave",
    wildlife: "Wildlife",
    hill: "Hills",
    lake: "Water",
    museum: "Museum",
    craft: "Craft",
    other: "Place",
  },
  te: {
    temple: "దేవాలయం",
    beach: "సముద్ర తీరం",
    waterfall: "జలపాతం",
    fort: "కోట",
    cave: "గుహ",
    wildlife: "వన్యప్రాణి",
    hill: "కొండలు",
    lake: "జలాశయం",
    museum: "మ్యూజియం",
    craft: "హస్తకళ",
    other: "ప్రదేశం",
  },
};

export function t(lang, key) {
  return STRINGS[lang]?.[key] ?? STRINGS.en[key] ?? key;
}

export function categoryLabel(lang, category) {
  return CATEGORY_LABELS[lang]?.[category] ?? CATEGORY_LABELS.en.other;
}

export function placeName(lang, place) {
  if (lang === "te" && place.nameTe) return place.nameTe;
  return place.name;
}

export function districtName(lang, district) {
  if (lang === "te" && district.nameTe) return district.nameTe;
  return district.name;
}

export function secondaryName(lang, item) {
  if (lang === "te") return item.name;
  return item.nameTe || "";
}
