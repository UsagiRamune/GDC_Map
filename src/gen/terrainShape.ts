import type { NoiseFunction2D } from 'simplex-noise'
import { createNoise2D } from 'simplex-noise'
import type { TerrainParams } from '../types/terrain.ts'
import { mulberry32, streamSeed } from './random.ts'

/**
 * The mathematical definition of the terrain: pure functions of a world position.
 *
 *   height(x, y) = continentMask(x, y) · relief(x, y, octaves(lod))        (SPEC §5)
 *
 * All noise is sampled isotropically — the same scale on both axes, in world units — so the shapes
 * do not depend on the world's aspect ratio. Only the edge falloff and latitude look at the world
 * size, each along its own axis.
 *
 * `chunk.ts` evaluates these same functions through a sample pyramid for speed; `sampleHeight`
 * here is the direct, exact version used for tests and for point queries.
 */

// ── relief: fractal noise, more octaves at finer LOD ──

/** Wavelength of the first relief octave, in world units. Each further octave halves it. */
export const RELIEF_BASE_WAVELENGTH = 4096
/** Octaves at LOD 0: wavelengths 4096 … 4 world units. */
export const RELIEF_MAX_OCTAVES = 11
const RELIEF_GAIN = 0.56
/** Sum of all octave amplitudes; dividing by the full sum keeps the coarse shape the same at every LOD. */
const RELIEF_NORMALISER = (1 - RELIEF_GAIN ** RELIEF_MAX_OCTAVES) / (1 - RELIEF_GAIN)
/** Stretches the (mostly mid-range) noise sum over more of the 0..1 height range. */
const RELIEF_CONTRAST = 1.0
/** Height of fully "inside a continent" terrain when the relief is at its lowest. */
const RELIEF_FLOOR = 0.12

/**
 * Octaves to use at a level of detail: every octave whose wavelength is at least 4 texels.
 * Coarser octaves are identical at all levels, so zooming in only ever adds detail.
 */
export function reliefOctaveCount(lod: number): number {
  return Math.min(RELIEF_MAX_OCTAVES, Math.max(1, RELIEF_MAX_OCTAVES - lod))
}

export function reliefOctaveWavelength(octave: number): number {
  return RELIEF_BASE_WAVELENGTH / 2 ** octave
}

// ── continents ──

const CONTINENT_WAVELENGTH = 10000
const CONTINENT_NORMALISER = 1.75
/** Domain warp: bends the continent noise so coasts are not blobby. */
const WARP_WAVELENGTH = 6000
const WARP_AMPLITUDE = 1300
/** Continent noise values mapped to mask 0 and mask 1. */
const MASK_LOW = -0.42
const MASK_HIGH = 0.5
/** Smallest feature of the mask, for choosing its sampling density. */
export const MASK_FEATURE_SIZE = 1200

/** The world border is always ocean: the mask is 0 within START of an edge, full by END. */
const EDGE_START = 96
const EDGE_END = 1600
const EDGE_MAX_FRACTION = 0.2

// ── climate ──

const MOISTURE_WAVELENGTH = 5200
const TEMPERATURE_WAVELENGTH = 7000
const TEMPERATURE_NOISE = 0.13
export const CLIMATE_FEATURE_SIZE = 2400

export interface TerrainNoise {
  continent: NoiseFunction2D
  warpX: NoiseFunction2D
  warpY: NoiseFunction2D
  relief: NoiseFunction2D
  moisture: NoiseFunction2D
  temperature: NoiseFunction2D
}

let cachedSeed: number | null = null
let cachedNoise: TerrainNoise | null = null

/** Noise functions for a seed. The last seed is memoised (building the tables is not free). */
export function terrainNoise(seed: number): TerrainNoise {
  if (cachedNoise && cachedSeed === seed) return cachedNoise
  const make = (stream: number) => createNoise2D(mulberry32(streamSeed(seed, stream)))
  cachedNoise = {
    continent: make(0),
    warpX: make(1),
    warpY: make(2),
    relief: make(3),
    moisture: make(4),
    temperature: make(5),
  }
  cachedSeed = seed
  return cachedNoise
}

export function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value
}

