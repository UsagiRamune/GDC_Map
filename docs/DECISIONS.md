# Decisions log

Judgement calls made while implementing, where SPEC.md was silent, ambiguous, or looked wrong.
Newest phase last. Each entry: what was decided, why, and how to change it.

## Phase 1 — Viewport + procedural terrain

### D1. Zoom range: fit-to-world … 4×
- **Decided:** minimum zoom is exactly "whole world fits" (you cannot zoom out further); maximum is
  scale 4 (one LOD 0 texel = 4 screen pixels).
- **Why:** the spec gives no limits. Zooming out past fit only shows empty background, and past 4×
  LOD 0 is visibly blurry with nothing new to see until later phases add street-level detail.
- **Change it:** `MAX_SCALE` in `src/engine/MapEngine.ts`.

### D2. Keyboard uses physical keys, plus a few extra shortcuts
- **Decided:** pan with WASD / arrows by `KeyboardEvent.code`, so it works while the Thai layout is
  active. Extras the spec doesn't list: `Shift` = faster, `Q`/`E` or `-`/`=` = zoom out/in,
  `F` / `0` / `Home` = zoom-to-fit. Keys are ignored while typing in a text field.
- **Why:** `event.key` would be `ไ/ำ/ฟ/ก` on a Thai layout and WASD would silently stop working.

### D3. Letterboxed axis stays centered
- **Decided:** on an axis where the world is smaller than the screen (e.g. vertically at zoom-to-fit
  on a 16:9 window), the world is kept centered on that axis. "Zoom around the cursor" therefore
  only pins the cursor on that axis once the world is larger than the screen.
- **Why:** it is what "clamp to world bounds" + "letterboxed" (§4) imply together, and it avoids the
  map sliding around inside the letterbox bars.

### D4. Level 6 of the default world is a 1 × 1 grid, not 2 × 1 (SPEC §5 contradicts itself)
- **Spec says:** "For 32768 × 16384: levels 0..6; at level 6 the world is a 2 × 1 grid".
- **But its own formulas give:** a level-6 chunk covers `512 · 2⁶ = 32768` units, so the grid is
  `ceil(32768/32768) × ceil(16384/32768)` = **1 × 1**, with the chunk's lower half overhanging the
  world. The 2 × 1 grid is level **5** (16384-unit chunks, which fit exactly).
- **Decided:** follow the formulas (`maxLod = ceil(log2(max(w, h) / 512))` = 6, grid from `ceil`).
  Level 6 is one chunk; it is the pinned "root" that is always loaded as the fallback of last
  resort. On a normal screen zoom-to-fit uses level 4 or 5, so level 6 is rarely drawn on its own.
- **Proposed spec fix:** change the sentence to "at level 5 the world is a 2 × 1 grid; level 6 is a
  single chunk whose lower half overhangs and is clipped".

### D5. Chunk images are 514 × 514 (512 + a 1-texel gutter), clipped by cropping
- **Decided:** a worker returns the 512² chunk plus one ring of the neighbouring texels. Sprites
  show only the inner 512², but bilinear filtering at the edge then blends with the real neighbour
  texel. Chunks that overhang the world edge are clipped by cropping the sprite's texture frame
  (always whole texels, see `chunkTexelsInWorld`) instead of a stencil mask.
- **Why:** without the gutter a faint seam appears along chunk borders whenever a chunk is drawn
  magnified (zoom > 1.4× at LOD 0, or any coarser chunk used as a fallback). Cropping keeps all
  chunks in one sprite batch; a mask would not.
- **Cost:** +0.8 % texture memory. The spec's "512 × 512" still describes the visible chunk.

### D6. LOD selection: nearest level in device pixels
- **Decided:** `lod = round(-log2(viewportScale × devicePixelRatio))`, clamped to `0..maxLod`. A
  texel is therefore drawn between ~0.71 and ~1.41 device pixels.
- **Why:** "the level where one texture pixel ≈ one screen pixel" (§5). Using device pixels keeps
  the map sharp on high-DPI screens (at the cost of more chunks there). `floor` would always
  blur up to 2×; `ceil` would always quadruple the chunk count.

