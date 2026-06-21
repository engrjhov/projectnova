/* ============================================================
   MAIN.JS — NOVA Space Planning · 3D Scene + UI Controller
   Now driven by REAL Philippine administrative boundary GeoJSON
   (PSGC data via faeldon/philippines-json-maps, MIT licensed)
   instead of procedural island approximations.
   ============================================================ */

import * as THREE from 'https://cdnjs.cloudflare.com/ajax/libs/three.js/0.160.0/three.module.min.js';

const {
  REGIONS, ISLAND_GROUPS, STORES, PSGC_TO_REGION_ID,
  geoToWorld, fitGeoBoundsToFeatures, regionCenterWorld, islandGroupCenterWorld,
  regionsInGroup, storesByRegion, regionStats, regionsWithStores, STATUS_META,
} = window.PH_DATA;

/* ---------------------------------------------------------------
   STATE
   view hierarchy: overview -> group -> region -> store
--------------------------------------------------------------- */
const state = {
  view: 'overview',          // 'overview' | 'group' | 'region' | 'store'
  activeGroup: null,         // island group id ('luzon' | 'visayas' | 'mindanao')
  activeRegion: null,        // real region id (e.g. 'ncr', 'region7')
  activeStoreIndex: -1,      // index into currentStoreList
  currentStoreList: [],
  cameraBusy: false,
  timelineIndex: 5,          // 0..5 (Jan..Jun)
  geoReady: false,
};

/* ---------------------------------------------------------------
   THREE.JS SCENE SETUP
--------------------------------------------------------------- */
const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x050810);
scene.fog = new THREE.FogExp2(0x050810, 0.0095);

const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 1000);
camera.position.set(0, 46, 34);
camera.lookAt(0, 0, 0);

/* ---------------------------------------------------------------
   LIGHTING
--------------------------------------------------------------- */
scene.add(new THREE.AmbientLight(0x2a3550, 1.1));

const moonLight = new THREE.DirectionalLight(0x9fd9ff, 1.4);
moonLight.position.set(-20, 30, 15);
scene.add(moonLight);

const rimLight = new THREE.DirectionalLight(0x2fd9ff, 0.5);
rimLight.position.set(20, 10, -20);
scene.add(rimLight);

/* ---------------------------------------------------------------
   STARFIELD BACKDROP
--------------------------------------------------------------- */
function buildStarfield() {
  const count = 1800;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const r = 180 + Math.random() * 220;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos((Math.random() * 2) - 1);
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = Math.abs(r * Math.cos(phi)) * 0.6 + 20;
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({ color: 0xaecbff, size: 0.5, sizeAttenuation: true, transparent: true, opacity: 0.6 });
  scene.add(new THREE.Points(geo, mat));
}
buildStarfield();

/* ---------------------------------------------------------------
   OCEAN PLANE — animated shader: subtle swell + scanline shimmer
--------------------------------------------------------------- */
const oceanGeo = new THREE.PlaneGeometry(240, 240, 64, 64);
const oceanUniforms = {
  uTime: { value: 0 },
  uColorDeep: { value: new THREE.Color(0x040a14) },
  uColorShallow: { value: new THREE.Color(0x0d2a3a) },
  uScan: { value: new THREE.Color(0x1fb8d9) },
};
const oceanMat = new THREE.ShaderMaterial({
  uniforms: oceanUniforms,
  vertexShader: `
    uniform float uTime;
    varying vec2 vUv;
    varying float vWave;
    void main() {
      vUv = uv;
      vec3 pos = position;
      float w = sin(pos.x * 0.06 + uTime * 0.35) * cos(pos.y * 0.05 - uTime * 0.25) * 0.18;
      w += sin(pos.x * 0.18 - uTime * 0.6) * 0.05;
      pos.z += w;
      vWave = w;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
    }
  `,
  fragmentShader: `
    uniform vec3 uColorDeep;
    uniform vec3 uColorShallow;
    uniform vec3 uScan;
    uniform float uTime;
    varying vec2 vUv;
    varying float vWave;
    void main() {
      vec3 base = mix(uColorDeep, uColorShallow, smoothstep(-0.18, 0.18, vWave));
      float scan = sin((vUv.y * 220.0) + uTime * 0.6);
      scan = smoothstep(0.985, 1.0, scan) * 0.35;
      float radial = 1.0 - smoothstep(0.0, 0.72, length(vUv - 0.5));
      vec3 col = base + uScan * scan * radial;
      gl_FragColor = vec4(col, 1.0);
    }
  `,
});
const ocean = new THREE.Mesh(oceanGeo, oceanMat);
ocean.rotation.x = -Math.PI / 2;
ocean.position.y = -0.4;
scene.add(ocean);

const gridHelper = new THREE.GridHelper(240, 120, 0x0e3a52, 0x081d2c);
gridHelper.position.y = -0.38;
gridHelper.material.transparent = true;
gridHelper.material.opacity = 0.4;
scene.add(gridHelper);

/* ---------------------------------------------------------------
   ATMOSPHERIC HALO
--------------------------------------------------------------- */
function buildHaloTexture() {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(size/2, size/2, size*0.08, size/2, size/2, size/2);
  grad.addColorStop(0, 'rgba(47,217,255,0.22)');
  grad.addColorStop(0.5, 'rgba(47,217,255,0.08)');
  grad.addColorStop(1, 'rgba(47,217,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(c);
}
const haloGeo = new THREE.PlaneGeometry(70, 70);
haloGeo.rotateX(-Math.PI / 2);
const haloMat = new THREE.MeshBasicMaterial({
  map: buildHaloTexture(),
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
});
const halo = new THREE.Mesh(haloGeo, haloMat);
halo.position.y = -0.2;
scene.add(halo);

/* ---------------------------------------------------------------
   GLOW HELPERS — cheap "fake bloom" via additive sprites/decals.
   Avoids needing EffectComposer/UnrealBloomPass addon imports.
--------------------------------------------------------------- */
const glowTextureCache = { __neutral: null };
function getNeutralGlowTexture() {
  if (glowTextureCache.__neutral) return glowTextureCache.__neutral;
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(size/2, size/2, 0, size/2, size/2, size/2);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.38)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  glowTextureCache.__neutral = tex;
  return tex;
}

