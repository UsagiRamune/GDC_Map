import type { Rect, Size } from '../types/geometry.ts'
import type { ChunkCoord } from '../types/terrain.ts'
import { CHUNK_SIZE } from '../types/world.ts'
import { clamp } from './math.ts'

/** World units covered by one side of a chunk at `lod` (`512 · 2^lod`). */
export function chunkWorldSize(lod: number): number {
  return CHUNK_SIZE * 2 ** lod
}

/**
 * Coarsest level: the smallest `lod` whose single chunk is at least as big as the larger world
 * dimension, i.e. `ceil(log2(max(width, height) / 512))` computed without floating-point logs.
 */
export function maxLod(world: Size): number {
  const longest = Math.max(world.width, world.height)
  let lod = 0
  while (chunkWorldSize(lod) < longest) lod++
  return lod
}

/** Number of chunk columns/rows that exist at `lod`. Chunks on the last column/row may overhang. */
export function gridSize(world: Size, lod: number): { cols: number; rows: number } {
  const size = chunkWorldSize(lod)
  return { cols: Math.ceil(world.width / size), rows: Math.ceil(world.height / size) }
}

export function isInGrid(world: Size, coord: ChunkCoord): boolean {
  if (!Number.isInteger(coord.lod) || coord.lod < 0 || coord.lod > maxLod(world)) return false
  const { cols, rows } = gridSize(world, coord.lod)
  return coord.cx >= 0 && coord.cy >= 0 && coord.cx < cols && coord.cy < rows
}

/** World rectangle a chunk covers (not clipped to the world, so edge chunks may overhang). */
export function chunkBounds(coord: ChunkCoord): Rect {
  const size = chunkWorldSize(coord.lod)
  return { x: coord.cx * size, y: coord.cy * size, width: size, height: size }
}

/**
 * How many of a chunk's 512 texel columns/rows lie inside the world. Less than 512 only for chunks
 * that overhang the right/bottom edge. Always whole texels: world sizes are multiples of 512 and a
 * texel is at most `2^maxLod` units, which divides 512 whenever the level exists.
 */
export function chunkTexelsInWorld(world: Size, coord: ChunkCoord): { cols: number; rows: number } {
  const texel = 2 ** coord.lod
  const size = chunkWorldSize(coord.lod)
  return {
    cols: clamp((world.width - coord.cx * size) / texel, 0, CHUNK_SIZE),
    rows: clamp((world.height - coord.cy * size) / texel, 0, CHUNK_SIZE),
  }
}

export function chunkKey(coord: ChunkCoord): string {
  return `${coord.lod}/${coord.cx}/${coord.cy}`
}

/** The chunk one level coarser that contains `coord`. The caller checks it against `maxLod`. */
export function parentChunk(coord: ChunkCoord): ChunkCoord {
  return { lod: coord.lod + 1, cx: coord.cx >> 1, cy: coord.cy >> 1 }
}

/** The (up to four) chunks one level finer that tile `coord`, excluding any outside the grid. */
export function childChunks(world: Size, coord: ChunkCoord): ChunkCoord[] {
  if (coord.lod <= 0) return []
  const lod = coord.lod - 1
  const { cols, rows } = gridSize(world, lod)
  const children: ChunkCoord[] = []
  for (let dy = 0; dy < 2; dy++) {
    for (let dx = 0; dx < 2; dx++) {
      const cx = coord.cx * 2 + dx
      const cy = coord.cy * 2 + dy
      if (cx < cols && cy < rows) children.push({ lod, cx, cy })
    }
  }
  return children
}

/**
 * The level whose texels are closest to one screen pixel. `pixelsPerUnit` is device pixels per
 * world unit (viewport scale × devicePixelRatio). A texel at `lod` is `2^lod` world units, so the
 * ideal level is `-log2(pixelsPerUnit)`; rounding keeps a texel between ~0.71 and ~1.41 pixels.
 */
export function lodForScale(pixelsPerUnit: number, maxLevel: number): number {
  if (!(pixelsPerUnit > 0)) return maxLevel
  return clamp(Math.round(-Math.log2(pixelsPerUnit)), 0, maxLevel)
}

export interface ChunkRange {
  lod: number
  /** Inclusive chunk index range. */
  x0: number
  y0: number
  x1: number
  y1: number
}

/**
 * Chunks at `lod` that intersect `rect`, grown by `margin` chunks on every side and clipped to the
 * grid that exists at that level. Returns null when nothing is in range.
 */
export function chunkRangeInRect(world: Size, rect: Rect, lod: number, margin = 0): ChunkRange | null {
  const size = chunkWorldSize(lod)
  const { cols, rows } = gridSize(world, lod)
  // A rect edge lying exactly on a chunk boundary does not pull in the chunk beyond it.
  const x0 = Math.max(0, Math.floor(rect.x / size) - margin)
  const y0 = Math.max(0, Math.floor(rect.y / size) - margin)
  const x1 = Math.min(cols - 1, Math.ceil((rect.x + rect.width) / size) - 1 + margin)
  const y1 = Math.min(rows - 1, Math.ceil((rect.y + rect.height) / size) - 1 + margin)
  if (x0 > x1 || y0 > y1) return null
  return { lod, x0, y0, x1, y1 }
}

export function chunksInRange(range: ChunkRange | null): ChunkCoord[] {
  if (!range) return []
  const chunks: ChunkCoord[] = []
  for (let cy = range.y0; cy <= range.y1; cy++) {
    for (let cx = range.x0; cx <= range.x1; cx++) chunks.push({ lod: range.lod, cx, cy })
  }
  return chunks
}

export function rangeContains(range: ChunkRange | null, coord: ChunkCoord): boolean {
  return (
    range !== null &&
    coord.lod === range.lod &&
    coord.cx >= range.x0 &&
    coord.cx <= range.x1 &&
    coord.cy >= range.y0 &&
    coord.cy <= range.y1
  )
}