### D7. Loading behaviour beyond "show the parent"
The spec only requires a parent fallback. Also implemented, all in `ChunkManager`:
- **Root chunk is pinned** (never evicted), so some fallback always exists → no holes, ever.
- **Preview level:** the view is also requested 3 levels coarser, first (1–2 chunks). After a long
  jump the blurry root is replaced almost immediately while the sharp chunks generate.
- **Finer chunks as fallback too:** when zooming *out*, already-cached finer chunks stay on screen
  over the coarse fallback until the new level arrives (otherwise it would blur then sharpen).
- **140 ms fade-in** for arriving chunks instead of a pop.
- **Nearest-first:** jobs are prioritised by distance to the view centre; queued jobs for chunks
  that scrolled away are dropped. At most 4 textures are uploaded per frame.
- **Regenerating** (seed / sea level): what is on screen stays as a stale fallback and cross-fades.
  When the *seed* changes, off-screen cached chunks are dropped so the old world cannot flash up later.

### D8. Height formula: the spec's `mask · fbm`, with the fbm remapped
- **Decided:** `height = continentMask · (0.12 + 0.88 · clamp01(0.5 + relief))`, where `relief` is
  the simplex fbm in about −1…1 (base wavelength 4096 world units, gain 0.56). Heights are in 0…1.
  No `edits` term yet (Phase 2).
- **Octaves per LOD:** `octaves = clamp(11 − lod, 1, 11)`. The finest octave used at any level is
  always 4 texels long, so each level adds exactly the detail it can resolve and nothing aliases.
- **Continent mask:** 3 octaves of low-frequency simplex (wavelength 10000), domain-warped by 1300
  units so coasts are not blobby, pushed through a wide `smoothstep`, times the per-axis edge
  falloff from §5 (ocean within 96 units of the border, full land possible from 1600 units in;
  both capped at 20 % of the axis on small worlds).
- **Why the floor (0.12):** with a pure product, land near the coast would be dead flat. The floor
  plus a wide mask transition lets the relief octaves move the shoreline around — that is where the
  "more coastline detail as you zoom in" comes from.
- **Default sea level is 0.3** (was 0.5 in the scaffold): gives 29–32 % land across the seeds tried.
  The sea level never changes heights, only where water is drawn.

### D9. Chunks sample a pyramid on a world-wide lattice instead of evaluating every octave per texel
- **Problem:** 11 octaves × 518² texels of simplex noise is ~130 ms per chunk; the budget is 50 ms.
- **Decided:** each octave is evaluated on a grid just fine enough for its wavelength (16 samples
  per wave for the large octaves, per texel only for the finest one), and coarse grids are
  upsampled 2× at a time with Catmull-Rom weights. The grids of all chunks lie on one lattice
  anchored at the world origin (sample `g` of level `L` sits at texel `(g + 0.5) · 2^L`).
- **Why the shared lattice matters:** neighbouring chunks compute the texels they share from the
  same samples with the same arithmetic, so chunk borders are bit-identical (tested), and a parent
  chunk agrees with its children to within ~0.005 height (tested: < 0.01).
- **Cost in accuracy:** rendered heights differ from the exact function `sampleHeight()` by at most
  0.0007 at LOD 0, 0.005 at LOD 4, 0.014 at LOD 6 (tests bound these). Later phases that need a
  height at a point (city elevation, painting) should use `sampleHeight`, and may see a coastline
  that is up to a texel off from the rendered one at far zoom.
- **Measured:** 36–41 ms per chunk in Node (single thread), 45–49 ms average inside the browser
  workers with 4 running at once (includes `createImageBitmap`). The first chunk after a page load
  is ~80 ms while the JIT warms up. This is inside the 50 ms budget but without much margin; if
  Phase 2 edits add cost, the first thing to drop is the per-texel finest octave.

### D10. Climate: temperature by latitude, equator along the middle of the map
- **Spec says:** "Biome = f(height, moisture, temperature)" without defining the last two.
- **Decided:** moisture is low-frequency noise (plus a little relief so biome borders are not
  smooth); temperature is `1 − |latitude|^1.6` with the equator at `y = height / 2` and cold at the
  top *and* bottom edge, plus noise, minus a lapse rate with elevation. Biome colour is a bilinear
  blend over a 4 × 3 temperature × moisture palette — no hard biome borders in Phase 1.
- **Alternative not taken:** a "north is cold, south is hot" world (one hemisphere). Easy to switch
  in `temperatureAt` if the novel's world wants it — a one-line change, but it changes every map.
