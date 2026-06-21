/* ============================================================
   DATA.JS — Dataset for Space Planning Map prototype
   Store data is fabricated for demo purposes only.
   Region geography is REAL: sourced from PSGC (Philippine
   Statistics Authority) administrative boundaries via
   faeldon/philippines-json-maps (MIT licensed), low-res tier.
   See geo/ph-regions.json. Store lat/lon were verified to fall
   within their assigned region via point-in-polygon testing.
   ============================================================ */

// Lat/Lon -> normalized scene XZ. Bounding box fitted to the
// ACTUAL extent of the loaded GeoJSON (with small padding), not
// a guessed range — computed once geo data is fetched, see
// initGeoBounds() below. Sensible fallback defaults shown here
// in case geo fetch fails, so the rest of the app degrades
// gracefully rather than breaking.
const GEO_BOUNDS = { lonMin: 116.64, lonMax: 126.90, latMin: 4.15, latMax: 21.42 };
const WORLD_SCALE = 46; // world units across the longer (lon) axis

function geoToWorld(lat, lon) {
  const lonSpan = GEO_BOUNDS.lonMax - GEO_BOUNDS.lonMin;
  const latSpan = GEO_BOUNDS.latMax - GEO_BOUNDS.latMin;
  const x = ((lon - GEO_BOUNDS.lonMin) / lonSpan - 0.5) * WORLD_SCALE;
  const z = -((lat - GEO_BOUNDS.latMin) / latSpan - 0.5) * (WORLD_SCALE * (latSpan / lonSpan) * 1.55);
  return { x, z };
}

// Called once the real GeoJSON has loaded (see main.js loadRegionGeo()).
// Refits GEO_BOUNDS to the dataset's true extent so coastlines aren't
// stretched/clipped, then recomputes every store's world x/z.
function fitGeoBoundsToFeatures(features) {
  let lonMin = Infinity, lonMax = -Infinity, latMin = Infinity, latMax = -Infinity;
  features.forEach((f) => {
    const geom = f.geometry;
    const polys = geom.type === 'MultiPolygon' ? geom.coordinates : [geom.coordinates];
    polys.forEach((poly) => {
      poly.forEach((ring) => {
        ring.forEach(([lon, lat]) => {
          if (lon < lonMin) lonMin = lon;
          if (lon > lonMax) lonMax = lon;
          if (lat < latMin) latMin = lat;
          if (lat > latMax) latMax = lat;
        });
      });
    });
  });
  const lonPad = (lonMax - lonMin) * 0.03;
  const latPad = (latMax - latMin) * 0.03;
  GEO_BOUNDS.lonMin = lonMin - lonPad;
  GEO_BOUNDS.lonMax = lonMax + lonPad;
  GEO_BOUNDS.latMin = latMin - latPad;
  GEO_BOUNDS.latMax = latMax + latPad;

  // recompute every store's world position now that bounds are accurate
  STORES.forEach((s) => {
    const w = geoToWorld(s.lat, s.lon);
    s.x = w.x;
    s.z = w.z;
  });
}

