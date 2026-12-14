import { describe, expect, it } from 'vitest'
import {
  childChunks,
  chunkBounds,
  chunkKey,
  chunkRangeInRect,
  chunkTexelsInWorld,
  chunksInRange,
  chunkWorldSize,
  gridSize,
  isInGrid,
  lodForScale,
  maxLod,
  parentChunk,
  rangeContains,
} from './chunks.ts'

const world = { width: 32768, height: 16384 } // default 2:1 world
const oddWorld = { width: 20480, height: 10240 } // 40 × 20 chunks: multiples of 512, not powers of two

describe('chunkWorldSize', () => {
  it('doubles per level starting at 512', () => {
    expect([0, 1, 2, 6].map(chunkWorldSize)).toEqual([512, 1024, 2048, 32768])
  })
})

describe('maxLod', () => {
  it('is ceil(log2(longest side / 512))', () => {
    expect(maxLod(world)).toBe(6)
    expect(maxLod({ width: 16384, height: 16384 })).toBe(5)
    expect(maxLod({ width: 512, height: 512 })).toBe(0)
    expect(maxLod({ width: 1024, height: 512 })).toBe(1)
  })

  it('rounds up for sizes that are not powers of two', () => {
    expect(maxLod(oddWorld)).toBe(6) // 20480 / 512 = 40 → needs 64 = 2^6
    expect(maxLod({ width: 1536, height: 512 })).toBe(2)
  })

  it('uses the longer side whichever axis it is on', () => {
    expect(maxLod({ width: 4096, height: 32768 })).toBe(6)
  })
})

describe('gridSize', () => {
  it('matches the 2:1 world at every level', () => {
    expect(gridSize(world, 0)).toEqual({ cols: 64, rows: 32 })
    expect(gridSize(world, 4)).toEqual({ cols: 4, rows: 2 })
    expect(gridSize(world, 5)).toEqual({ cols: 2, rows: 1 })
    // One 32768-unit chunk covers the full width; its lower half overhangs the world.
    expect(gridSize(world, 6)).toEqual({ cols: 1, rows: 1 })
  })

  it('rounds partial chunks up for non-power-of-two worlds', () => {
    expect(gridSize(oddWorld, 0)).toEqual({ cols: 40, rows: 20 })
    expect(gridSize(oddWorld, 3)).toEqual({ cols: 5, rows: 3 }) // 20480/4096 = 5, 10240/4096 = 2.5
    expect(gridSize(oddWorld, 6)).toEqual({ cols: 1, rows: 1 })
  })
})

describe('isInGrid', () => {
  it('accepts chunks inside the grid and rejects everything else', () => {
    expect(isInGrid(world, { lod: 5, cx: 1, cy: 0 })).toBe(true)
    expect(isInGrid(world, { lod: 5, cx: 1, cy: 1 })).toBe(false) // the 2:1 world has no second row
    expect(isInGrid(world, { lod: 5, cx: 2, cy: 0 })).toBe(false)
    expect(isInGrid(world, { lod: 0, cx: 63, cy: 31 })).toBe(true)
    expect(isInGrid(world, { lod: 0, cx: -1, cy: 0 })).toBe(false)
    expect(isInGrid(world, { lod: 7, cx: 0, cy: 0 })).toBe(false)
    expect(isInGrid(world, { lod: -1, cx: 0, cy: 0 })).toBe(false)
  })
})

describe('chunkBounds / chunkKey', () => {
  it('places chunks on the level grid', () => {
    expect(chunkBounds({ lod: 0, cx: 3, cy: 2 })).toEqual({ x: 1536, y: 1024, width: 512, height: 512 })
    expect(chunkBounds({ lod: 4, cx: 1, cy: 1 })).toEqual({ x: 8192, y: 8192, width: 8192, height: 8192 })
  })

  it('gives every chunk a distinct key', () => {
    expect(chunkKey({ lod: 1, cx: 12, cy: 3 })).toBe('1/12/3')
    expect(chunkKey({ lod: 11, cx: 2, cy: 3 })).not.toBe(chunkKey({ lod: 1, cx: 12, cy: 3 }))
  })
})

describe('chunkTexelsInWorld', () => {
  it('is the full 512 for chunks entirely inside the world', () => {
    expect(chunkTexelsInWorld(world, { lod: 0, cx: 63, cy: 31 })).toEqual({ cols: 512, rows: 512 })
    expect(chunkTexelsInWorld(world, { lod: 5, cx: 1, cy: 0 })).toEqual({ cols: 512, rows: 512 })
  })

  it('crops chunks that overhang the world edge to whole texels', () => {
    // Level-6 root of the 2:1 world: full width, only the top half is world.
    expect(chunkTexelsInWorld(world, { lod: 6, cx: 0, cy: 0 })).toEqual({ cols: 512, rows: 256 })
    // 20480 × 10240 at level 3 (4096-unit chunks, 8-unit texels): last row is half a chunk.
    expect(chunkTexelsInWorld(oddWorld, { lod: 3, cx: 4, cy: 2 })).toEqual({ cols: 512, rows: 256 })
    // …and at level 6 (64-unit texels): 20480/64 = 320 by 10240/64 = 160 texels.
    expect(chunkTexelsInWorld(oddWorld, { lod: 6, cx: 0, cy: 0 })).toEqual({ cols: 320, rows: 160 })
  })

  it('always yields whole texels for every chunk on the right/bottom edge', () => {
    for (const size of [world, oddWorld, { width: 1536, height: 2560 }]) {
      for (let lod = 0; lod <= maxLod(size); lod++) {
        const { cols, rows } = gridSize(size, lod)
        const edge = chunkTexelsInWorld(size, { lod, cx: cols - 1, cy: rows - 1 })
        expect(Number.isInteger(edge.cols) && edge.cols > 0).toBe(true)
        expect(Number.isInteger(edge.rows) && edge.rows > 0).toBe(true)
      }
    }
  })
})

