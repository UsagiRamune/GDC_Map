import { describe, expect, it } from 'vitest'
import type { TerrainParams } from '../types/terrain.ts'
import {
  continentMask,
  edgeFalloff,
  moistureAt,
  RELIEF_MAX_OCTAVES,
  reliefOctaveCount,
  reliefOctaveSpec,
  reliefOctaveWavelength,
  sampleHeight,
  smoothstep,
  temperatureAt,
  terrainNoise,
} from './terrainShape.ts'

const params: TerrainParams = { seed: 1, seaLevel: 0.3, worldWidth: 32768, worldHeight: 16384 }

/** Deterministic pseudo-random points well inside the world. */
function interiorPoints(count: number, width = 32768, height = 16384): [number, number][] {
  let state = 987654321
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
  return Array.from({ length: count }, () => [2000 + next() * (width - 4000), 2000 + next() * (height - 4000)])
}

describe('reliefOctaveCount', () => {
  it('adds one octave per finer level, down to 4-texel wavelengths', () => {
    expect(reliefOctaveCount(0)).toBe(RELIEF_MAX_OCTAVES)
    expect(reliefOctaveCount(6)).toBe(RELIEF_MAX_OCTAVES - 6)
    for (let lod = 0; lod <= 6; lod++) {
      const finest = reliefOctaveWavelength(reliefOctaveCount(lod) - 1)
      expect(finest / 2 ** lod).toBe(4) // finest octave used is exactly 4 texels long
    }
  })

  it('never drops below one octave on huge worlds', () => {
    expect(reliefOctaveCount(11)).toBe(1)
    expect(reliefOctaveCount(20)).toBe(1)
  })

  it('amplitudes of all octaves sum to 1', () => {
    let sum = 0
    for (let octave = 0; octave < RELIEF_MAX_OCTAVES; octave++) sum += reliefOctaveSpec(octave).amplitude
    expect(sum).toBeCloseTo(1, 12)
  })
})

describe('smoothstep', () => {
  it('clamps outside the edges and eases between them', () => {
    expect(smoothstep(2, 4, 1)).toBe(0)
    expect(smoothstep(2, 4, 5)).toBe(1)
    expect(smoothstep(2, 4, 3)).toBe(0.5)
    expect(smoothstep(4, 2, 5)).toBe(0) // reversed edges fall instead of rise
    expect(smoothstep(4, 2, 1)).toBe(1)
  })
})

describe('edgeFalloff', () => {
  it('is 0 at the world border, 1 inland, and symmetric', () => {
    expect(edgeFalloff(0, 32768)).toBe(0)
    expect(edgeFalloff(32768, 32768)).toBe(0)
    expect(edgeFalloff(16384, 32768)).toBe(1)
    expect(edgeFalloff(700, 32768)).toBeCloseTo(edgeFalloff(32768 - 700, 32768), 12)
    expect(edgeFalloff(700, 32768)).toBeGreaterThan(0)
    expect(edgeFalloff(700, 32768)).toBeLessThan(1)
  })

  it('shrinks with small worlds so they still have an interior', () => {
    expect(edgeFalloff(1024, 2048)).toBe(1)
    expect(edgeFalloff(0, 2048)).toBe(0)
  })
})

describe('continentMask', () => {
  const noise = terrainNoise(params.seed)

  it('stays in [0, 1] and is exactly 0 along the world border', () => {
    for (const [x, y] of interiorPoints(500)) {
      const mask = continentMask(noise, params, x, y)
      expect(mask).toBeGreaterThanOrEqual(0)
      expect(mask).toBeLessThanOrEqual(1)
    }
    for (let i = 0; i <= 20; i++) {
      const t = i / 20
      expect(continentMask(noise, params, t * 32768, 0)).toBe(0)
      expect(continentMask(noise, params, t * 32768, 16384)).toBe(0)
      expect(continentMask(noise, params, 0, t * 16384)).toBe(0)
      expect(continentMask(noise, params, 32768, t * 16384)).toBe(0)
    }
  })

  it('has both open ocean and continental interior', () => {
    const masks = interiorPoints(2000).map(([x, y]) => continentMask(noise, params, x, y))
    expect(masks.filter((mask) => mask === 0).length).toBeGreaterThan(100)
    expect(masks.filter((mask) => mask > 0.9).length).toBeGreaterThan(100)
  })
})