export function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp01((value - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

/** 0 at the world border rising to 1 inland, along one axis of length `axisLength`. */
export function edgeFalloff(position: number, axisLength: number): number {
  const distance = Math.min(position, axisLength - position)
  const end = Math.min(EDGE_END, axisLength * EDGE_MAX_FRACTION)
  return smoothstep(Math.min(EDGE_START, end / 2), end, distance)
}

/** Large land masses: 0 = open ocean, 1 = continental interior. */
export function continentMask(noise: TerrainNoise, params: TerrainParams, x: number, y: number): number {
  const edge = edgeFalloff(x, params.worldWidth) * edgeFalloff(y, params.worldHeight)
  if (edge === 0) return 0

  const wx = x + WARP_AMPLITUDE * noise.warpX(x / WARP_WAVELENGTH, y / WARP_WAVELENGTH)
  const wy = y + WARP_AMPLITUDE * noise.warpY(x / WARP_WAVELENGTH, y / WARP_WAVELENGTH)
  const u = wx / CONTINENT_WAVELENGTH
  const v = wy / CONTINENT_WAVELENGTH
  const c =
    (noise.continent(u, v) +
      0.5 * noise.continent(u * 2 + 31.4, v * 2 + 15.9) +
      0.25 * noise.continent(u * 4 - 9.2, v * 4 + 77.1)) /
    CONTINENT_NORMALISER
  return smoothstep(MASK_LOW, MASK_HIGH, c) * edge
}

export interface OctaveSpec {
  frequency: number
  amplitude: number
  offsetX: number
  offsetY: number
}

/**
 * Relief octave `k` is `amplitude · noise.relief(x · frequency + offsetX, y · frequency + offsetY)`;
 * summing octaves `0..n-1` gives the relief.
 */
export function reliefOctaveSpec(octave: number): OctaveSpec {
  return {
    frequency: 2 ** octave / RELIEF_BASE_WAVELENGTH,
    amplitude: RELIEF_GAIN ** octave / RELIEF_NORMALISER,
    // Per-octave offsets stop the octaves' lattices lining up at the world origin.
    offsetX: octave * 19.19,
    offsetY: octave * -7.77,
  }
}

/** Combine the mask with the summed relief octaves (roughly −1..1) into a height in [0, 1]. */
export function combineHeight(mask: number, reliefSum: number): number {
  const relief01 = clamp01(0.5 + RELIEF_CONTRAST * reliefSum)
  return mask * (RELIEF_FLOOR + (1 - RELIEF_FLOOR) * relief01)
}

/**
 * Exact terrain height in [0, 1] at a world position, as generated for level of detail `lod`
 * (0 = full detail). Land is where this exceeds the sea level.
 */
export function sampleHeight(params: TerrainParams, x: number, y: number, lod = 0): number {
  const noise = terrainNoise(params.seed)
  const mask = continentMask(noise, params, x, y)
  if (mask === 0) return 0
  let relief = 0
  const octaves = reliefOctaveCount(lod)
  for (let octave = 0; octave < octaves; octave++) {
    const { frequency, amplitude, offsetX, offsetY } = reliefOctaveSpec(octave)
    relief += amplitude * noise.relief(x * frequency + offsetX, y * frequency + offsetY)
  }
  return combineHeight(mask, relief)
}

/** Moisture in [0, 1]: 0 = arid, 1 = wet. */
export function moistureAt(noise: TerrainNoise, x: number, y: number): number {
  const u = x / MOISTURE_WAVELENGTH
  const v = y / MOISTURE_WAVELENGTH
  return clamp01(0.5 + 0.55 * (noise.moisture(u, v) + 0.5 * noise.moisture(u * 2 + 5.3, v * 2 - 8.1)))
}

/**
 * Sea-level temperature in [0, 1]: warm along the horizontal middle of the map (the "equator"),
 * cold toward the top and bottom edges, with some noise so climate bands are not ruler-straight.
 */
export function temperatureAt(noise: TerrainNoise, params: TerrainParams, x: number, y: number): number {
  const latitude = Math.abs((2 * y) / params.worldHeight - 1)
  const base = 1 - latitude ** 1.6
  const wobble = noise.temperature(x / TEMPERATURE_WAVELENGTH, y / TEMPERATURE_WAVELENGTH)
  return clamp01(base + TEMPERATURE_NOISE * wobble)
}