// ---- Regions ---------------------------------------------------
// Real PSGC region codes. islandGroup = top-level grouping
// (luzon / visayas / mindanao) used for the overview drill-down.
// center = real area-weighted polygon centroid (computed from the
// GeoJSON itself, not estimated).
const REGIONS = {
  region1:  { id: "region1",  psgc: 100000000,  name: "Region I (Ilocos Region)",        islandGroup: "luzon",    color: 0x29c5ff, center: { lat: 16.9078, lon: 120.4847 } },
  region2:  { id: "region2",  psgc: 200000000,  name: "Region II (Cagayan Valley)",       islandGroup: "luzon",    color: 0x29c5ff, center: { lat: 17.2061, lon: 121.7324 } },
  region3:  { id: "region3",  psgc: 300000000,  name: "Region III (Central Luzon)",       islandGroup: "luzon",    color: 0x29c5ff, center: { lat: 15.3920, lon: 120.8237 } },
  region4a: { id: "region4a", psgc: 400000000,  name: "Region IV-A (CALABARZON)",         islandGroup: "luzon",    color: 0x29c5ff, center: { lat: 14.1620, lon: 121.5677 } },
  region5:  { id: "region5",  psgc: 500000000,  name: "Region V (Bicol Region)",          islandGroup: "luzon",    color: 0x29c5ff, center: { lat: 13.2719, lon: 123.4718 } },
  region6:  { id: "region6",  psgc: 600000000,  name: "Region VI (Western Visayas)",      islandGroup: "visayas", color: 0xffb02e, center: { lat: 10.8433, lon: 122.6513 } },
  region7:  { id: "region7",  psgc: 700000000,  name: "Region VII (Central Visayas)",     islandGroup: "visayas", color: 0xffb02e, center: { lat: 9.9206,  lon: 123.6145 } },
  region8:  { id: "region8",  psgc: 800000000,  name: "Region VIII (Eastern Visayas)",    islandGroup: "visayas", color: 0xffb02e, center: { lat: 11.5358, lon: 124.9539 } },
  region9:  { id: "region9",  psgc: 900000000,  name: "Region IX (Zamboanga Peninsula)",  islandGroup: "mindanao", color: 0xff5d8f, center: { lat: 7.8263,  lon: 122.8484 } },
  region10: { id: "region10", psgc: 1000000000, name: "Region X (Northern Mindanao)",     islandGroup: "mindanao", color: 0xff5d8f, center: { lat: 8.1874,  lon: 124.6740 } },
  region11: { id: "region11", psgc: 1100000000, name: "Region XI (Davao Region)",         islandGroup: "mindanao", color: 0xff5d8f, center: { lat: 7.2104,  lon: 125.8266 } },
  region12: { id: "region12", psgc: 1200000000, name: "Region XII (SOCCSKSARGEN)",        islandGroup: "mindanao", color: 0xff5d8f, center: { lat: 6.5865,  lon: 124.8210 } },
  ncr:      { id: "ncr",      psgc: 1300000000, name: "National Capital Region (NCR)",    islandGroup: "luzon",    color: 0x39e5b0, center: { lat: 14.6058, lon: 121.0319 } },
  car:      { id: "car",      psgc: 1400000000, name: "Cordillera Administrative Region (CAR)", islandGroup: "luzon", color: 0x29c5ff, center: { lat: 17.3554, lon: 121.0390 } },
  region13: { id: "region13", psgc: 1600000000, name: "Region XIII (Caraga)",             islandGroup: "mindanao", color: 0xff5d8f, center: { lat: 8.8104,  lon: 125.7913 } },
  mimaropa: { id: "mimaropa", psgc: 1700000000, name: "MIMAROPA Region",                  islandGroup: "luzon",    color: 0x29c5ff, center: { lat: 11.3606, lon: 119.9063 } },
  barmm:    { id: "barmm",    psgc: 1900000000, name: "Bangsamoro Autonomous Region In Muslim Mindanao (BARMM)", islandGroup: "mindanao", color: 0xff5d8f, center: { lat: 6.9694, lon: 123.4589 } },
};

// Lookup PSGC numeric code -> our short region id
const PSGC_TO_REGION_ID = {};
Object.values(REGIONS).forEach((r) => { PSGC_TO_REGION_ID[r.psgc] = r.id; });

// Island-group metadata for the top-level overview (Luzon / Visayas / Mindanao)
const ISLAND_GROUPS = {
  luzon:    { id: "luzon",    name: "Luzon",    subtitle: "Northern & Central Philippines", color: 0x29c5ff, description: "The largest island group, home to Metro Manila and the nation's economic core." },
  visayas:  { id: "visayas",  name: "Visayas",  subtitle: "Central Island Group",            color: 0xffb02e, description: "Central archipelago anchored by Cebu, the region's commercial hub." },
  mindanao: { id: "mindanao", name: "Mindanao", subtitle: "Southern Philippines",            color: 0xff5d8f, description: "Southern island group with fast-growing regional retail markets." },
};