describe('sampleHeight', () => {
  it('is deterministic and within [0, 1]', () => {
    for (const [x, y] of interiorPoints(300)) {
      const height = sampleHeight(params, x, y)
      expect(height).toBe(sampleHeight(params, x, y))
      expect(height).toBeGreaterThanOrEqual(0)
      expect(height).toBeLessThanOrEqual(1)
    }
  })

  it('changes with the seed', () => {
    const other = { ...params, seed: 2 }
    const differing = interiorPoints(200).filter(([x, y]) => sampleHeight(params, x, y) !== sampleHeight(other, x, y))
    expect(differing.length).toBeGreaterThan(150)
  })

  it('does not depend on the sea level', () => {
    for (const [x, y] of interiorPoints(100)) {
      expect(sampleHeight({ ...params, seaLevel: 0.7 }, x, y)).toBe(sampleHeight(params, x, y))
    }
  })

  it('keeps the coarse shape at every LOD: finer levels only add small detail', () => {
    // Octaves dropped at LOD n have amplitudes that sum to less than the first dropped one × 2.3.
    for (let lod = 1; lod <= 6; lod++) {
      const firstDropped = reliefOctaveSpec(reliefOctaveCount(lod)).amplitude
      const bound = firstDropped * 2.3
      for (const [x, y] of interiorPoints(300)) {
        const difference = Math.abs(sampleHeight(params, x, y, lod) - sampleHeight(params, x, y, 0))
        expect(difference).toBeLessThanOrEqual(bound)
      }
    }
  })

  it('is isotropic: independent of the world aspect ratio away from the edges', () => {
    // Same seed on a square world of the same height. Points far from every edge of both worlds
    // must have identical heights — true only if noise is sampled with one scale on both axes.
    const square = { ...params, worldWidth: 16384 }
    for (const [x, y] of interiorPoints(300, 16384, 16384)) {
      expect(sampleHeight(square, x, y)).toBe(sampleHeight(params, x, y))
    }
  })

  it('is isotropic: terrain varies as fast along x as along y', () => {
    // If x were normalised by width and y by height, the 2:1 world would be stretched and the
    // mean slope along x would be about half the slope along y.
    let alongX = 0
    let alongY = 0
    const step = 64
    for (const [x, y] of interiorPoints(4000)) {
      const here = sampleHeight(params, x, y, 3)
      alongX += Math.abs(sampleHeight(params, x + step, y, 3) - here)
      alongY += Math.abs(sampleHeight(params, x, y + step, 3) - here)
    }
    const ratio = alongX / alongY
    expect(ratio).toBeGreaterThan(0.85)
    expect(ratio).toBeLessThan(1.18)
  })
})

describe('climate', () => {
  const noise = terrainNoise(params.seed)

  it('moisture and temperature stay in [0, 1]', () => {
    for (const [x, y] of interiorPoints(500)) {
      for (const value of [moistureAt(noise, x, y), temperatureAt(noise, params, x, y)]) {
        expect(value).toBeGreaterThanOrEqual(0)
        expect(value).toBeLessThanOrEqual(1)
      }
    }
  })

  it('is warm along the middle of the map and cold at the top and bottom', () => {
    const mean = (y: number) => {
      let sum = 0
      for (let i = 0; i < 64; i++) sum += temperatureAt(noise, params, (i + 0.5) * 512, y)
      return sum / 64
    }
    expect(mean(8192)).toBeGreaterThan(0.8)
    expect(mean(300)).toBeLessThan(0.25)
    expect(mean(16384 - 300)).toBeLessThan(0.25)
    expect(mean(4096)).toBeGreaterThan(mean(1500))
  })
})
