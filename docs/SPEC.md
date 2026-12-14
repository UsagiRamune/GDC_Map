# GDC_Map — Specification

Status: draft v0.4 (2026-12-15) — Azgaar-depth world generator, layers, versioned saves, territory timeline, 2D + 3D. Owner: Yuuko.

## 1. Goal

A personal map-making tool for a novel. One very large world map that can be panned freely and zoomed
from "whole world" down to "village streets", gaining detail as you zoom in. The map is a mix of
procedurally generated terrain and hand editing, and every placed thing (city, border, label, landmark)
is data that can be listed, sorted, filtered, and linked to notes and chapters.

**Positioning:** the depth of Azgaar's Fantasy Map Generator (a simulated world: climate, rivers,
cultures, religions, states, provinces, burgs, routes, economy, emblems…) but **much easier to use**,
built for a novelist: everything editable, story/chapter aware, versioned saves with rollback,
Google-Maps-style zoom, and both 2D and 3D views.

Non-goals (for now): multiplayer real-time editing, battle maps / dungeon maps.

## 2. Feature list

| Area | Features |
|---|---|
| Navigation | Free pan (drag, WASD/arrows), smooth zoom (wheel/pinch) around cursor, zoom-to-fit, minimap |
| Terrain | Generate from seed (continents, coastline, height); sea level slider; raise/lower/smooth brush; biome painting (forest, desert, snow, swamp, grassland, …) |
| Environment | Stamp assets (mountains, trees, hills, ruins…) with scatter brush; custom asset packs (her own art) |
| Cities | Place settlements (capital, city, town, village, landmark) with name, population, polity, tags |
| Borders | Draw/edit region polygons per polity (nested: empire → kingdom → duchy …); snap to coast; show area; border history by chapter (later) |
| Routes | Roads, rivers, sea routes as polylines; character journey paths with travel-time estimate (later) |
| Labels | Text labels for regions, seas, mountain ranges; curved labels along a path |
| Data panel | Table of all features: search, sort, filter by type/polity/tag/chapter; click a row → camera flies there |
| Notes | Notes attached to any feature, linked to chapter numbers |
| Persistence | Local-first (IndexedDB) + optional cloud sync (Supabase) |
| Export | High-resolution PNG of a selected area or the whole map |
| Editing | Undo/redo for everything; layer visibility toggles |

## 3. Architecture

```
┌──────────────── Browser ────────────────────────────────────────────┐
│ React UI (ui/)  ── reads/writes ──►  Zustand stores (data/)          │
│                                        │        ▲                     │
│                              commands  ▼        │ events              │
│                              Engine API (engine/) ─ PixiJS + viewport │
│                                        │                              │
│                         Comlink        ▼                              │
│                         Worker pool (gen/)  — chunk generation        │
│                                                                       │
│ Dexie (IndexedDB) ◄──── persistence layer (data/) ────► Supabase     │
└───────────────────────────────────────────────────────────────────────┘
```

- **UI layer**: panels, toolbar, tables. Never per-frame.
- **Store**: document state (features, polities, notes, settings, active tool). Undo history lives here.
- **Engine**: owns the Pixi Application, viewport, layers, chunk manager, feature renderers, hit testing.
  Exposes a small API: `flyTo`, `setTool`, `setLayerVisible`, `onPointer…`, `getViewBounds`.
- **Workers**: generate terrain chunks from `(seed, lod, cx, cy, edits)` and return an `ImageBitmap`
  plus optional raw data (height/biome arrays) via transferables.

## 4. World & coordinates

- World units: `1 unit = 1 pixel at the most detailed zoom (LOD 0)`.
- Default world size: **`32768 × 16384` units (2:1 landscape)**. Configurable per map; width and height
  must each be a **multiple of 512** (chunk size). They do NOT need to be powers of two or equal.