function regionsInGroup(groupId) {
  return Object.values(REGIONS).filter((r) => r.islandGroup === groupId);
}

// ---- Stores ----------------------------------------------------
// status: "approved" | "pending" | "issue"
// region: real PSGC-based region id (verified via point-in-polygon
// against the actual boundary geometry — see project notes).
const STORES = [
  // NCR
  { id: "sm-manila", name: "SM Manila", region: "ncr", city: "Manila, NCR", lat: 14.5906, lon: 120.9799, status: "approved", category: "Apple Products", lastUpdate: "Jun 2026", footTraffic: 8200, manager: "R. Santos" },
  { id: "sm-megamall", name: "SM Megamall", region: "ncr", city: "Mandaluyong, NCR", lat: 14.5847, lon: 121.0566, status: "approved", category: "Consumer Electronics", lastUpdate: "Jun 2026", footTraffic: 14500, manager: "J. Cruz" },
  { id: "sm-northedsa", name: "SM North EDSA", region: "ncr", city: "Quezon City, NCR", lat: 14.6566, lon: 121.0309, status: "pending", category: "Mobile & Accessories", lastUpdate: "May 2026", footTraffic: 13100, manager: "A. Reyes" },
  { id: "glorietta", name: "Glorietta", region: "ncr", city: "Makati, NCR", lat: 14.5512, lon: 121.0244, status: "approved", category: "Apple Products", lastUpdate: "Jun 2026", footTraffic: 9700, manager: "M. Tan" },
  { id: "sm-mallofasia", name: "SM Mall of Asia", region: "ncr", city: "Pasay, NCR", lat: 14.5352, lon: 120.9819, status: "issue", category: "Consumer Electronics", lastUpdate: "Apr 2026", footTraffic: 16800, manager: "K. Bautista" },

  // Luzon (provincial regions)
  { id: "sm-clark", name: "SM Clark", region: "region3", city: "Pampanga, Central Luzon", lat: 15.1860, lon: 120.5414, status: "approved", category: "Mobile & Accessories", lastUpdate: "Jun 2026", footTraffic: 6100, manager: "P. Lim" },
  { id: "sm-baguio", name: "SM Baguio", region: "car", city: "Baguio, CAR", lat: 16.4084, lon: 120.5980, status: "pending", category: "Apple Products", lastUpdate: "May 2026", footTraffic: 5400, manager: "C. Mendoza" },
  { id: "sm-batangas", name: "SM Batangas", region: "region4a", city: "Batangas City, CALABARZON", lat: 13.7565, lon: 121.0583, status: "approved", category: "Consumer Electronics", lastUpdate: "Jun 2026", footTraffic: 4800, manager: "L. Garcia" },
  { id: "sm-lucena", name: "SM Lucena", region: "region4a", city: "Lucena, CALABARZON", lat: 13.9314, lon: 121.6170, status: "approved", category: "Mobile & Accessories", lastUpdate: "Jun 2026", footTraffic: 3900, manager: "D. Ramos" },

  // Visayas
  { id: "sm-cebu", name: "SM Cebu", region: "region7", city: "Cebu City, Central Visayas", lat: 10.3157, lon: 123.8854, status: "approved", category: "Apple Products", lastUpdate: "Jun 2026", footTraffic: 11200, manager: "F. Villanueva" },
  { id: "sm-iloilo", name: "SM Iloilo", region: "region6", city: "Iloilo City, Western Visayas", lat: 10.7202, lon: 122.5621, status: "approved", category: "Consumer Electronics", lastUpdate: "Jun 2026", footTraffic: 7300, manager: "S. Aquino" },
  { id: "sm-bacolod", name: "SM Bacolod", region: "region6", city: "Bacolod, Western Visayas", lat: 10.6713, lon: 122.9511, status: "pending", category: "Mobile & Accessories", lastUpdate: "May 2026", footTraffic: 6700, manager: "N. Torres" },

  // Mindanao
  { id: "sm-davao", name: "SM Davao", region: "region11", city: "Davao City, Davao Region", lat: 7.0722, lon: 125.6131, status: "approved", category: "Apple Products", lastUpdate: "Jun 2026", footTraffic: 9100, manager: "E. Flores" },
  { id: "sm-cagayan", name: "SM Cagayan de Oro", region: "region10", city: "Cagayan de Oro, Northern Mindanao", lat: 8.4542, lon: 124.6319, status: "issue", category: "Consumer Electronics", lastUpdate: "Mar 2026", footTraffic: 5900, manager: "G. Pascual" },
  { id: "sm-gensan", name: "SM General Santos", region: "region12", city: "General Santos, SOCCSKSARGEN", lat: 6.1128, lon: 125.1716, status: "pending", category: "Mobile & Accessories", lastUpdate: "May 2026", footTraffic: 4200, manager: "V. Castro" },
];