function makeGlowSprite(hexColor, worldSize) {
  const mat = new THREE.SpriteMaterial({
    map: getNeutralGlowTexture(),
    color: hexColor,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(worldSize, worldSize, 1);
  return sprite;
}

function makeGlowDecal(hexColor, worldSize) {
  const geo = new THREE.PlaneGeometry(worldSize, worldSize);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: getNeutralGlowTexture(),
    color: hexColor,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  return new THREE.Mesh(geo, mat);
}

function makeLabelSprite(text, colorCss) {
  const canvasEl = document.createElement('canvas');
  const ctx = canvasEl.getContext('2d');
  canvasEl.width = 512;
  canvasEl.height = 96;
  ctx.font = '700 30px "Space Grotesk", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = colorCss;
  ctx.shadowBlur = 18;
  ctx.fillStyle = colorCss;
  ctx.fillText(text, 256, 48);
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fillText(text, 256, 48);

  const tex = new THREE.CanvasTexture(canvasEl);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(7, 1.3, 1);
  return sprite;
}

/* =================================================================
   REAL GEOGRAPHY — GeoJSON loading + height-displaced terrain construction
   ================================================================= */
const islandGroupMeshGroup = new THREE.Group(); // holds 3 terrain meshes (one per island group)
const regionOverlayGroup = new THREE.Group();   // holds per-region outline rings, hit zones, labels, glow
scene.add(islandGroupMeshGroup, regionOverlayGroup);

const regionMeshes = {};      // real region id -> { ring, hit, cornerGlows, label, labelGlow }
const groupMeshes = {};       // island group id -> { ring, hit, label, labelGlow, terrainMesh }

// Elevation gradient stops — low (coastal lowland) to high (mountain ridge)
const TERRAIN_COLORS = {
  low: new THREE.Color(0x0a2230),
  mid: new THREE.Color(0x163a34),
  high: new THREE.Color(0x3a4f3e),
  peak: new THREE.Color(0x8fa896),
};

function pseudoNoise(x, z, seed = 0) {
  return (
    Math.sin(x * 0.5 + seed) * Math.cos(z * 0.4 + seed * 1.3) * 0.5 +
    Math.sin(x * 1.3 - seed) * Math.cos(z * 1.1 + seed * 0.7) * 0.25
  );
}

// Normalize a GeoJSON feature's geometry (Polygon | MultiPolygon) into
// a flat array of polygons, each: { outer: [[lon,lat],...], holes: [[[lon,lat],...], ...] }
function normalizeFeaturePolygons(feature) {
  const geom = feature.geometry;
  const rawPolys = geom.type === 'MultiPolygon' ? geom.coordinates : [geom.coordinates];
  return rawPolys.map((poly) => ({
    outer: poly[0],
    holes: poly.slice(1),
  }));
}

// Convert a lon/lat ring into a THREE.Shape-compatible array of Vector2
// in WORLD (x,z) space using the shared geoToWorld projection.
function ringToVector2World(ring) {
  return ring.map(([lon, lat]) => {
    const w = geoToWorld(lat, lon);
    return new THREE.Vector2(w.x, w.z);
  });
}

// Build one height-displaced, elevation-colored terrain mesh for a SET
// of polygons (e.g. every polygon belonging to every region in an
// island group). Uses THREE.Shape + THREE.ShapeGeometry for accurate
// real-coastline triangulation (Earcut, ships inside three.js core —
// no addon imports required), then bends the flat cap upward per-vertex
// to fake mountainous relief.
function buildTerrainMesh(polygons, heightScale, seed, colorHex) {
  const geometries = [];

  polygons.forEach(({ outer, holes }) => {
    const outerPts = ringToVector2World(outer);
    if (outerPts.length < 3) return; // degenerate sliver, skip

    const shape = new THREE.Shape(outerPts);
    holes.forEach((holeRing) => {
      const holePts = ringToVector2World(holeRing);
      if (holePts.length >= 3) shape.holes.push(new THREE.Path(holePts));
    });

    // NOTE: we deliberately use ShapeGeometry (a flat triangulated cap),
    // NOT ExtrudeGeometry. ExtrudeGeometry produces front+back faces
    // PLUS connecting side-wall strips; per-vertex Y-displacing that
    // afterward (for terrain relief) tears the side walls apart since
    // they aren't aware of the height change. ShapeGeometry gives a
    // single clean layer of vertices — exactly what we need to bend
    // upward into terrain, same approach as a displaced heightmap.
    let capGeo;
    try {
      capGeo = new THREE.ShapeGeometry(shape, 1);
    } catch (err) {
      // Some tiny/degenerate islet rings can fail to triangulate cleanly;
      // skip that one polygon rather than aborting the whole region.
      console.warn('Skipping unrenderable polygon (triangulation failed):', err);
      return;
    }

    // ShapeGeometry is built in the XY plane; rotate so that becomes
    // our world "up" (+Y), matching the rest of the scene.
    capGeo.rotateX(-Math.PI / 2);

    geometries.push(capGeo);
  });

  if (!geometries.length) return null;

  // Merge all polygon geometries for this island group into ONE mesh
  // (one draw call) rather than hundreds of tiny separate meshes.
  const merged = mergeGeometries(geometries);
  if (!merged) return null;

  // Apply elevation-based vertex coloring + organic noise displacement,
  // matching the look established in the previous procedural terrain.
  applyTerrainReliefAndColor(merged, heightScale, seed);

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.08,
    emissive: new THREE.Color(colorHex),
    emissiveIntensity: 0.05,
    side: THREE.DoubleSide,
  });
  return new THREE.Mesh(merged, mat);
}

// Minimal BufferGeometry merge (position + normal + uv), since we
// avoid importing the BufferGeometryUtils addon. Index buffers are
// flattened to non-indexed triangles first for a simple concat.
function mergeGeometries(geometries) {
  const positions = [];
  geometries.forEach((g) => {
    const nonIndexed = g.index ? g.toNonIndexed() : g;
    const pos = nonIndexed.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    }
    nonIndexed.dispose && nonIndexed.dispose();
  });
  if (!positions.length) return null;
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  return merged;
}

