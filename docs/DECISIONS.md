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
