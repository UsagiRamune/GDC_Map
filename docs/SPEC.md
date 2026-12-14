# GDC_Map — Specification

Status: draft v0.2 (2026-12-15) — 2:1 world, nested polities schema applied. Owner: Yuuko.

## 1. Goal

A personal map-making tool for a novel. One very large world map that can be panned freely and zoomed
from "whole world" down to "village streets", gaining detail as you zoom in. The map is a mix of
procedurally generated terrain and hand editing, and every placed thing (city, border, label, landmark)
is data that can be listed, sorted, filtered, and linked to notes and chapters.

Non-goals (for now): multiplayer real-time editing, battle maps / dungeon maps, 3D.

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

## 5. Terrain: chunks & LOD

- Chunk texture size: `512 × 512` px.
- LOD quadtree: a chunk at level `n` covers `512 · 2ⁿ` world units on each side.
  `maxLod = ceil(log2(max(width, height) / 512))`. For 32768 × 16384: levels `0..6`; at level 6 the
  world is a **2 × 1** grid of chunks (only the top row exists). In general, at level `n` the grid is
  `ceil(width / (512·2ⁿ)) × ceil(height / (512·2ⁿ))`; never request chunks outside that grid, and
  chunks that overhang the world edge are clipped/masked to the world bounds.
- Pick LOD from viewport scale: the level where one texture pixel ≈ one screen pixel.
- Only chunks intersecting the view (+1 chunk margin) are requested. Keep an LRU texture cache
  (start at ~256 textures; tune by measuring GPU memory). Destroy evicted textures.
- While a fine chunk loads, keep showing the coarser parent chunk (no holes, no flashing).

### Generation (deterministic)

`height(x, y) = continentMask(x, y) · fbm(x, y, octaves(lod)) + edits(x, y)`

- `fbm` = fractal simplex noise. **More octaves at finer LOD** → detail appears when zooming in, and
  the coarse shape stays identical because lower octaves are the same at every level.
- `continentMask` gives large land masses (low-frequency noise and/or user-placed continent seeds).
- **Isotropic sampling:** noise is sampled at `(x, y) / featureScale` with ONE scale for both axes.
  Never normalize x by width and y by height separately — on a 2:1 world that stretches every
  continent horizontally. Edge falloff (ocean near the world border) is computed per axis from the
  distance to the nearest edge, so it also works for non-square worlds.
- Biome = f(height, moisture, temperature), overridden by painted biome where present.
- Coloring: biome palette + hillshade from height gradient.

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

## 8. Sync strategy (phase 5)

- Local-first: the app only reads/writes Dexie. A sync service pushes dirty rows and pulls rows
  with `updated_at > lastPulledAt`. Last-write-wins per row (single user, so conflicts are rare).
- Generated terrain is never uploaded — it's reproducible from the seed. Only edit tiles are uploaded.

## 9. Performance budgets

- Pan/zoom: 60 fps on a mid laptop with a full screen of chunks and ~5k visible features.
- Chunk generation: < 50 ms per 512² chunk in a worker; worker pool = `navigator.hardwareConcurrency - 1` (max 4).
- No main-thread task > 16 ms during navigation.
- Initial load of an existing map: < 2 s to first interactive view.

## 10. Phase plan

Each phase ends with a deployable build on Vercel.

### Phase 1 — Viewport + procedural terrain  ← start here
- Scaffold Vite + React + TS strict, ESLint, Vitest, scripts from CLAUDE.md, `.env.example`.
- Pixi app + pixi-viewport: drag pan, wheel zoom to cursor, keyboard pan, clamp to world bounds, zoom-to-fit.
- Chunk manager with LOD selection, LRU cache, parent-chunk fallback.
- Worker pool (Comlink) generating chunks from seed: continent mask + fbm + simple biome coloring + hillshade.
- Debug overlay (toggle): FPS, current LOD, chunks loaded/pending/cached, camera position.
- UI: seed input + "regenerate", sea level slider.
- Tests: determinism (same seed → same pixels), chunk/LOD math, coordinate transforms.

**Done when:** zooming from full world to LOD 0 shows progressively more coastline detail, never shows
holes or flashing, stays ~60 fps while panning, and the same seed always produces the same world.

### Phase 2 — Terrain editing & environment
- Command/undo system. Height brush (raise/lower/smooth/flatten), biome brush, sparse edit tiles.
- Asset stamping + scatter brush; asset registry that accepts her own PNG/SVG art.
- Layer panel (visibility toggles). Save/load maps locally in Dexie.

### Phase 3 — Cities, borders, routes, labels
- Feature types from §6 with create/select/move/edit tools; property inspector panel.
- Region drawing with Turf ops (union, subtract, snap to coastline); auto area.
- Labels incl. curved labels along a path. min/max zoom visibility.
- Polity editor: create polities, nest them (drag in a tree), set relation type + chapter range,
  assign regions/settlements; parent borders drawn as the union of children (thicker line, own color).
- Local Dexie schema mirrors §7 (the Supabase schema already exists; no cloud use until phase 5).

### Phase 4 — Data panel & notes
- TanStack Table of all features: search, sort, filter (type, polity incl. descendants, tags, chapter range); row click → flyTo.
- Polity tree view (collapsible, HRE-style nesting) alongside the table.
- Map-side filter: dim/hide features not matching the active filter.
- Notes linked to features and chapters.

### Phase 5 — Cloud & export
- Supabase Auth + sync service (§8). Edit tiles to Storage.
- PNG export of an area at chosen resolution (render offscreen in tiles, stitch).
- Polish: minimap, keyboard shortcuts, settings.

### Later ideas
- Character journey paths + travel-time by mode (walk/horse/ship).
- Timeline slider: borders and features by chapter.
- Voronoi-based political region suggestion.