// Displaces each vertex's height using organic per-vertex noise only.
// Unlike the old procedural island blobs, we do NOT need a radial
// falloff-from-center term here — the real coastline polygon already
// defines the correct silhouette, so an artificial center-based
// falloff would just distort large/irregular island groups (e.g. a
// falloff centered on Luzon's bounding-box middle would incorrectly
// flatten Ilocos in the far north). Noise alone gives mountain-like
// relief while keeping every coastline geometrically accurate.
function applyTerrainReliefAndColor(geo, heightScale, seed) {
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  let maxH = 0;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const noise = pseudoNoise(x, z, seed);
    let h = (0.55 + noise * 0.45) * heightScale;
    h = Math.max(h, 0.05); // keep land slightly above the y=0 sea-level plane
    pos.setY(i, h);
    if (h > maxH) maxH = h;
  }

  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const h = pos.getY(i);
    const t = THREE.MathUtils.clamp(h / Math.max(maxH, 0.001), 0, 1);
    if (t < 0.15) tmp.copy(TERRAIN_COLORS.low).lerp(TERRAIN_COLORS.mid, t / 0.15);
    else if (t < 0.55) tmp.copy(TERRAIN_COLORS.mid).lerp(TERRAIN_COLORS.high, (t - 0.15) / 0.4);
    else tmp.copy(TERRAIN_COLORS.high).lerp(TERRAIN_COLORS.peak, (t - 0.55) / 0.45);
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
}

// Build a flat outline ring (LineLoop) for a polygon's outer boundary —
// used for region/group boundary visualization, matching prior look.
function buildOutlineRings(polygons, color, yLift) {
  const group = new THREE.Group();
  polygons.forEach(({ outer }) => {
    const pts2d = ringToVector2World(outer);
    if (pts2d.length < 2) return;
    const pts3d = pts2d.map((p) => new THREE.Vector3(p.x, yLift, p.y));
    const geo = new THREE.BufferGeometry().setFromPoints(pts3d);
    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.85 });
    group.add(new THREE.LineLoop(geo, mat));
  });
  return group;
}

// Build an invisible click-hit mesh covering a set of polygons —
// reuses the same Shape objects (flat, no extrusion needed for hit-testing).
function buildHitMesh(polygons, userData) {
  const geometries = [];
  polygons.forEach(({ outer, holes }) => {
    const outerPts = ringToVector2World(outer);
    if (outerPts.length < 3) return;
    const shape = new THREE.Shape(outerPts);
    holes.forEach((holeRing) => {
      const holePts = ringToVector2World(holeRing);
      if (holePts.length >= 3) shape.holes.push(new THREE.Path(holePts));
    });
    let g;
    try {
      g = new THREE.ShapeGeometry(shape);
    } catch (err) {
      return;
    }
    g.rotateX(-Math.PI / 2);
    geometries.push(g);
  });
  if (!geometries.length) return null;
  const merged = mergeGeometries(geometries);
  if (!merged) return null;
  const mat = new THREE.MeshBasicMaterial({ visible: false });
  const mesh = new THREE.Mesh(merged, mat);
  mesh.position.y = 1.6; // lifted slightly so it doesn't z-fight with terrain for raycasting
  Object.assign(mesh.userData, userData);
  return mesh;
}

/* ---------------------------------------------------------------
   GEOGRAPHY DATA CACHES — populated once geo/ph-regions.json loads
--------------------------------------------------------------- */
const regionPolygonsCache = {};  // real region id -> normalized polygons[]
let geoFeatures = null;          // raw GeoJSON features, kept for bounds fitting

function polygonsForGroup(groupId) {
  const members = regionsInGroup(groupId).map((r) => r.id);
  let combined = [];
  members.forEach((rid) => {
    if (regionPolygonsCache[rid]) combined = combined.concat(regionPolygonsCache[rid]);
  });
  return combined;
}

// Fetches the bundled real PSGC GeoJSON, fits the shared coordinate
// system to its true extent, then builds every terrain mesh, region
// outline ring, and click hit-zone. Returns a Promise so boot can await it.
async function loadGeography(onProgress) {
  onProgress && onProgress('Fetching administrative boundaries…');
  const res = await fetch('geo/ph-regions.json');
  if (!res.ok) throw new Error('Failed to load geo/ph-regions.json: HTTP ' + res.status);
  const geojson = await res.json();
  geoFeatures = geojson.features;

  // Fit the shared lon/lat -> world coordinate system to the REAL
  // dataset extent before anything else uses geoToWorld (this also
  // recomputes every dummy store's world x/z to match).
  fitGeoBoundsToFeatures(geoFeatures);

  // Normalize + cache each region's polygons keyed by our short id
  onProgress && onProgress('Parsing region geometry…');
  geoFeatures.forEach((f) => {
    const regionId = PSGC_TO_REGION_ID[f.properties.adm1_psgc];
    if (!regionId) return; // unknown code, skip defensively
    regionPolygonsCache[regionId] = normalizeFeaturePolygons(f);
  });

  // Build one merged terrain mesh per island group (3 draw calls total)
  onProgress && onProgress('Building terrain mesh…');
  ['luzon', 'visayas', 'mindanao'].forEach((groupId) => {
    const group = ISLAND_GROUPS[groupId];
    const polys = polygonsForGroup(groupId);
    const heightScale = groupId === 'luzon' ? 2.6 : groupId === 'mindanao' ? 2.2 : 1.6;
    const seed = groupId === 'luzon' ? 1.1 : groupId === 'visayas' ? 2.4 : 3.6;
    const terrainMesh = buildTerrainMesh(polys, heightScale, seed, group.color);
    if (terrainMesh) islandGroupMeshGroup.add(terrainMesh);

    // group-level invisible hit mesh (covers every region in the group)
    const hit = buildHitMesh(polys, { isGroupHit: true, groupId });
    if (hit) regionOverlayGroup.add(hit);

    // group label + glow, positioned at the group's real centroid
    const c = islandGroupCenterWorld(groupId);
    const label = makeLabelSprite(group.name.toUpperCase(), '#' + group.color.toString(16).padStart(6, '0'));
    label.position.set(c.x, 7.5, c.z);
    regionOverlayGroup.add(label);
    const labelGlow = makeGlowSprite(group.color, 6.5);
    labelGlow.position.set(c.x, 7.4, c.z);
    regionOverlayGroup.add(labelGlow);

    groupMeshes[groupId] = { terrainMesh, hit, label, labelGlow, baseOpacity: 0.85 };
  });

  // Build per-region outline rings + hit zones + labels for every
  // region that actually has at least one dummy store (the only ones
  // meaningfully clickable in this prototype). Other real regions
  // still render as part of the terrain mesh for geographic accuracy,
  // they just aren't individually interactive sub-targets.
  onProgress && onProgress('Drawing region boundaries…');
  regionsWithStores().forEach((region) => {
    const polys = regionPolygonsCache[region.id];
    if (!polys) return;

    const ringGroup = buildOutlineRings(polys, region.color, 0.08);
    ringGroup.visible = false; // only shown once its parent group is entered
    regionOverlayGroup.add(ringGroup);

    const hit = buildHitMesh(polys, { isRegionHit: true, regionId: region.id });
    if (hit) {
      hit.visible = false;
      regionOverlayGroup.add(hit);
    }

    // HUD-style corner glow markers: sample a small fixed number of
    // points from ONLY the region's largest polygon (its main
    // landmass), not every tiny islet — otherwise regions with many
    // small islands (e.g. Western Visayas has 27 separate polygons)
    // would scatter hundreds of decorative markers across specks of
    // land, which looks cluttered rather than like a clean boundary.
    const cornerGlows = [];
    const mainPoly = polys.reduce((largest, p) =>
      p.outer.length > (largest ? largest.outer.length : 0) ? p : largest, null);
    if (mainPoly) {
      const outer = mainPoly.outer;
      const markerCount = 6;
      const step = Math.max(1, Math.floor(outer.length / markerCount));
      for (let i = 0; i < outer.length; i += step) {
        const [lon, lat] = outer[i];
        const w = geoToWorld(lat, lon);
        const cg = makeGlowSprite(region.color, 0.6);
        cg.position.set(w.x, 0.12, w.z);
        cg.visible = false;
        regionOverlayGroup.add(cg);
        cornerGlows.push(cg);
      }
    }

    const c = regionCenterWorld(region.id);
    const label = makeLabelSprite(region.name.toUpperCase(), '#' + region.color.toString(16).padStart(6, '0'));
    label.position.set(c.x, 5.6, c.z);
    label.visible = false;
    regionOverlayGroup.add(label);
    const labelGlow = makeGlowSprite(region.color, 5);
    labelGlow.position.set(c.x, 5.5, c.z);
    labelGlow.visible = false;
    regionOverlayGroup.add(labelGlow);

    regionMeshes[region.id] = { ringGroup, hit, cornerGlows, label, labelGlow, baseOpacity: 0.85 };
  });

  onProgress && onProgress('Calibrating camera…');
}