describe('parentChunk / childChunks', () => {
  it('parent covers the child', () => {
    const child = { lod: 2, cx: 5, cy: 3 }
    const parent = parentChunk(child)
    expect(parent).toEqual({ lod: 3, cx: 2, cy: 1 })
    const c = chunkBounds(child)
    const p = chunkBounds(parent)
    expect(c.x).toBeGreaterThanOrEqual(p.x)
    expect(c.y).toBeGreaterThanOrEqual(p.y)
    expect(c.x + c.width).toBeLessThanOrEqual(p.x + p.width)
    expect(c.y + c.height).toBeLessThanOrEqual(p.y + p.height)
  })

  it('children are the four quadrants and each maps back to the parent', () => {
    const parent = { lod: 3, cx: 2, cy: 1 }
    const children = childChunks(world, parent)
    expect(children).toEqual([
      { lod: 2, cx: 4, cy: 2 },
      { lod: 2, cx: 5, cy: 2 },
      { lod: 2, cx: 4, cy: 3 },
      { lod: 2, cx: 5, cy: 3 },
    ])
    for (const child of children) expect(parentChunk(child)).toEqual(parent)
  })

  it('drops children outside the grid', () => {
    // The level-6 root of the 2:1 world only has its two top children.
    expect(childChunks(world, { lod: 6, cx: 0, cy: 0 })).toEqual([
      { lod: 5, cx: 0, cy: 0 },
      { lod: 5, cx: 1, cy: 0 },
    ])
    expect(childChunks(world, { lod: 0, cx: 0, cy: 0 })).toEqual([])
  })
})

describe('lodForScale', () => {
  it('picks the level whose texel is about one screen pixel', () => {
    expect(lodForScale(1, 6)).toBe(0)
    expect(lodForScale(0.5, 6)).toBe(1)
    expect(lodForScale(0.25, 6)).toBe(2)
    expect(lodForScale(1 / 64, 6)).toBe(6)
  })

  it('switches level at the geometric midpoint between two levels', () => {
    expect(lodForScale(0.72, 6)).toBe(0) // texel = 0.72 px, still closer to level 0
    expect(lodForScale(0.7, 6)).toBe(1) // below 1/√2 ≈ 0.707 → level 1 (texel = 1.4 px)
  })

  it('clamps to the available levels', () => {
    expect(lodForScale(4, 6)).toBe(0)
    expect(lodForScale(0.001, 6)).toBe(6)
    expect(lodForScale(0, 6)).toBe(6)
    expect(lodForScale(Number.NaN, 6)).toBe(6)
  })
})

describe('chunkRangeInRect', () => {
  it('covers exactly the chunks a view touches', () => {
    const range = chunkRangeInRect(world, { x: 600, y: 100, width: 1000, height: 500 }, 0)
    expect(range).toEqual({ lod: 0, x0: 1, y0: 0, x1: 3, y1: 1 })
    expect(chunksInRange(range)).toHaveLength(6)
  })

  it('does not include the next chunk when the view ends exactly on a boundary', () => {
    expect(chunkRangeInRect(world, { x: 0, y: 0, width: 1024, height: 512 }, 0)).toEqual({
      lod: 0,
      x0: 0,
      y0: 0,
      x1: 1,
      y1: 0,
    })
  })

  it('adds a margin of chunks around the view', () => {
    expect(chunkRangeInRect(world, { x: 5120, y: 5120, width: 512, height: 512 }, 0, 1)).toEqual({
      lod: 0,
      x0: 9,
      y0: 9,
      x1: 11,
      y1: 11,
    })
  })

  it('never returns chunks outside the grid, even with a margin or an oversized view', () => {
    // Letterboxed zoom-to-fit view: taller than the world.
    const view = { x: -100, y: -5000, width: 33000, height: 26384 }
    expect(chunkRangeInRect(world, view, 5, 1)).toEqual({ lod: 5, x0: 0, y0: 0, x1: 1, y1: 0 })
    expect(chunkRangeInRect(world, view, 6, 1)).toEqual({ lod: 6, x0: 0, y0: 0, x1: 0, y1: 0 })
    for (const chunk of chunksInRange(chunkRangeInRect(oddWorld, view, 3, 1))) {
      expect(isInGrid(oddWorld, chunk)).toBe(true)
    }
  })

  it('returns null when the view is entirely off the world', () => {
    expect(chunkRangeInRect(world, { x: 40000, y: 0, width: 100, height: 100 }, 0)).toBeNull()
    expect(chunkRangeInRect(world, { x: 0, y: -900, width: 100, height: 100 }, 0)).toBeNull()
    expect(chunksInRange(null)).toEqual([])
  })
})

describe('rangeContains', () => {
  it('checks level and index range', () => {
    const range = { lod: 2, x0: 1, y0: 1, x1: 3, y1: 2 }
    expect(rangeContains(range, { lod: 2, cx: 3, cy: 2 })).toBe(true)
    expect(rangeContains(range, { lod: 2, cx: 4, cy: 2 })).toBe(false)
    expect(rangeContains(range, { lod: 1, cx: 2, cy: 2 })).toBe(false)
    expect(rangeContains(null, { lod: 2, cx: 2, cy: 2 })).toBe(false)
  })
})
