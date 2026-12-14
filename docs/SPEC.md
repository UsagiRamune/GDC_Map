# GDC_Map — Specification

Status: draft v0.1 (2026-12-15). Owner: Yuuko.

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
| Cities | Place settlements (capital, city, town, village, landmark) with name, population, faction, tags |
| Borders | Draw/edit region polygons per faction; snap to coast; show area; border history by chapter (later) |
| Routes | Roads, rivers, sea routes as polylines; character journey paths with travel-time estimate (later) |
| Labels | Text labels for regions, seas, mountain ranges; curved labels along a path |
| Data panel | Table of all features: search, sort, filter by type/faction/tag/chapter; click a row → camera flies there |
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
- **Store**: document state (features, factions, notes, settings, active tool). Undo history lives here.
- **Engine**: owns the Pixi Application, viewport, layers, chunk manager, feature renderers, hit testing.
  Exposes a small API: `flyTo`, `setTool`, `setLayerVisible`, `onPointer…`, `getViewBounds`.
- **Workers**: generate terrain chunks from `(seed, lod, cx, cy, edits)` and return an `ImageBitmap`
  plus optional raw data (height/biome arrays) via transferables.

## 4. World & coordinates

- World units: `1 unit = 1 pixel at the most detailed zoom (LOD 0)`.
- Default world size: `16384 × 16384` units (configurable per map, power of two).
- Origin top-left, +x right, +y down (matches Pixi). PostGIS stores the same numbers with SRID 0.
- Distance scale: per-map setting `unitsPerKm` for travel/area calculations.

## 5. Terrain: chunks & LOD

- Chunk texture size: `512 × 512` px.
- LOD quadtree: a chunk at level `n` covers `512 · 2ⁿ` world units. For 16384 world: levels `0..5`
  (level 5 = whole world in one chunk).
- Pick LOD from viewport scale: the level where one texture pixel ≈ one screen pixel.
- Only chunks intersecting the view (+1 chunk margin) are requested. Keep an LRU texture cache
  (start at ~256 textures; tune by measuring GPU memory). Destroy evicted textures.
- While a fine chunk loads, keep showing the coarser parent chunk (no holes, no flashing).

### Generation (deterministic)

`height(x, y) = continentMask(x, y) · fbm(x, y, octaves(lod)) + edits(x, y)`

- `fbm` = fractal simplex noise. **More octaves at finer LOD** → detail appears when zooming in, and
  the coarse shape stays identical because lower octaves are the same at every level.
- `continentMask` gives large land masses (low-frequency noise and/or user-placed continent seeds).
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

```sql
create extension if not exists postgis;

maps        (id uuid pk, owner uuid → auth.users, name text, seed bigint,
             width int, height int, units_per_km real, settings jsonb,
             created_at, updated_at)

factions    (id uuid pk, map_id → maps, name text, color text, tags text[], props jsonb)

features    (id uuid pk, map_id → maps, type text, name text,
             geom geometry(Geometry, 0),
             faction_id → factions null, tags text[], min_zoom real, max_zoom real,
             chapter_from int null, chapter_to int null,
             props jsonb, created_at, updated_at, deleted_at null)
             -- indexes: gist(geom), (map_id, type), gin(tags), gin(props)

notes       (id uuid pk, map_id → maps, feature_id → features null,
             chapter int null, title text, body text, created_at, updated_at)

edit_tiles  (map_id → maps, kind text /* 'height' | 'biome' */, tx int, ty int,
             storage_path text, updated_at, pk(map_id, kind, tx, ty))
             -- binary tile data lives in Supabase Storage bucket `edit-tiles`
```

- RLS on every table: owner of the map only.
- Soft delete (`deleted_at`) so sync can propagate deletions.
- Dexie mirrors the same tables locally (+ a `dirty` flag / `updated_at` for sync).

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
- Supabase migrations for the schema in §7 (local only use until phase 5).

### Phase 4 — Data panel & notes
- TanStack Table of all features: search, sort, filter (type, faction, tags, chapter range); row click → flyTo.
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