// Toggle visibility of a single group's region-level overlays
// (rings, hit zones, labels, corner glows) — called when entering
// or leaving a group view.
function setGroupOverlaysVisible(groupId, visible) {
  regionsInGroup(groupId).forEach((region) => {
    const rm = regionMeshes[region.id];
    if (!rm) return;
    rm.ringGroup.visible = visible;
    if (rm.hit) rm.hit.visible = visible;
    rm.label.visible = visible;
    rm.labelGlow.visible = visible;
    rm.cornerGlows.forEach((cg) => { cg.visible = visible; });
  });
}

/* ---------------------------------------------------------------
   STORE PINS
--------------------------------------------------------------- */
const pinGroup = new THREE.Group();
scene.add(pinGroup);
const storePins = {};

function statusColor(status) {
  return { approved: 0x4ade80, pending: 0xfbbf24, issue: 0xf87171 }[status];
}

function buildStorePin(store) {
  const g = new THREE.Group();
  const color = statusColor(store.status);

  const beamGeo = new THREE.CylinderGeometry(0.025, 0.025, 2.2, 8, 1, true);
  beamGeo.translate(0, 1.1, 0);
  const beamMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55 });
  const beam = new THREE.Mesh(beamGeo, beamMat);
  g.add(beam);

  const coreGeo = new THREE.SphereGeometry(0.11, 16, 16);
  const coreMat = new THREE.MeshBasicMaterial({ color });
  const core = new THREE.Mesh(coreGeo, coreMat);
  core.position.y = 2.2;
  g.add(core);

  const coreGlow = makeGlowSprite(color, 0.9);
  coreGlow.position.y = 2.2;
  g.add(coreGlow);

  const groundGlow = makeGlowDecal(color, 1.1);
  groundGlow.position.y = 0.02;
  g.add(groundGlow);

  const ringGeo = new THREE.RingGeometry(0.18, 0.24, 32);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7, side: THREE.DoubleSide });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 0.03;
  g.add(ring);

  // store.x/z were computed against the FALLBACK bounds at module load;
  // recompute fresh from lat/lon here, called only after geo has loaded
  // and fitGeoBoundsToFeatures has run, so this reflects real bounds.
  const w = geoToWorld(store.lat, store.lon);
  g.position.set(w.x, 0.4, w.z);
  g.userData.storeId = store.id;
  g.userData.isStorePin = true;
  g.scale.setScalar(0.001);

  pinGroup.add(g);
  storePins[store.id] = { group: g, beam, ring, core, coreGlow, groundGlow, baseY: 0.4, pulsePhase: Math.random() * Math.PI * 2 };
}

function buildAllStorePins() {
  STORES.forEach(buildStorePin);
}

function animatePinsIn() {
  STORES.forEach((s, i) => {
    const p = storePins[s.id];
    if (!p) return;
    setTimeout(() => {
      const t0 = performance.now();
      function grow(now) {
        const t = Math.min((now - t0) / 500, 1);
        const e = easeInOutCubic(t);
        p.group.scale.setScalar(e);
        if (t < 1) requestAnimationFrame(grow);
      }
      requestAnimationFrame(grow);
    }, i * 60);
  });
}

/* ---------------------------------------------------------------
   RAYCASTING — click / tap handling across the 4-level hierarchy
--------------------------------------------------------------- */
const raycaster = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2();
const tooltip = document.createElement('div');
tooltip.className = 'store-tooltip';
document.getElementById('app').appendChild(tooltip);

function getPointerTargets(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerNDC, camera);

  const pinHits = raycaster.intersectObjects(pinGroup.children, true);
  if (pinHits.length) {
    let obj = pinHits[0].object;
    while (obj && !obj.userData.isStorePin) obj = obj.parent;
    if (obj) return { type: 'pin', storeId: obj.userData.storeId };
  }

  if (state.view === 'overview') {
    const groupHits = Object.values(groupMeshes).map((g) => g.hit).filter(Boolean);
    const hits = raycaster.intersectObjects(groupHits);
    if (hits.length) return { type: 'group', groupId: hits[0].object.userData.groupId };
  } else if (state.view === 'group' && state.activeGroup) {
    const regionHits = regionsInGroup(state.activeGroup)
      .map((r) => regionMeshes[r.id] && regionMeshes[r.id].hit)
      .filter(Boolean);
    const hits = raycaster.intersectObjects(regionHits);
    if (hits.length) return { type: 'region', regionId: hits[0].object.userData.regionId };
  }
  return null;
}

