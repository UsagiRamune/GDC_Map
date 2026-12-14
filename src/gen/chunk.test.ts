import { describe, expect, it } from 'vitest'
import type { ChunkCoord, TerrainParams } from '../types/terrain.ts'
import { CHUNK_SIZE, CHUNK_TEXTURE_SIZE } from '../types/world.ts'
import { generateChunkHeights, generateChunkPixels, HEIGHT_GRID_SIZE, hillshadeExaggeration } from './chunk.ts'
import { sampleHeight } from './terrainShape.ts'

const params: TerrainParams = { seed: 1, seaLevel: 0.3, worldWidth: 32768, worldHeight: 16384 }

const GRID = HEIGHT_GRID_SIZE
/** Height-grid index 0 is this many texels before the chunk's first texel. */
const PAD = (HEIGHT_GRID_SIZE - CHUNK_SIZE) / 2
const IMAGE = CHUNK_TEXTURE_SIZE

/** Height of chunk texel (tx, ty); texels just outside the chunk (down to -PAD) are available too. */
const heightAt = (heights: Float32Array, tx: number, ty: number) => heights[(ty + PAD) * GRID + tx + PAD]

/** Packed pixel at image position (col, row); image column 0 is chunk texel -1 (the gutter). */
function pixelsAsWords(pixels: Uint8ClampedArray<ArrayBuffer>): Uint32Array {
  return new Uint32Array(pixels.buffer)
}

function sameBytes(a: ArrayBufferView, b: ArrayBufferView): boolean {
  const left = new Uint8Array(a.buffer, a.byteOffset, a.byteLength)
  const right = new Uint8Array(b.buffer, b.byteOffset, b.byteLength)
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false
  return true
}

function fnv1a(bytes: Uint8ClampedArray): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i]
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** Land/water transitions between neighbouring texels of the chunk, in world units of coastline. */
function coastLength(coord: ChunkCoord, seaLevel = params.seaLevel): number {
  const { heights } = generateChunkHeights(params, coord)
  let crossings = 0
  for (let ty = 0; ty < CHUNK_SIZE; ty++) {
    for (let tx = 0; tx < CHUNK_SIZE; tx++) {
      const land = heightAt(heights, tx, ty) >= seaLevel
      if (land !== heightAt(heights, tx + 1, ty) >= seaLevel) crossings++
      if (land !== heightAt(heights, tx, ty + 1) >= seaLevel) crossings++
    }
  }
  return crossings * 2 ** coord.lod
}

// A chunk that straddles a coast with mountains inland (seed 1), and its right/lower neighbours.
const COAST: ChunkCoord = { lod: 2, cx: 6, cy: 2 }

describe('generateChunkPixels', () => {
  it('returns an opaque 514² RGBA image', () => {
    const pixels = generateChunkPixels(params, COAST)
    expect(pixels.length).toBe(IMAGE * IMAGE * 4)
    for (let i = 3; i < pixels.length; i += 4) {
      if (pixels[i] !== 255) throw new Error(`pixel ${(i - 3) / 4} is not opaque`)
    }
  })

  it('is deterministic: same seed and chunk give identical bytes, whatever was generated in between', () => {
    const first = generateChunkPixels(params, COAST)
    generateChunkPixels({ ...params, seed: 77 }, COAST) // disturbs the per-seed noise cache
    generateChunkPixels(params, { lod: 0, cx: 9, cy: 4 })
    const second = generateChunkPixels(params, COAST)
    expect(sameBytes(first, second)).toBe(true)
  })

  it('gives a different world for a different seed', () => {
    const one = generateChunkPixels(params, COAST)
    const two = generateChunkPixels({ ...params, seed: 2 }, COAST)
    let differing = 0
    for (let i = 0; i < one.length; i += 4) {
      if (one[i] !== two[i] || one[i + 1] !== two[i + 1] || one[i + 2] !== two[i + 2]) differing++
    }
    expect(differing / (IMAGE * IMAGE)).toBeGreaterThan(0.5)
  })

  it('matches the pinned output for seed 1 (update only when the terrain is changed on purpose)', () => {
    // Saved maps store a seed, not pixels: if these hashes change, every existing map changes.
    expect(fnv1a(generateChunkPixels(params, { lod: 3, cx: 3, cy: 1 }))).toBe('c460f1f1')
    expect(fnv1a(generateChunkPixels(params, { lod: 0, cx: 20, cy: 12 }))).toBe('e79810a8')
  })

  it('has seamless edges: the gutter of one chunk repeats the edge texels of its neighbour', () => {
    for (const lod of [0, 2, 5]) {
      const cx = lod === 5 ? 0 : COAST.cx * 2 ** (COAST.lod - lod)
      const cy = lod === 5 ? 0 : COAST.cy * 2 ** (COAST.lod - lod)
      const here = pixelsAsWords(generateChunkPixels(params, { lod, cx, cy }))
      const right = pixelsAsWords(generateChunkPixels(params, { lod, cx: cx + 1, cy }))
      for (let row = 0; row < IMAGE; row++) {
        // Image column c holds texel c - 1, so texel 512 of `here` is texel 0 of `right`.
        expect(here[row * IMAGE + 513]).toBe(right[row * IMAGE + 1])
        expect(here[row * IMAGE + 512]).toBe(right[row * IMAGE + 0])
      }
      if (lod === 5) continue // level 5 of the default world is a single row of chunks
      const below = pixelsAsWords(generateChunkPixels(params, { lod, cx, cy: cy + 1 }))
      for (let col = 0; col < IMAGE; col++) {
        expect(here[513 * IMAGE + col]).toBe(below[1 * IMAGE + col])
        expect(here[512 * IMAGE + col]).toBe(below[0 * IMAGE + col])
      }
    }
  })

  it('redraws the same heights when only the sea level changes', () => {
    const low = generateChunkPixels(params, COAST)
    const high = generateChunkPixels({ ...params, seaLevel: 0.5 }, COAST)
    expect(sameBytes(low, high)).toBe(false)

    const isWater = (pixels: Uint8ClampedArray, i: number) => pixels[i + 2] > pixels[i] && pixels[i + 2] > pixels[i + 1]
    let waterLow = 0
    let waterHigh = 0
    for (let i = 0; i < low.length; i += 4) {
      if (isWater(low, i)) waterLow++
      if (isWater(high, i)) waterHigh++
    }
    expect(waterHigh).toBeGreaterThan(waterLow * 1.2)
  })
})

