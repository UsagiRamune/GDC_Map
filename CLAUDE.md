# GDC_Map — project guide for Claude

A web app for building large, zoomable fantasy maps for a novel: procedural terrain + hand painting,
environment stamping, cities, borders, labels, and strong sort/filter over everything placed on the map.

**Read `docs/SPEC.md` before starting any task.** It holds the architecture, data model, and the phase plan.
Work on one phase at a time; don't build ahead of the current phase.

## Communication with the owner (Yuuko)

- Reply in Thai, casual tone (she calls herself กู and you มึง; you may do the same). Code, comments, and commit messages stay in English.
- End every round of implementation with:
  1. a short summary of what changed (files + why), and
  2. a checklist of what she should test herself (concrete steps: "zoom out fully, pan to the corner, check X").
- If a decision in SPEC.md turns out wrong, say so and propose the change before diverging.

## Stack

- Vite + React + TypeScript (strict)
- PixiJS v8 (WebGL) + pixi-viewport for the map canvas — check version compatibility when installing
- simplex-noise, d3-delaunay for generation
- Turf.js / polygon-clipping for border geometry
- rbush for spatial indexing
- Zustand (+ Immer) for state
- TanStack Table for list/sort/filter panels
- Web Workers via Comlink for generation
- Dexie (IndexedDB) for local persistence — local-first
- Supabase (Postgres + PostGIS, Storage, Auth) for sync — region ap-southeast-1, project ref `fjmeqkctouakibnvkbjh`
- Vitest for unit tests
- Deploy: GitHub → Vercel (auto deploy on push to `main`)

## Folder layout

```
src/
├─ ui/        React only: toolbar, panels, dialogs, tables
├─ engine/    PixiJS: viewport, layers, chunk manager, LOD, renderers. NO React imports.
├─ gen/       Pure generation logic + worker entry points (noise, heightmap, biomes, Voronoi)
├─ tools/     Editing tools (brush, stamp, city, border, label) — each a self-contained module
├─ data/      Zustand stores, Dexie schema, Supabase sync, command/undo system
├─ types/     Shared types
└─ lib/       Small shared helpers (math, coords, LRU)
supabase/migrations/   SQL migrations (never change the DB by hand in the dashboard)
docs/                  SPEC.md and design notes
```

## Rules

- TypeScript strict, no `any`. Shared types live in `src/types`.
- `engine/` never imports React. React talks to the engine through the store and a small engine API.
  React must not re-render per frame — never put camera position or per-frame data in React state.
- Everything in `gen/` is pure and deterministic from `(seed, inputs)` and has Vitest tests.
- Heavy work (chunk generation, Voronoi, big geometry ops) runs in a Web Worker, never on the main thread.
- All map edits go through the command system (`data/commands`) so undo/redo works everywhere.
- World coordinates are the single source of truth; screen coords only exist inside the engine.
- Secrets: only `VITE_SUPABASE_URL` and the publishable/anon key in `.env.local` (git-ignored). Never commit keys.
  Keep `.env.example` up to date.
- DB changes only via files in `supabase/migrations/`. Every table has RLS enabled.
- Small commits, conventional messages (`feat:`, `fix:`, `refactor:`, `test:`, `docs:`).
- Before saying a task is done: `npm run typecheck`, `npm run test`, `npm run build` all pass.

## Commands

- `npm run dev` — Vite dev server (http://localhost:5173)
- `npm run build` — typecheck (`tsc -b`) then production build into `dist/`
- `npm run preview` — serve the production build locally
- `npm run typecheck` — `tsc -b` (both tsconfigs set `noEmit`)
- `npm run lint` — ESLint (also enforces "no React in `engine/` or `gen/`")
- `npm run test` — Vitest, single run (`npm run test:watch` for watch mode)
  Always go through these scripts, not `npx vitest`: they start Vitest via `scripts/vitest.mjs`, which works
  around a Vitest-on-Windows bug (every test file fails with `Cannot read properties of undefined (reading 'config')`
  when the shell's working directory has a lower-case drive letter). Details: `docs/DECISIONS.md` D15.

Tests live next to the code as `*.test.ts`. TypeScript is pinned to `~6.0` because typescript-eslint
does not support TS 7 yet — don't bump it without checking that peer range.