- Origin top-left, +x right, +y down (matches Pixi). PostGIS stores the same numbers with SRID 0.
- Distance scale: per-map setting `unitsPerKm` for travel/area calculations.
- Zoom-to-fit fits the whole 2:1 world into the viewport (letterboxed on taller screens).
- **Latitude/longitude mapping:** the 2:1 world maps to an equirectangular projection. Per-map
  setting `latitudeRange` (default `[-90, 90]` = whole planet, equator in the middle) and
  `longitudeRange` (default `[-180, 180]`). A map of only a northern region uses e.g. `[20, 70]`
  (cold north, warm south). Climate (§11) and the globe view (§15) both use this. Resolves D10.

## 5. Terrain: chunks & LOD

- Chunk texture size: `512 × 512` px.
- LOD quadtree: a chunk at level `n` covers `512 · 2ⁿ` world units on each side.
  `maxLod = ceil(log2(max(width, height) / 512))`. For 32768 × 16384: levels `0..6`; level 5 is a
  **2 × 1** grid, and level 6 is a single chunk whose bottom half overhangs the world (see DECISIONS D4). In general, at level `n` the grid is
  `ceil(width / (512·2ⁿ)) × ceil(height / (512·2ⁿ))`; never request chunks outside that grid, and
  chunks that overhang the world edge are clipped/masked to the world bounds.
- Pick LOD from viewport scale: the level where one texture pixel ≈ one screen pixel.
- Only chunks intersecting the view (+1 chunk margin) are requested. Keep an LRU texture cache
  (start at ~256 textures; tune by measuring GPU memory). Destroy evicted textures.
- While a fine chunk loads, keep showing the coarser parent chunk (no holes, no flashing).

### Generation (deterministic)

`height(x, y) = base(x, y) + mountainMask(x, y) · ridged(x, y) + edits(x, y)`

- `base` = continent mask + **gentle, low-amplitude** fbm. Lowlands are mostly smooth: plains,
  rolling hills. Fine fractal detail is spent on the **coastline** (land/sea boundary), not on the
  interior.
- `mountainMask` = a low-frequency, domain-warped noise that is ~0 almost everywhere and rises only
  in long bands → mountain ranges appear in a few places, like real ranges, not everywhere.
- `ridged` = ridged multifractal noise, only visible where `mountainMask > 0`. That is the only
  "rough" part of the terrain.
- **More octaves at finer LOD** → detail appears when zooming in, and the coarse shape stays
  identical because lower octaves are the same at every level.
- Height is used for logic (sea, biomes, where mountain icons go, rivers later) much more than for
  shading. See §6A: the map is drawn as an illustrated paper map, not a shaded relief.
- **Isotropic sampling:** noise is sampled at `(x, y) / featureScale` with ONE scale for both axes.
  Never normalize x by width and y by height separately — on a 2:1 world that stretches every
  continent horizontally. Edge falloff (ocean near the world border) is computed per axis from the
  distance to the nearest edge, so it also works for non-square worlds.
- Biome = f(height, moisture, temperature), overridden by painted biome where present.
- Coloring: see §6A (flat illustrated palette). Hillshade is off by default (optional subtle toggle).

### Edits (painting)

- Height edits and biome overrides are stored as **sparse edit tiles** at a fixed edit resolution
  (e.g. 1 sample per 4 world units, tile = 256×256 samples). Only touched tiles exist.
- Painting a stroke: update edit tiles → invalidate affected chunks at every LOD → regenerate.
- Undo for strokes: command stores before/after for touched edit tiles.

## 6. Vector features

Everything that isn't terrain is a feature with world-coordinate geometry:

| type | geometry | examples |
|---|---|---|
| `settlement` | Point | capital, city, town, village |
| `landmark` | Point | ruins, temple, tower |
| `asset` | Point (+ scale, rotation, assetId) | stamped mountains, trees |
| `region` | Polygon / MultiPolygon | kingdom, province borders |
| `route` | LineString | road, river, sea route, journey |
| `label` | Point or LineString (curved) | "The Ashen Sea" |

