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