canvas.addEventListener('pointermove', (e) => {
  if (state.cameraBusy || !state.geoReady) { tooltip.classList.remove('show'); return; }
  const hit = getPointerTargets(e.clientX, e.clientY);
  if (hit && hit.type === 'pin') {
    const store = STORES.find(s => s.id === hit.storeId);
    tooltip.textContent = `${store.name} · ${STATUS_META[store.status].label}`;
    tooltip.style.left = e.clientX + 'px';
    tooltip.style.top = e.clientY + 'px';
    tooltip.classList.add('show');
    canvas.style.cursor = 'pointer';
  } else if (hit && (hit.type === 'group' || hit.type === 'region')) {
    tooltip.classList.remove('show');
    canvas.style.cursor = 'pointer';
  } else {
    tooltip.classList.remove('show');
    canvas.style.cursor = 'grab';
  }
});

let dragStart = null;
canvas.addEventListener('pointerdown', (e) => { dragStart = { x: e.clientX, y: e.clientY }; });

canvas.addEventListener('pointerup', (e) => {
  if (state.cameraBusy || !state.geoReady) return;
  if (dragStart) {
    const moved = Math.hypot(e.clientX - dragStart.x, e.clientY - dragStart.y);
    if (moved > 6) return;
  }
  const hit = getPointerTargets(e.clientX, e.clientY);
  if (!hit) return;
  if (hit.type === 'pin') {
    selectStoreById(hit.storeId);
  } else if (hit.type === 'group') {
    enterGroup(hit.groupId);
  } else if (hit.type === 'region') {
    enterRegion(hit.regionId);
  }
});

/* ---------------------------------------------------------------
   ORBIT CAMERA CONTROL
--------------------------------------------------------------- */
const orbit = {
  target: new THREE.Vector3(0, 0, 0),
  radius: 56,
  theta: 0.62,
  phi: 0.92,
  dragging: false,
  lastX: 0, lastY: 0,
  enabled: true,
};

function updateCameraFromOrbit() {
  const { target, radius, theta, phi } = orbit;
  const x = target.x + radius * Math.sin(phi) * Math.sin(theta);
  const y = target.y + radius * Math.cos(phi);
  const z = target.z + radius * Math.sin(phi) * Math.cos(theta);
  camera.position.set(x, y, z);
  camera.lookAt(target);
}
updateCameraFromOrbit();

canvas.addEventListener('pointerdown', (e) => {
  if (state.cameraBusy || !orbit.enabled) return;
  orbit.dragging = true;
  orbit.lastX = e.clientX; orbit.lastY = e.clientY;
  canvas.style.cursor = 'grabbing';
});
window.addEventListener('pointermove', (e) => {
  if (!orbit.dragging || state.cameraBusy) return;
  const dx = e.clientX - orbit.lastX;
  const dy = e.clientY - orbit.lastY;
  orbit.lastX = e.clientX; orbit.lastY = e.clientY;
  orbit.theta -= dx * 0.0045;
  orbit.phi = THREE.MathUtils.clamp(orbit.phi - dy * 0.0035, 0.25, 1.45);
  updateCameraFromOrbit();
});
window.addEventListener('pointerup', () => { orbit.dragging = false; canvas.style.cursor = 'grab'; });

canvas.addEventListener('wheel', (e) => {
  if (state.cameraBusy || !orbit.enabled) return;
  e.preventDefault();
  orbit.radius = THREE.MathUtils.clamp(orbit.radius + e.deltaY * 0.03, 4, 90);
  updateCameraFromOrbit();
}, { passive: false });

let pinchStartDist = null;
canvas.addEventListener('touchstart', (e) => {
  if (e.touches.length === 2) {
    pinchStartDist = Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY
    );
  }
}, { passive: true });
canvas.addEventListener('touchmove', (e) => {
  if (e.touches.length === 2 && pinchStartDist && !state.cameraBusy) {
    const dist = Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY
    );
    const delta = pinchStartDist - dist;
    orbit.radius = THREE.MathUtils.clamp(orbit.radius + delta * 0.05, 4, 90);
    pinchStartDist = dist;
    updateCameraFromOrbit();
  }
}, { passive: true });

/* ---------------------------------------------------------------
   CINEMATIC CAMERA TRANSITIONS
--------------------------------------------------------------- */
function easeInOutCubic(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

function flyOrbitTo({ target, radius, theta, phi }, duration = 2200, onDone) {
  state.cameraBusy = true;
  orbit.enabled = false;
  showTransitToast(true);

  const start = {
    target: orbit.target.clone(),
    radius: orbit.radius,
    theta: orbit.theta,
    phi: orbit.phi,
  };
  let dTheta = theta - start.theta;
  while (dTheta > Math.PI) dTheta -= Math.PI * 2;
  while (dTheta < -Math.PI) dTheta += Math.PI * 2;

  const t0 = performance.now();
  const midPhiBoost = 0.12;

  function step(now) {
    const t = Math.min((now - t0) / duration, 1);
    const e = easeInOutCubic(t);
    const bank = Math.sin(t * Math.PI) * midPhiBoost;

    orbit.target.lerpVectors(start.target, target, e);
    orbit.radius = THREE.MathUtils.lerp(start.radius, radius, e);
    orbit.theta = start.theta + dTheta * e + Math.sin(t * Math.PI) * 0.15;
    orbit.phi = THREE.MathUtils.lerp(start.phi, phi, e) - bank;

    updateCameraFromOrbit();

    if (t < 1) {
      requestAnimationFrame(step);
    } else {
      orbit.target.copy(target);
      orbit.radius = radius; orbit.theta = theta; orbit.phi = phi;
      updateCameraFromOrbit();
      state.cameraBusy = false;
      orbit.enabled = true;
      showTransitToast(false);
      if (onDone) onDone();
    }
  }
  requestAnimationFrame(step);
}

function showTransitToast(show, text) {
  const toast = document.getElementById('transit-toast');
  if (text) document.getElementById('transit-text').textContent = text;
  toast.classList.toggle('show', show);
}

/* ---------------------------------------------------------------
   ANIMATION LOOP
--------------------------------------------------------------- */
const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const t = clock.getElapsedTime();

  oceanUniforms.uTime.value = t;

  for (const id in storePins) {
    const p = storePins[id];
    const pulse = (Math.sin(t * 2.4 + p.pulsePhase) + 1) / 2;
    p.ring.scale.setScalar(1 + pulse * 0.9);
    p.ring.material.opacity = 0.7 - pulse * 0.45;
    p.core.position.y = 2.2 + Math.sin(t * 1.8 + p.pulsePhase) * 0.06;
    p.coreGlow.position.y = p.core.position.y;
    const glowPulse = 0.85 + Math.sin(t * 2.4 + p.pulsePhase) * 0.18;
    p.coreGlow.scale.set(0.9 * glowPulse, 0.9 * glowPulse, 1);
  }

  Object.entries(regionMeshes).forEach(([id, r], i) => {
    if (r.ringGroup.visible) {
      r.ringGroup.children.forEach((line) => {
        line.material.opacity = r.baseOpacity * (0.75 + 0.25 * Math.sin(t * 1.2 + i));
      });
    }
    if (r.cornerGlows && r.label.visible) {
      r.cornerGlows.forEach((cg, ci) => {
        const cp = (Math.sin(t * 1.6 + ci * 1.3 + i) + 1) / 2;
        cg.scale.set(0.5 + cp * 0.4, 0.5 + cp * 0.4, 1);
      });
      r.labelGlow.material.opacity = 0.55 + Math.sin(t * 1.1 + i) * 0.15;
    }
  });

  if (state.view === 'overview' && !state.cameraBusy && !orbit.dragging) {
    orbit.theta += 0.00018;
    updateCameraFromOrbit();
  }

  renderer.render(scene, camera);
}