- Spatial index: rbush over feature bounding boxes → visible-set query + hit testing.
- Each type has `minZoom/maxZoom` defaults (overridable per feature) so zoomed-out views stay clean.
- Stamped assets can be numerous → render with batched sprites / particle container.

## 6A. Art direction: illustrated paper map

Reference look: Inkarnate-style fantasy map. **Readability first.** Relief is shown with drawn
icons (mountains, hills, forests), not with shaded height.

- **Land:** warm parchment base + soft, low-contrast biome tints (green lowlands, olive hills,
  ochre/golden dry land, pale snow, muted swamp). Large flat areas of color, subtle paper grain
  texture, gentle color variation via very low-frequency noise. No hillshade by default.
- **Coastline:** a crisp dark ink outline on the land edge, plus a light "shore glow" band.
- **Water:** teal/blue-green, darker in deep water, lighter in shallows; 2–3 thin **ripple lines**
  that follow the coast at fixed distances (classic fantasy map look); soft vignette/clouds at the
  far zoom only. Ripple lines need a distance-to-coast field, so chunk generation samples a margin
  around each chunk (no seams at chunk edges).
- **Mountains / hills / forests:** drawn as icons (sprites) placed by the decoration system (§6C),
  sorted by y so lower icons overlap higher ones.
- **Settlements & landmarks:** illustrated icons (castle, city, town, village, mine, temple, ruin…)
  with a banner/plaque label style like the reference.
- **Routes:** roads as dotted/dashed ink lines (major roads thicker/solid), rivers as tapered blue lines.
- **Borders:** dashed or dotted lines in polity color with a soft inner color wash; parent polity
  borders thicker than child borders.
- **Labels:** serif/"engraved" fonts. Sea names italic and letter-spaced along a curve; region and
  mountain-range names letter-spaced and faint; city names on plaques.
- All styling lives in a **theme object** (colors, line widths, fonts, icon sets) so the look can be
  tuned or swapped (e.g. "parchment", "clean atlas") without touching rendering code.
- The icon/asset set is designed to be replaced by Yuuko's own art: every icon is looked up by
  `assetId` from an asset registry; ship simple placeholder icons first.

## 6B. Zoom bands & label placement (Google-Maps-like)

What is visible depends on the zoom band, so the map is never cluttered:

| Band | Roughly | Shows |
|---|---|---|
| **Z0 World** | whole world on screen | ocean/sea names, continent names, top-level polity names, capitals only, major mountain ranges as large icons |
| **Z1 Realm** | one kingdom fills the screen | kingdom/duchy borders, major cities, major roads & rivers, range/forest names |
| **Z2 Province** | a province | towns, all roads, rivers, lakes, landmarks, bay/strait names |
| **Z3 Local** | a few towns | villages, mines, farms, small landmarks, road names |
| **Z4 Detail** | max zoom | everything incl. hamlets and minor POIs |

- Every feature has a **rank** (importance) and a default band range from its type/subtype
  (e.g. capital: Z0–Z4, city: Z1–Z4, village: Z3–Z4, road name: Z3–Z4), overridable per feature.
- **Label collision:** labels are placed in priority order (band, rank, then size); a label that
  collides with an already-placed label is hidden for that frame. Placement re-runs only when the
  zoom band or view changes enough, not every frame.
- **Two kinds of size:** map art (terrain, environment icons, borders) scales with the map;
  POI markers and labels are **screen-space** (constant pixel size, clamped) like Google Maps.
- Environment icons swap density by band: at Z0 a range is a few big mountain icons; at Z3 it is
  many smaller icons plus foothills.

## 6C. Procedural decoration (environment)

Placing every tree by hand is impossible at this scale, and storing millions of trees is too.

- **Generated decoration:** per chunk and per band, deterministic from `(seed, chunk, band)`:
  mountains where `mountainMask` is high, hills on rolling ground, forests from the biome/moisture
  map, scattered rocks/dead trees in dry land, etc. Uses blue-noise / Poisson-disk placement with
  jitter so it looks hand-drawn, not gridded. Not stored — regenerated like terrain.