describe('generateChunkHeights', () => {
  it('ignores the sea level', () => {
    const a = generateChunkHeights(params, COAST).heights
    const b = generateChunkHeights({ ...params, seaLevel: 0.9 }, COAST).heights
    expect(sameBytes(a, b)).toBe(true)
  })

  it('stays within [0, 1] and is finite everywhere, including the padding outside the world', () => {
    for (const coord of [COAST, { lod: 0, cx: 0, cy: 0 }, { lod: 0, cx: 63, cy: 31 }, { lod: 6, cx: 0, cy: 0 }]) {
      const { heights } = generateChunkHeights(params, coord)
      expect(heights.length).toBe(GRID * GRID)
      for (let i = 0; i < heights.length; i++) {
        const height = heights[i]
        if (!(height >= 0 && height <= 1)) throw new Error(`height ${height} at ${i} of ${JSON.stringify(coord)}`)
      }
    }
  })

  it('is bit-identical where neighbouring chunks overlap', () => {
    for (const lod of [0, 3]) {
      const cx = lod === 0 ? 24 : 3
      const cy = lod === 0 ? 8 : 1
      const here = generateChunkHeights(params, { lod, cx, cy }).heights
      const right = generateChunkHeights(params, { lod, cx: cx + 1, cy }).heights
      const below = generateChunkHeights(params, { lod, cx, cy: cy + 1 }).heights
      for (let t = -PAD; t < CHUNK_SIZE + PAD; t++) {
        // Texels 512 - PAD … 512 + PAD - 1 of `here` are texels -PAD … PAD - 1 of the neighbour.
        for (let k = -PAD; k < PAD; k++) {
          expect(heightAt(here, CHUNK_SIZE + k, t)).toBe(heightAt(right, k, t))
          expect(heightAt(here, t, CHUNK_SIZE + k)).toBe(heightAt(below, t, k))
        }
      }
    }
  })

  it('follows the exact height function closely at every LOD', () => {
    // Chunks interpolate the large octaves from coarse grids; this bounds what that costs.
    const cases: [ChunkCoord, number][] = [
      [{ lod: 0, cx: 24, cy: 8 }, 0.004],
      [{ lod: 2, cx: 6, cy: 2 }, 0.008],
      [{ lod: 4, cx: 1, cy: 0 }, 0.015],
      [{ lod: 6, cx: 0, cy: 0 }, 0.035],
    ]
    for (const [coord, tolerance] of cases) {
      const texel = 2 ** coord.lod
      const { heights } = generateChunkHeights(params, coord)
      let worst = 0
      for (let ty = 0; ty < CHUNK_SIZE; ty += 5) {
        for (let tx = 0; tx < CHUNK_SIZE; tx += 5) {
          const x = (coord.cx * CHUNK_SIZE + tx + 0.5) * texel
          const y = (coord.cy * CHUNK_SIZE + ty + 0.5) * texel
          if (x > params.worldWidth || y > params.worldHeight) continue
          worst = Math.max(worst, Math.abs(heightAt(heights, tx, ty) - sampleHeight(params, x, y, coord.lod)))
        }
      }
      expect(worst, `LOD ${coord.lod}`).toBeLessThan(tolerance)
    }
  })

  it('agrees across LODs: a coarse texel is the average of the finer texels it covers', () => {
    // This is what makes swapping a parent chunk for its children invisible apart from new detail.
    const coarse = generateChunkHeights(params, { lod: 3, cx: 3, cy: 1 }).heights
    const fine = generateChunkHeights(params, { lod: 2, cx: 6, cy: 2 }).heights
    let worst = 0
    for (let ty = 0; ty < CHUNK_SIZE / 2; ty++) {
      for (let tx = 0; tx < CHUNK_SIZE / 2; tx++) {
        const average =
          (heightAt(fine, 2 * tx, 2 * ty) +
            heightAt(fine, 2 * tx + 1, 2 * ty) +
            heightAt(fine, 2 * tx, 2 * ty + 1) +
            heightAt(fine, 2 * tx + 1, 2 * ty + 1)) /
          4
        worst = Math.max(worst, Math.abs(average - heightAt(coarse, tx, ty)))
      }
    }
    expect(worst).toBeLessThan(0.01)
  })

  it('adds coastline detail at finer LODs: the same shore gets longer', () => {
    const parent: ChunkCoord = { lod: 3, cx: 3, cy: 1 }
    const atLod3 = coastLength(parent)
    let atLod2 = 0
    for (let j = 0; j < 2; j++) {
      for (let i = 0; i < 2; i++) atLod2 += coastLength({ lod: 2, cx: parent.cx * 2 + i, cy: parent.cy * 2 + j })
    }
    // One quarter of the area two levels down, against the matching quarter one level down.
    const quarterAtLod2 = coastLength({ lod: 2, cx: 6, cy: 2 })
    let quarterAtLod1 = 0
    for (let j = 0; j < 2; j++) {
      for (let i = 0; i < 2; i++) quarterAtLod1 += coastLength({ lod: 1, cx: 12 + i, cy: 4 + j })
    }
    expect(atLod3).toBeGreaterThan(5000)
    expect(atLod2).toBeGreaterThan(atLod3 * 1.05)
    expect(quarterAtLod1).toBeGreaterThan(quarterAtLod2 * 1.05)
  })

  it('keeps the world border under water', () => {
    const root = generateChunkHeights(params, { lod: 6, cx: 0, cy: 0 }).heights
    const columns = params.worldWidth / 64
    const rows = params.worldHeight / 64
    for (let tx = 0; tx < columns; tx++) {
      expect(heightAt(root, tx, 0)).toBeLessThan(params.seaLevel)
      expect(heightAt(root, tx, rows - 1)).toBeLessThan(params.seaLevel)
    }
    for (let ty = 0; ty < rows; ty++) {
      expect(heightAt(root, 0, ty)).toBeLessThan(params.seaLevel)
      expect(heightAt(root, columns - 1, ty)).toBeLessThan(params.seaLevel)
    }
    // Close up, the outermost strip is sea floor (interpolation leaves it within a hair of 0).
    const corner = generateChunkHeights(params, { lod: 0, cx: 0, cy: 0 }).heights
    for (let t = 0; t < CHUNK_SIZE; t += 7) {
      for (let k = 0; k < 64; k++) {
        expect(heightAt(corner, k, t)).toBeLessThan(1e-4)
        expect(heightAt(corner, t, k)).toBeLessThan(1e-4)
      }
    }
  })

  it('makes roughly a third of the world land at the default sea level', () => {
    for (const seed of [1, 2, 3, 42]) {
      const { heights } = generateChunkHeights({ ...params, seed }, { lod: 6, cx: 0, cy: 0 })
      let land = 0
      for (let ty = 0; ty < 256; ty++) {
        for (let tx = 0; tx < 512; tx++) if (heightAt(heights, tx, ty) >= params.seaLevel) land++
      }
      const fraction = land / (512 * 256)
      expect(fraction, `seed ${seed}`).toBeGreaterThan(0.2)
      expect(fraction, `seed ${seed}`).toBeLessThan(0.42)
    }
  })

  it('short-circuits chunks of open ocean', () => {
    const { heights, relief } = generateChunkHeights(params, { lod: 1, cx: 4, cy: 10 })
    expect(relief).toBeNull()
    expect(heights.every((height) => height === 0)).toBe(true)
    // …and the image is still a full, uniform sheet of deep water.
    const words = pixelsAsWords(generateChunkPixels(params, { lod: 1, cx: 4, cy: 10 }))
    expect(words.every((word) => word === words[0])).toBe(true)
  })
})

describe('hillshadeExaggeration', () => {
  it('is the reference value at LOD 5 and gentler at finer levels, which have steeper detail', () => {
    expect(hillshadeExaggeration(5)).toBeCloseTo(330, 6)
    for (let lod = 0; lod < 8; lod++) {
      expect(hillshadeExaggeration(lod)).toBeLessThan(hillshadeExaggeration(lod + 1))
    }
    expect(hillshadeExaggeration(0)).toBeGreaterThan(100)
  })
})