/* =================================================================
   UI / APPLICATION LOGIC LAYER
   ================================================================= */

const el = (id) => document.getElementById(id);

function tickClock() {
  const now = new Date();
  el('clock').textContent = now.toLocaleTimeString('en-PH', { hour12: false });
}
setInterval(tickClock, 1000);
tickClock();

/* ---- Boot sequence — waits for REAL geo fetch + terrain build ---- */
async function boot() {
  const statusEl = el('boot-status');
  const fillEl = document.querySelector('.boot-bar-fill');
  if (fillEl) fillEl.style.animation = 'none'; // we drive width manually now

  const setProgress = (pct, text) => {
    if (fillEl) fillEl.style.width = pct + '%';
    if (statusEl && text) statusEl.textContent = text;
  };

  setProgress(8, 'Initializing satellite feed…');
  try {
    await loadGeography((msg) => setProgress(35, msg));
    setProgress(75, 'Placing store network…');
    buildAllStorePins();
    setProgress(95, 'Finalizing…');
    state.geoReady = true;
    renderDrillList();
    updateDashboard(null);
    setProgress(100, 'Ready.');
  } catch (err) {
    console.error('Geography load failed:', err);
    setProgress(100, 'Map data failed to load — check console.');
  }

  setTimeout(() => {
    el('boot-overlay').classList.add('hidden');
    animatePinsIn();
  }, 500);

  animate();
}
boot();

/* ---- Drill-down sidebar list (overview->groups, group->regions, region/store->stores) ---- */
function renderDrillList() {
  const list = el('region-list');
  if (!state.geoReady) {
    list.innerHTML = '<div class="panel-subhead">Select Region</div><div class="region-row" style="opacity:.5;cursor:default;">Loading map data…</div>';
    return;
  }

  if (state.view === 'overview') {
    list.innerHTML = '<div class="panel-subhead">Select Island Group</div>';
    ['luzon', 'visayas', 'mindanao'].forEach((id) => {
      const group = ISLAND_GROUPS[id];
      const stats = regionStats(id);
      const row = document.createElement('div');
      row.className = 'region-row';
      row.innerHTML = `
        <div class="region-row-left">
          <span class="region-swatch" style="background:#${group.color.toString(16).padStart(6,'0')}; color:#${group.color.toString(16).padStart(6,'0')}"></span>
          <span class="region-name">${group.name}</span>
        </div>
        <span class="region-count">${stats.total} stores</span>
      `;
      row.addEventListener('click', () => enterGroup(id));
      list.appendChild(row);
    });
    return;
  }

  if (state.view === 'group' && state.activeGroup) {
    const group = ISLAND_GROUPS[state.activeGroup];
    list.innerHTML = `<div class="panel-subhead">Regions in ${group.name}</div>`;
    const members = regionsWithStores().filter((r) => r.islandGroup === state.activeGroup);
    if (!members.length) {
      const empty = document.createElement('div');
      empty.className = 'region-row';
      empty.style.cssText = 'opacity:.5;cursor:default;';
      empty.textContent = 'No stores in this group yet.';
      list.appendChild(empty);
    }
    members.forEach((region) => {
      const stats = regionStats(region.id);
      const row = document.createElement('div');
      row.className = 'region-row' + (state.activeRegion === region.id ? ' active' : '');
      row.innerHTML = `
        <div class="region-row-left">
          <span class="region-swatch" style="background:#${region.color.toString(16).padStart(6,'0')}; color:#${region.color.toString(16).padStart(6,'0')}"></span>
          <span class="region-name">${region.name}</span>
        </div>
        <span class="region-count">${stats.total} stores</span>
      `;
      row.addEventListener('click', () => enterRegion(region.id));
      list.appendChild(row);
    });
    return;
  }

  // region or store view: list the individual stores
  list.innerHTML = '<div class="panel-subhead">Stores</div>';
  state.currentStoreList.forEach((store, idx) => {
    const meta = STATUS_META[store.status];
    const row = document.createElement('div');
    row.className = 'region-row' + (state.activeStoreIndex === idx ? ' active' : '');
    row.innerHTML = `
      <div class="region-row-left">
        <span class="region-swatch" style="background:${meta.color}; color:${meta.color}"></span>
        <span class="region-name">${store.name}</span>
      </div>
      <span class="region-count">${meta.icon}</span>
    `;
    row.addEventListener('click', () => selectStoreById(store.id));
    list.appendChild(row);
  });
}

/* ---- Dashboard stats update ---- */
function updateDashboard(id) {
  let title, tag, stats;
  if (!id) {
    title = 'Philippines Overview';
    tag = 'NETWORK';
    stats = { total: STORES.length,
      approved: STORES.filter(s=>s.status==='approved').length,
      pending: STORES.filter(s=>s.status==='pending').length,
      issue: STORES.filter(s=>s.status==='issue').length };
  } else if (ISLAND_GROUPS[id]) {
    title = ISLAND_GROUPS[id].name + ' Dashboard';
    tag = 'ISLAND GROUP';
    stats = regionStats(id);
  } else {
    title = REGIONS[id].name + ' Dashboard';
    tag = 'REGION';
    stats = regionStats(id);
  }
  el('dash-title').textContent = title;
  el('dash-tag').textContent = tag;
  el('stat-total').textContent = stats.total;
  el('stat-approved').textContent = stats.approved;
  el('stat-pending').textContent = stats.pending;
  el('stat-issue').textContent = stats.issue;
  renderDrillList();
}