- **User control:** paint "forest here / no forest here" masks and density brushes; hand-place
  individual icons (stored as `asset` features) on top. Generated icons are removed where a
  feature (city, road) sits on them.
- **Named areas:** forests, mountain ranges, deserts, seas, bays can be named as `region`/`label`
  features so they get labels and appear in the data panel.

## 7. Data model (Supabase, Postgres + PostGIS)

**Already applied** to project `fjmeqkctouakibnvkbjh`. Source of truth: `supabase/migrations/`.
Read the migration SQL for exact columns/constraints; summary:

```
maps              id, owner_id → auth.users, name, seed, width (32768), height (16384),
                  units_per_km, settings jsonb, timestamps, deleted_at
polities          id, map_id, name, kind (empire|kingdom|principality|duchy|county|march|barony|
                  free_city|city_state|theocracy|republic|confederation|league|tribe|province|
                  district|other), is_sovereign, color, capital_feature_id → features,
                  tags[], chapter_from/to, sort_order, props jsonb, timestamps, deleted_at
polity_relations  id, map_id, subject_id → polities, overlord_id → polities,
                  relation (part_of|vassal|member_state|protectorate|tributary|personal_union|
                  autonomous|occupied), is_primary, chapter_from/to, props, timestamps, deleted_at
features          id, map_id, type (settlement|landmark|asset|region|route|label), subtype, name,
                  geom geometry(Geometry, 0), polity_id → polities, tags[], min/max_zoom,
                  chapter_from/to, props jsonb, timestamps, deleted_at
notes             id, map_id, feature_id?, polity_id?, chapter, title, body, tags[], timestamps
edit_tiles        (map_id, kind height|biome, tx, ty) pk, storage_path, updated_at
```

### Nested polities (empires inside empires)

Political structure is a **graph, not a single parent column**, because a polity can sit under
several overlords (e.g. a duchy that is a vassal of a kingdom *and* a member state of an
HRE-style empire), and those ties change by chapter.

- `polities` = the entities (any level: empire → kingdom → duchy → county, free cities,
  administrative provinces with `is_sovereign = false`).
- `polity_relations` = edges "subject is under overlord", typed and chapter-ranged.
  `is_primary` marks the parent used for the main tree view (keep at most one per subject per chapter).