- **No sea ice:** an ice band along the top and bottom edges looked like a picture frame, removed.

### D11. Hillshade: slopes measured over ±2 texels, strength normalised per LOD
- **Decided:** light from the north-west at 45°. The gradient is taken across 4 texels rather than
  2, and the vertical exaggeration is scaled per level so the expected shading contrast is the same
  at every zoom (`hillshadeExaggeration`).
- **Why:** every finer level adds a steeper octave. With a fixed exaggeration the world view looked
  right but LOD 0 looked like crumpled foil. Water is not shaded.

### D12. Seeds
- The world seed is a non-negative integer (up to 15 digits). The seed box accepts any text: plain
  digits are used as the number itself, anything else (e.g. a name) is hashed with FNV-1a to a
  32-bit number, so "Eldoria" always gives the same world. Empty input is rejected.
- Each noise layer (continents, warp x/y, relief, moisture, temperature) gets its own stream
  derived from the seed, so layers are independent.
- **Pinned output:** `chunk.test.ts` stores hashes of two generated chunks for seed 1. Saved maps
  will store a seed, not pixels, so once real maps exist the generator must not change by accident;
  that test fails if it does. Changing the terrain on purpose means updating those hashes — and,
  from Phase 5 on, thinking about maps already saved.

### D13. Debug overlay is engine-owned DOM, toggled from the store
- **Decided:** the overlay is a `<pre>` the engine adds over its canvas and rewrites 4× per second
  (`engine/DebugOverlay`). React only holds the on/off flag (`showDebug` in the store); FPS and
  camera position never enter React state (CLAUDE.md: no per-frame data in React).
- **Toggle:** the "Debug" checkbox, or the `` ` `` key (left of 1) or `F3`. Physical keys, so they
  work on a Thai layout. While hidden the overlay does no work.
- **FPS** is frames ÷ real time over the last 250 ms, shown with the longest frame of that interval
  — the second number is what reveals a stutter that an average hides.

### D14. Seed and sea-level controls
- **Regenerate** applies the seed in the box (Enter does the same). If the seed is unchanged it
  regenerates anyway — every chunk on screen is generated again and comes back identical, which is
  the visible proof of determinism. **Random** picks a new 32-bit seed.
- **Sea level slider** (0–1, step 0.01): the store, and so the engine, is updated at most every
  150 ms while dragging, plus once on release. Each update regenerates the chunks on screen; the
  old picture stays up and cross-fades, so dragging never blanks the map.
- **Not persisted yet:** seed and sea level reset to 1 / 0.30 on reload. Saving belongs to the map
  document (Dexie later; `maps.seed` and, for the sea level, `maps.settings` in §7), not to ad-hoc
  localStorage.
- After Enter in the seed box or a mouse drag on the slider, focus returns to the page so WASD and
  the arrow keys pan the map again.

### D15. Tests are started through `scripts/vitest.mjs` (Vitest + Windows drive-letter bug)
- **Symptom:** now and then every test file failed before running a single test:
  `TypeError: Cannot read properties of undefined (reading 'config')` at the first `describe`,
  "13 failed, no tests". A second run sometimes passed, so it looked like a flake.
- **Cause (reproduced 100 %):** it depends only on how the shell spells the drive letter. Started
  from `d:\Github\GDC_Map` (lower case — what some editor/agent terminals pass on), Node loads
  Vitest as `file:///d:/…`, while Vite resolves the `vitest` import of the test files to
  `file:///D:/…`. Node treats those as two different modules, so the tests call a second copy of
  Vitest that was never initialised. From `D:\…` everything matches and it works. Vitest 5.1.2 is
  the latest release, so there is no fixed version to upgrade to.
- **Decided:** `npm run test` / `npm run test:watch` run `node scripts/vitest.mjs`, which starts
  Vitest through an upper-case drive letter. Verified from `d:/…`, `D:/…` and `d:/github/gdc_map`:
  all pass. Calling `npx vitest` directly from a lower-case shell still fails — use the scripts.
- **Remove when:** a Vitest release fixes it (check by running `npx vitest run` from a `d:\` shell).
- **History note:** commit `f83b0b6` (chunk manager) was made while this was happening and was
  mistaken for a passing run; the tests of that commit were re-run afterwards and pass.