// Attach computed world coords + placeholder photo sets.
// World coords here use the FALLBACK GEO_BOUNDS; they get recomputed
// automatically once fitGeoBoundsToFeatures() runs against real geo data.
STORES.forEach((s, i) => {
  const w = geoToWorld(s.lat, s.lon);
  s.x = w.x;
  s.z = w.z;
  s.photos = [
    { label: "Store Front", seed: s.id + "-front" },
    { label: "Display Area", seed: s.id + "-display" },
    { label: "Category Shelf", seed: s.id + "-shelf" },
    { label: "Planogram", seed: s.id + "-plano" },
  ];
  // fake monthly status history Jan-Jun 2026 for timeline scrubber
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun"];
  const statuses = ["approved", "pending", "issue"];
  s.history = months.map((m, idx) => {
    if (idx === months.length - 1) return { month: m, status: s.status };
    // deterministic pseudo-random based on index
    const seedNum = (i * 7 + idx * 13) % statuses.length;
    return { month: m, status: idx < 2 ? "pending" : statuses[seedNum] };
  });
});

function regionCenterWorld(regionId) {
  const r = REGIONS[regionId];
  return geoToWorld(r.center.lat, r.center.lon);
}

function islandGroupCenterWorld(groupId) {
  const members = regionsInGroup(groupId);
  const avgLat = members.reduce((sum, r) => sum + r.center.lat, 0) / members.length;
  const avgLon = members.reduce((sum, r) => sum + r.center.lon, 0) / members.length;
  return geoToWorld(avgLat, avgLon);
}

// storesByRegion accepts either a real region id (e.g. "ncr", "region7")
// OR an island-group id (e.g. "luzon") for the top-level grouped view.
function storesByRegion(id) {
  if (ISLAND_GROUPS[id]) {
    const memberIds = regionsInGroup(id).map((r) => r.id);
    return STORES.filter((s) => memberIds.includes(s.region));
  }
  return STORES.filter((s) => s.region === id);
}

function regionStats(id) {
  const list = storesByRegion(id);
  const approved = list.filter((s) => s.status === "approved").length;
  const pending = list.filter((s) => s.status === "pending").length;
  const issue = list.filter((s) => s.status === "issue").length;
  return { total: list.length, approved, pending, issue };
}

// Only regions that actually contain at least one dummy store are
// useful as drill-down targets in this prototype; others still
// render on the map (real geography) but won't appear cluttered
// with empty store lists in the sidebar driller.
function regionsWithStores() {
  return Object.values(REGIONS).filter((r) => storesByRegion(r.id).length > 0);
}

const STATUS_META = {
  approved: { label: "Approved Planogram", color: "#22c55e", glow: "#4ade80", icon: "✓" },
  pending: { label: "Pending Review", color: "#f59e0b", glow: "#fbbf24", icon: "…" },
  issue: { label: "Needs Attention", color: "#ef4444", glow: "#f87171", icon: "!" },
};

window.PH_DATA = {
  REGIONS, ISLAND_GROUPS, STORES, PSGC_TO_REGION_ID,
  geoToWorld, fitGeoBoundsToFeatures, regionCenterWorld, islandGroupCenterWorld,
  regionsInGroup, storesByRegion, regionStats, regionsWithStores,
  STATUS_META, WORLD_SCALE,
};
