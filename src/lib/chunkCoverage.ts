import type { Size } from '../types/geometry.ts'
import type { ChunkCoord } from '../types/terrain.ts'
import { childChunks, chunkKey, maxLod, parentChunk } from './chunks.ts'

/**
 * What the cache holds for a chunk:
 * - `none`: nothing to draw.
 * - `translucent`: drawable but still fading in, so whatever is underneath shows through.
 * - `opaque`: fully covers its area.
 */
export type ChunkCover = 'none' | 'translucent' | 'opaque'

/** How many levels of finer chunks to look through when the wanted chunk is not ready. */
const DESCENDANT_DEPTH = 2

/**
 * Decide which cached chunks to draw so that the `wanted` chunks' area is covered as well as the
 * cache allows (SPEC §5: "while a fine chunk loads, keep showing the coarser parent chunk").
 *
 * For each wanted chunk:
 * - draw it if the cache has it;
 * - unless it is opaque, also draw its nearest cached ancestors, walking up until an opaque one is
 *   found (this is the fallback that prevents holes when zooming in or panning), and any cached
 *   finer chunks inside it (sharper than the ancestor; this is what stays on screen when zooming out).
 *
 * The caller draws coarser levels underneath finer ones, so everything returned can simply be
 * made visible. Chunks are returned once each, in no particular order.
 */
export function selectChunksToDraw(
  world: Size,
  wanted: readonly ChunkCoord[],
  coverOf: (coord: ChunkCoord) => ChunkCover,
): ChunkCoord[] {
  const top = maxLod(world)
  const picked = new Map<string, ChunkCoord>()
  const pick = (coord: ChunkCoord) => picked.set(chunkKey(coord), coord)

  const addDescendants = (coord: ChunkCoord, depth: number): void => {
    for (const child of childChunks(world, coord)) {
      const cover = coverOf(child)
      if (cover !== 'none') pick(child)
      if (cover !== 'opaque' && depth > 1) addDescendants(child, depth - 1)
    }
  }

  for (const coord of wanted) {
    const cover = coverOf(coord)
    if (cover !== 'none') pick(coord)
    if (cover === 'opaque') continue

    for (let ancestor = parentChunk(coord); ancestor.lod <= top; ancestor = parentChunk(ancestor)) {
      const ancestorCover = coverOf(ancestor)
      if (ancestorCover !== 'none') pick(ancestor)
      if (ancestorCover === 'opaque') break
    }
    addDescendants(coord, DESCENDANT_DEPTH)
  }
  return [...picked.values()]
}