- Trigger guards: same map only; **no cycles** (an empire can't end up inside its own member).
- Territory: `region` features belong to the **lowest** polity that owns them. A parent's territory
  is computed, never stored twice.
- SQL helpers (all respect RLS):
  - `polity_tree(map_id, chapter?)` → rows `(polity_id, parent_id, relation, depth, path)`
  - `polity_descendants(polity_id, chapter?)` → every polity under it (all relation types), incl. itself
  - `polity_territory(polity_id, chapter?)` → union geometry of its regions and all descendants'
- Settlements/landmarks link to a polity via `features.polity_id`; "all cities in the Empire" =
  features whose polity_id is in `polity_descendants(empire)`.
- Client mirrors this: the data panel shows polities as a collapsible tree and filters
  "in polity X" include descendants.

### Other rules
- RLS on every table: only the map owner (`maps.owner_id = auth.uid()`).
- Geometry type must match feature type (CHECK constraint).
- Soft delete (`deleted_at`) so sync can propagate deletions.
- Dexie mirrors the same tables locally (+ a `dirty` flag / `updated_at` for sync).
- New DB changes = a new file in `supabase/migrations/` named `<timestamp>_<name>.sql`; never edit applied ones.

## 8. Sync strategy (phase 9)

- Local-first: the app only reads/writes Dexie. A sync service pushes dirty rows and pulls rows
  with `updated_at > lastPulledAt`. Last-write-wins per row (single user, so conflicts are rare).
- Generated terrain is never uploaded — it's reproducible from the seed. Only edit tiles are uploaded.

## 9. Performance budgets

- Pan/zoom: 60 fps on a mid laptop with a full screen of chunks and ~5k visible features.
- Chunk generation: < 50 ms per 512² chunk in a worker; worker pool = `navigator.hardwareConcurrency - 1` (max 4).
- No main-thread task > 16 ms during navigation.
- Initial load of an existing map: < 2 s to first interactive view.

## 10. Phase plan

Each phase ends with a deployable build on Vercel. Order matters: foundations first, because every
later system depends on undo, autosave, locking, and the layer registry.

### Phase 1 — Viewport + procedural terrain  ✅ done

### Phase 1.5 — Terrain shape + base look  ← next
- Terrain shape rework per §5 (smooth lowlands, coastline detail, masked mountain ranges).
- Theme object + two base themes sharing all data: **Political** (Azgaar-like flat atlas) and
  **Illustrated** (parchment, §6A). Hillshade only as an optional layer.
- Coast ink line, shore glow, coastal ripple lines (margin-sampled, no seams).
- Latitude range setting (§4) feeding a simple temperature gradient for biome colors.
- Zoom band computation (§6B) shown in the debug overlay. Worker warm-up.

### Phase 2 — Foundations: document, undo, autosave, versions, layers
- Map document model + Dexie storage (§13). Command system with undo/redo for every edit.
- Autosave + snapshots + version history panel with restore/rollback + file export/import (§13).
- Layer registry, layer panel with toggles and **layer presets** (§12).
- Lock model: every generated thing can be locked/user-owned so regeneration never destroys edits (§11).

### Phase 3 — World generator: physical
- Voronoi cell graph over the world (§11). Heightmap templates + heightmap brush editing.
- Climate: temperature (latitude + altitude), wind, precipitation. Biomes. Lakes. Rivers (flow
  accumulation), rendered as tapered lines. Ice. Coastline/features (islands, lakes, seas detection).
- Layers: heightmap, biomes, rivers, lakes, temperature, precipitation, cells, grid, coordinates.

### Phase 4 — World generator: people
- Name bases (per-culture name generation). Cultures, religions (spread over cells).
- States + provinces (nested via polity_relations), burgs (capitals, cities, towns, villages) with
  population, routes (roads, trails, sea routes). Emblems (coat of arms) generator.
- "Regenerate X" for each system, respecting locks (§11).
- Layers: states, provinces, cultures, religions, borders, routes, burgs/icons, labels, emblems, population.

### Phase 5 — Editors & story tools
- Inspector side panel for every entity (no floating dialog maze). Ctrl+K search everything.
  Right-click context menu ("add village here", "name this sea").
- **Territory brush:** paint cells to expand/shrink a state or province; borders recompute live.
- **Story timeline (§14):** chapter slider; territory changes, founded/destroyed burgs, renamed
  places as chapter-stamped events.
- Burg, route, river, label, marker, note editors. Data tables with sort/filter (TanStack).

### Phase 6 — Illustrated detail & labels
- Procedural decoration (§6C): mountains, hills, forests icons by band. Asset registry with her art.
- Label collision + rank (§6B), curved sea/region labels, plaques. Burg zoom-in town plan (gimmick).

### Phase 7 — 3D scene & Globe (§15)

### Phase 8 — Simulation extras (pick as needed)
- Economy: goods, markets, trade routes. Military units. Rulers/dynasties. Diplomacy matrix.
  Zones (disasters, wars). Journeys: character travel paths with travel time and playback animation.
  Fog of war per chapter.

### Phase 9 — Cloud & export
- Supabase Auth + sync (§8), snapshots in Storage. PNG/SVG export, print (B&W ink) theme.

## 11. World simulation (cell graph)

- A **Voronoi cell graph** (d3-delaunay over jittered/Poisson points, ~100k cells default, setting)
  is the simulation grid, like Azgaar. Computed in a worker from `(seed, settings)`; deterministic.
- Each cell stores packed typed arrays: height, temperature, precipitation, biome, flux (river flow),
  culture, religion, state, province, population, feature id (ocean/sea/lake/island).
- The fine noise terrain (§5) is only for *drawing detail*; the cell graph is for *thinking*.
  Coastline at high zoom comes from the noise; simulation decisions come from cells.
- **Pipeline as a dependency graph** of systems:
  `heightmap → features → climate → biomes → rivers/lakes → suitability → cultures → religions →
  states → provinces → burgs → routes → economy/military/emblems/names`.
  "Regenerate X" re-runs X and everything downstream.
- **Locks:** every generated entity has `origin: generated | user` and `locked: boolean`.
  Regeneration keeps user/locked entities and generates around them (e.g. regenerate burgs keeps
  locked cities; regenerate states keeps locked states' cells).
- Outputs are normal entities (polities, features) so they appear in tables, editors, and sync.
- Borders = boundaries between cells of different owners, smoothed (Chaikin) and clipped to land.

## 12. Layers & map styles

- **Layer registry:** each layer = `{ id, group, render, dataDeps, defaultBands, style }`.
  Toggling a layer never regenerates data; it only shows/hides a render.
- Planned layers (Azgaar parity+): texture, heightmap, relief (hillshade), lakes, biomes, cells,
  grid, coordinates, wind rose, rivers, ice, temperature, precipitation, population, cultures,
  religions, states, provinces, borders, zones, routes, burgs/icons, markers, labels, emblems,
  goods, markets, trade, military, rulers, journeys, scale bar, vignette, fog of war.
- **Layer presets** (Political, Illustrated, Physical, Cultural, Religions, Heightmap, custom saved).
- **Themes** style every layer (colors, line widths, fonts, icon sets). Political and Illustrated
  ship first; Print (B&W) later.

## 13. Persistence, autosave & versions

- **Document = seed + generation settings + user edits.** Generated data is reproducible, so saves
  stay small; caches (cell graph, chunk textures) are rebuilt or cached separately.
- Every edit is a command (undo/redo). Commands are appended to an **operation log** in Dexie.
- **Autosave:** continuous (debounced ~1 s) — closing the tab never loses work.
- **Snapshots:** automatic every N minutes of editing, before every "regenerate"/destructive tool,
  and manual named snapshots ("before chapter 12 war"). Retention policy: keep all named, thin out
  automatic ones (e.g. hourly for a day, daily for a month).
- **Version history panel:** list snapshots, preview on the map (read-only), **restore** (restore
  creates a new snapshot first, so rollback is itself undoable), duplicate as a new map.
- **Export/import** a single `.gdcmap` file (zipped JSON + binary edit tiles) for backup/sharing.
- Cloud (phase 9) syncs documents + snapshots to Supabase.

## 14. Story timeline & territory changes

- Chapters are a first-class axis. Polities, relations, features already have `chapter_from/to` (§7).
- **Territory** is cell ownership (state/province per cell). The base assignment comes from the
  generator or the territory brush; story changes are stored as **territory events**:
  `{ chapter, cells[], from_polity, to_polity, note }` ("ch. 12: Duchy of X annexes the river valley").
- Ownership at chapter N = base + all events with `chapter <= N`, replayed (cached per chapter).
- Timeline slider shows the world at any chapter: borders, owners of burgs, renamed places,
  founded/destroyed burgs. Optional animation between chapters.
- Planned DB change (phase 5 migration): `territory_base` (binary ownership per map) and
  `territory_events` tables; `region` features remain for hand-drawn areas (named forests, zones).

## 15. 3D scene & Globe

- **3D scene:** three.js; terrain mesh displaced by the heightmap of the visible area, textured with
  the current 2D map render (any theme/layers), water plane, sun position/time of day, camera orbit.
  LOD by distance; same chunk textures reused.
- **Globe:** the 2:1 equirectangular world maps directly onto a sphere (thanks to §4 lat/long
  ranges); rotate/zoom; labels as sprites.
- 3D/Globe are **view modes** over the same document; editing stays in 2D (later: pick a point in
  3D to jump to it in 2D).

## Later ideas
- Burg zoom-in procedural town plans; city-level street maps.
- Voronoi-based political suggestions, diplomacy simulation.