/* ---- Breadcrumb ---- */
function updateBreadcrumb() {
  const bc = el('breadcrumb');
  let html = `<span class="crumb ${state.view === 'overview' ? 'active' : ''}" data-crumb="overview">Philippines</span>`;
  if (state.activeGroup) {
    html += `<span class="crumb ${state.view === 'group' ? 'active' : ''}" data-crumb="group">${ISLAND_GROUPS[state.activeGroup].name}</span>`;
  }
  if (state.activeRegion) {
    html += `<span class="crumb ${state.view === 'region' ? 'active' : ''}" data-crumb="region">${REGIONS[state.activeRegion].name}</span>`;
  }
  if (state.view === 'store' && state.activeStoreIndex >= 0) {
    const s = state.currentStoreList[state.activeStoreIndex];
    html += `<span class="crumb active" data-crumb="store">${s.name}</span>`;
  }
  bc.innerHTML = html;
  bc.querySelectorAll('.crumb').forEach((c) => {
    c.addEventListener('click', () => {
      const which = c.dataset.crumb;
      if (which === 'overview') backToOverview();
      else if (which === 'group' && state.activeGroup) enterGroup(state.activeGroup, true);
      else if (which === 'region' && state.activeRegion) enterRegion(state.activeRegion, true);
    });
  });
}

function updateActionCluster() {
  el('btn-back-overview').style.display = (state.view !== 'overview') ? 'inline-flex' : 'none';
}
el('btn-back-overview').addEventListener('click', backToOverview);

/* ---- NAVIGATION: 4-level hierarchy ---- */
function enterGroup(groupId, skipIfSame = false) {
  if (state.cameraBusy || !state.geoReady) return;
  if (skipIfSame && state.activeGroup === groupId && state.view === 'group') return;

  // hide previous group's region overlays before showing the new one
  if (state.activeGroup && state.activeGroup !== groupId) setGroupOverlaysVisible(state.activeGroup, false);

  state.activeGroup = groupId;
  state.activeRegion = null;
  state.view = 'group';
  state.currentStoreList = storesByRegion(groupId);
  closeStorePanel(true);

  const c = islandGroupCenterWorld(groupId);
  const targetVec = new THREE.Vector3(c.x, 0, c.z);

  showTransitToast(true, `Descending into ${ISLAND_GROUPS[groupId].name}…`);
  flyOrbitTo(
    { target: targetVec, radius: 26, theta: orbit.theta + 0.7, phi: 0.80 },
    2400,
    () => {
      setGroupOverlaysVisible(groupId, true);
      updateDashboard(groupId);
      updateBreadcrumb();
      updateActionCluster();
    }
  );
}

function enterRegion(regionId, skipIfSame = false) {
  if (state.cameraBusy || !state.geoReady) return;
  if (skipIfSame && state.activeRegion === regionId && state.view === 'region') return;

  const region = REGIONS[regionId];
  // ensure the parent group's overlays are showing (handles deep-link
  // / pin-click entry directly into a region without manually passing
  // through the group view first)
  if (state.activeGroup !== region.islandGroup) {
    if (state.activeGroup) setGroupOverlaysVisible(state.activeGroup, false);
    setGroupOverlaysVisible(region.islandGroup, true);
    state.activeGroup = region.islandGroup;
  }

  state.activeRegion = regionId;
  state.view = 'region';
  state.currentStoreList = storesByRegion(regionId);
  closeStorePanel(true);

  const c = regionCenterWorld(regionId);
  const targetVec = new THREE.Vector3(c.x, 0, c.z);

  showTransitToast(true, `Descending into ${region.name}…`);
  flyOrbitTo(
    { target: targetVec, radius: 13, theta: orbit.theta + 0.8, phi: 0.78 },
    2400,
    () => {
      updateDashboard(regionId);
      updateBreadcrumb();
      updateActionCluster();
    }
  );
}

function backToOverview() {
  if (state.cameraBusy) return;
  if (state.activeGroup) setGroupOverlaysVisible(state.activeGroup, false);
  state.view = 'overview';
  state.activeGroup = null;
  state.activeRegion = null;
  state.activeStoreIndex = -1;
  closeStorePanel(true);

  showTransitToast(true, 'Returning to overview…');
  flyOrbitTo(
    { target: new THREE.Vector3(0, 0, 0), radius: 56, theta: 0.62, phi: 0.92 },
    2200,
    () => {
      updateDashboard(null);
      updateBreadcrumb();
      updateActionCluster();
    }
  );
}

function selectStoreById(storeId) {
  const store = STORES.find((s) => s.id === storeId);
  if (!store || !state.geoReady) return;

  const region = REGIONS[store.region];
  if (state.activeGroup !== region.islandGroup) {
    if (state.activeGroup) setGroupOverlaysVisible(state.activeGroup, false);
    setGroupOverlaysVisible(region.islandGroup, true);
    state.activeGroup = region.islandGroup;
  }
  state.activeRegion = store.region;
  state.currentStoreList = storesByRegion(store.region);

  const idx = state.currentStoreList.findIndex((s) => s.id === storeId);
  state.activeStoreIndex = idx >= 0 ? idx : 0;
  state.view = 'store';

  flyToStore(store, () => {
    openStorePanel(store);
    updateBreadcrumb();
    updateActionCluster();
    updateDashboard(state.activeRegion);
    highlightActivePin(store.id);
  });
}

function flyToStore(store, onDone) {
  showTransitToast(true, `Flying to ${store.name}…`);
  const w = geoToWorld(store.lat, store.lon);
  const targetVec = new THREE.Vector3(w.x, 0.4, w.z);
  flyOrbitTo(
    { target: targetVec, radius: 5.5, theta: orbit.theta + 0.9, phi: 0.85 },
    2000,
    onDone
  );
}

function highlightActivePin(storeId) {
  Object.entries(storePins).forEach(([id, p]) => {
    const scale = id === storeId ? 1.6 : 1;
    p.group.scale.setScalar(scale);
  });
}

