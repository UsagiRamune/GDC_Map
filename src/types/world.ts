import type { Size } from './geometry.ts'

/** Chunk texture size in pixels, and the world-unit size of a LOD 0 chunk (SPEC §5). */
export const CHUNK_SIZE = 512

/**
 * Chunk images carry this many extra texels on every side, copied from where the neighbouring
 * chunks would be. Sprites only show the inner 512², but bilinear filtering at the chunk edge then
 * blends with the true neighbour texel, so no seam shows when a chunk is drawn magnified.
 */
export const CHUNK_GUTTER = 1

/** Side length in pixels of the image a worker returns for one chunk. */
export const CHUNK_TEXTURE_SIZE = CHUNK_SIZE + 2 * CHUNK_GUTTER

/**
 * World size in world units (1 unit = 1 px at LOD 0). Width and height must each be a positive
 * multiple of `CHUNK_SIZE`; they do not need to be equal or powers of two (SPEC §4).
 */
export type WorldSize = Size

export const DEFAULT_WORLD_SIZE: WorldSize = { width: 32768, height: 16384 }

export function isValidWorldSize(size: WorldSize): boolean {
  const ok = (n: number) => Number.isInteger(n) && n > 0 && n % CHUNK_SIZE === 0
  return ok(size.width) && ok(size.height)
}