/* ---- Store detail panel (right) ---- */
function openStorePanel(store) {
  const liveStatus = store.history[state.timelineIndex].status;
  const meta = STATUS_META[liveStatus];
  el('store-status-chip').textContent = meta.icon + '  ' + meta.label;
  el('store-status-chip').className = 'store-status-chip ' + liveStatus;
  el('store-name').textContent = store.name;
  el('store-loc').textContent = store.city;
  el('store-coords').textContent = `${store.lat.toFixed(4)}° N, ${store.lon.toFixed(4)}° E`;
  el('store-category').textContent = store.category;
  el('store-update').textContent = state.timelineIndex === 5 ? store.lastUpdate : `${MONTHS[state.timelineIndex]} 2026`;
  el('store-traffic').textContent = store.footTraffic.toLocaleString();
  el('store-manager').textContent = store.manager;

  const grid = el('photo-grid');
  grid.innerHTML = '';
  store.photos.forEach((photo, i) => {
    const card = document.createElement('div');
    card.className = 'photo-card';
    card.innerHTML = `<div class="photo-card-icon">🖼️</div><div class="photo-card-label">${photo.label}</div>`;
    card.addEventListener('click', () => openLightbox(store, i));
    grid.appendChild(card);
  });

  el('store-panel').classList.add('open');
  renderDrillList();
}

function closeStorePanel(silent = false) {
  el('store-panel').classList.remove('open');
  if (!silent) {
    state.view = state.activeRegion ? 'region' : (state.activeGroup ? 'group' : 'overview');
    state.activeStoreIndex = -1;
    updateBreadcrumb();
    updateActionCluster();
    renderDrillList();
  }
}
el('store-close').addEventListener('click', () => closeStorePanel(false));

function gotoRelativeStore(delta) {
  if (state.cameraBusy || !state.currentStoreList.length) return;
  let idx = state.activeStoreIndex + delta;
  if (idx < 0) idx = state.currentStoreList.length - 1;
  if (idx >= state.currentStoreList.length) idx = 0;
  state.activeStoreIndex = idx;
  const store = state.currentStoreList[idx];
  closeStorePanel(true);
  flyToStore(store, () => {
    openStorePanel(store);
    updateBreadcrumb();
    highlightActivePin(store.id);
  });
}
el('next-store').addEventListener('click', () => gotoRelativeStore(1));
el('prev-store').addEventListener('click', () => gotoRelativeStore(-1));

/* ---- Photo lightbox ---- */
let lightboxStore = null;
function openLightbox(store, photoIndex) {
  lightboxStore = store;
  renderLightboxTabs(photoIndex);
  el('lightbox').classList.add('open');
}
function renderLightboxTabs(activeIndex) {
  const tabsWrap = el('lightbox-tabs');
  tabsWrap.innerHTML = '';
  lightboxStore.photos.forEach((p, i) => {
    const tab = document.createElement('div');
    tab.className = 'lightbox-tab' + (i === activeIndex ? ' active' : '');
    tab.textContent = p.label;
    tab.addEventListener('click', () => {
      el('lightbox-caption').textContent = `${lightboxStore.name} — ${p.label}`;
      renderLightboxTabs(i);
    });
    tabsWrap.appendChild(tab);
  });
  el('lightbox-caption').textContent = `${lightboxStore.name} — ${lightboxStore.photos[activeIndex].label}`;
}
el('lightbox-close').addEventListener('click', () => el('lightbox').classList.remove('open'));
el('lightbox').addEventListener('click', (e) => {
  if (e.target.id === 'lightbox') el('lightbox').classList.remove('open');
});

/* ---- Timeline simulation ---- */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June'];
function renderTimelineTicks() {
  const wrap = el('timeline-ticks');
  wrap.innerHTML = '';
  MONTHS.forEach((m, i) => {
    const t = document.createElement('span');
    t.className = 'timeline-tick' + (i === state.timelineIndex ? ' current' : '');
    t.textContent = m.slice(0, 3);
    wrap.appendChild(t);
  });
}
function setTimelineIndex(idx) {
  state.timelineIndex = idx;
  el('timeline-month').textContent = `${MONTHS[idx]} 2026`;
  const slider = el('timeline-slider');
  slider.value = idx;
  slider.style.setProperty('--fill', `${(idx / 5) * 100}%`);
  renderTimelineTicks();
  applyTimelineToScene(idx);
}
function applyTimelineToScene(idx) {
  STORES.forEach((s) => {
    const hist = s.history[idx];
    const p = storePins[s.id];
    if (!p) return;
    const color = statusColor(hist.status);
    p.beam.material.color.setHex(color);
    p.core.material.color.setHex(color);
    p.ring.material.color.setHex(color);
    p.coreGlow.material.color.setHex(color);
    p.groundGlow.material.color.setHex(color);
    const flashT0 = performance.now();
    function flash(now) {
      const t = Math.min((now - flashT0) / 400, 1);
      const s2 = 1 + (1 - t) * 0.8;
      p.core.scale.setScalar(s2);
      if (t < 1) requestAnimationFrame(flash);
      else p.core.scale.setScalar(1);
    }
    requestAnimationFrame(flash);
  });

  const list = state.activeRegion ? storesByRegion(state.activeRegion)
    : state.activeGroup ? storesByRegion(state.activeGroup)
    : STORES;
  const approved = list.filter((s) => s.history[idx].status === 'approved').length;
  const pending = list.filter((s) => s.history[idx].status === 'pending').length;
  const issue = list.filter((s) => s.history[idx].status === 'issue').length;
  el('stat-approved').textContent = approved;
  el('stat-pending').textContent = pending;
  el('stat-issue').textContent = issue;
}
el('timeline-slider').addEventListener('input', (e) => {
  setTimelineIndex(parseInt(e.target.value, 10));
});
renderTimelineTicks();
setTimelineIndex(5);

/* ---- Keyboard shortcuts ---- */
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (el('lightbox').classList.contains('open')) { el('lightbox').classList.remove('open'); return; }
    if (state.view === 'store') { closeStorePanel(false); return; }
    if (state.view === 'region') { enterGroup(state.activeGroup, false); return; }
    if (state.view === 'group') { backToOverview(); return; }
  }
  if (state.view === 'store') {
    if (e.key === 'ArrowRight') gotoRelativeStore(1);
    if (e.key === 'ArrowLeft') gotoRelativeStore(-1);
  }
});

updateActionCluster();
renderDrillList();
