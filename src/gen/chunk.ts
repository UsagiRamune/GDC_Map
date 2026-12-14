import type { ChunkCoord, TerrainParams } from '../types/terrain.ts'
import { CHUNK_GUTTER, CHUNK_SIZE, CHUNK_TEXTURE_SIZE } from '../types/world.ts'
import type { FieldComponent, Grid, PyramidFrame } from './pyramid.ts'
import { buildField, levelForWavelength } from './pyramid.ts'
import { terrainColor } from './terrainColor.ts'
import {
  clamp01,
  CLIMATE_FEATURE_SIZE,
  combineHeight,
  continentMask,
  MASK_FEATURE_SIZE,
  moistureAt,
  reliefOctaveCount,
  reliefOctaveSpec,
  reliefOctaveWavelength,
  temperatureAt,
  terrainNoise,
} from './terrainShape.ts'

/**
 * Slopes for hillshading are measured across this many texels on each side. With a reach of 2 the
 * very finest relief octave (4-texel wavelength) cancels out of the slope and the next one is
 * damped: those octaves still shape the coastline, but they no longer turn the shading into
 * pixel-scale grain.
 */
const SLOPE_REACH = 2
/**
 * Heights are computed this far beyond the chunk on every side: the image gutter, plus the slope
 * reach so the outermost image texels are shaded from real neighbours instead of clamped ones.
 */
const HEIGHT_PAD = CHUNK_GUTTER + SLOPE_REACH
/** Side length of the height grid. */
export const HEIGHT_GRID_SIZE = CHUNK_SIZE + 2 * HEIGHT_PAD

/**
 * Samples per wavelength when a component is evaluated on a coarse grid and interpolated. The
 * more samples, the closer the interpolated field is to the exact function (about 10 %, 1.5 % and
 * 0.1 % of the component's amplitude off at 4, 8 and 16), but the finer — and costlier — the grid.
 */
const MASK_SAMPLES_PER_WAVE = 8
const CLIMATE_SAMPLES_PER_WAVE = 8

/**
 * Pyramid level for a relief octave of the given wavelength in texels. Per-texel evaluation is
 * what costs time, so only the very finest octave (4 texels) gets it; the 8-texel octave makes do
 * with 4 samples per wave, and everything from 32 texels up gets 16, which is nearly free there.
 */
function reliefLevel(wavelengthTexels: number): number {
  if (wavelengthTexels <= 4) return 0
  if (wavelengthTexels <= 32) return 1
  return levelForWavelength(wavelengthTexels, 16)
}

/**
 * Vertical exaggeration for hillshading at `HILLSHADE_REFERENCE_LOD`: a slope of 1/Z height units
 * per world unit reads as 45°. Other levels are scaled so the shading keeps the same contrast
 * (see `hillshadeExaggeration`).
 */
const HILLSHADE_Z = 330
const HILLSHADE_REFERENCE_LOD = 5
/** Light from the north-west, raised 45°. Unit vector (x right, y down, z up). */
const LIGHT_X = -0.5
const LIGHT_Y = -0.5
const LIGHT_Z = Math.SQRT1_2
/** Fine relief nudges the moisture so biome borders follow the terrain instead of being smooth. */
const MOISTURE_DETAIL = 0.35

function frameFor(coord: ChunkCoord): PyramidFrame {
  return {
    texel: 2 ** coord.lod,
    range: {
      firstX: coord.cx * CHUNK_SIZE - HEIGHT_PAD,
      firstY: coord.cy * CHUNK_SIZE - HEIGHT_PAD,
      size: HEIGHT_GRID_SIZE,
    },
  }
}

/** Mean squared slope of the relief at a LOD, as seen through the `SLOPE_REACH` difference. */
function slopeVariance(lod: number): number {
  let variance = 0
  const octaves = reliefOctaveCount(lod)
  for (let octave = 0; octave < octaves; octave++) {
    const { frequency, amplitude } = reliefOctaveSpec(octave)
    // A difference across ±reach texels sees a wave of this octave damped by sin(a)/a.
    const a = 2 * Math.PI * frequency * SLOPE_REACH * 2 ** lod
    const response = Math.sin(a) / a
    variance += (amplitude * frequency * response) ** 2
  }
  return variance
}

/**
 * Every finer level adds octaves, and each added octave is steeper than the last, so with a fixed
 * exaggeration close-up views would be far more contrasty than the world view (and look like
 * crumpled foil). Scaling by the expected slope keeps the relief shading equally strong at every
 * zoom.
 */
export function hillshadeExaggeration(lod: number): number {
  return HILLSHADE_Z * Math.sqrt(slopeVariance(HILLSHADE_REFERENCE_LOD) / slopeVariance(lod))
}

export interface ChunkHeights {
  /** `HEIGHT_GRID_SIZE²` heights in [0, 1], row-major; index (0, 0) is texel (-HEIGHT_PAD, -HEIGHT_PAD). */
  heights: Float32Array
  /** The summed relief octaves on the same grid, or null when the chunk is entirely open ocean. */
  relief: Float32Array | null
}

/** Height field for one chunk. Pure and deterministic in `(params.seed, world size, coord)`. */
export function generateChunkHeights(params: TerrainParams, coord: ChunkCoord): ChunkHeights {
  const noise = terrainNoise(params.seed)
  const frame = frameFor(coord)
  const count = HEIGHT_GRID_SIZE * HEIGHT_GRID_SIZE

  const mask = buildField(frame, [
    {
      level: levelForWavelength(MASK_FEATURE_SIZE / frame.texel, MASK_SAMPLES_PER_WAVE),
      sample: (x, y) => continentMask(noise, params, x, y),
    },
  ]).data

  let anyLand = false
  for (let i = 0; i < count; i++) {
    if (mask[i] > 0) {
      anyLand = true
      break
    }
  }
  // Open ocean: the mask is exactly 0, so the height is 0 whatever the relief would be.
  if (!anyLand) return { heights: new Float32Array(count), relief: null }

  const components: FieldComponent[] = []
  const octaves = reliefOctaveCount(coord.lod)
  for (let octave = 0; octave < octaves; octave++) {
    components.push({
      level: reliefLevel(reliefOctaveWavelength(octave) / frame.texel),
      noise: noise.relief,
      ...reliefOctaveSpec(octave),
    })
  }
  const relief = buildField(frame, components).data

  const heights = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    // Interpolation can overshoot slightly past 0 or 1 next to steep mask transitions.
    heights[i] = combineHeight(clamp01(mask[i]), relief[i])
  }
  return { heights, relief }
}

function climateField(frame: PyramidFrame, sample: (x: number, y: number) => number): Grid {
  return buildField(frame, [
    { level: levelForWavelength(CLIMATE_FEATURE_SIZE / frame.texel, CLIMATE_SAMPLES_PER_WAVE), sample },
  ])
}

/**
 * The image for one chunk: opaque RGBA, `CHUNK_TEXTURE_SIZE` square (the 512² chunk plus the
 * gutter ring). Pure and deterministic: equal `(params, coord)` give identical bytes.
 */
export function generateChunkPixels(params: TerrainParams, coord: ChunkCoord): Uint8ClampedArray<ArrayBuffer> {
  const noise = terrainNoise(params.seed)
  const frame = frameFor(coord)
  const { heights, relief } = generateChunkHeights(params, coord)
  const moisture = climateField(frame, (x, y) => moistureAt(noise, x, y)).data
  const temperature = climateField(frame, (x, y) => temperatureAt(noise, params, x, y)).data

  const size = CHUNK_TEXTURE_SIZE
  const stride = HEIGHT_GRID_SIZE
  const pixels = new Uint8ClampedArray(size * size * 4)
  // One 32-bit write per pixel instead of four byte writes.
  const packed = new Uint32Array(pixels.buffer)
  const seaLevel = params.seaLevel
  // Differences span 2 · SLOPE_REACH texels; fold that and the exaggeration into one factor.
  const slopeScale = hillshadeExaggeration(coord.lod) / (2 * SLOPE_REACH * frame.texel)
  const dx = SLOPE_REACH
  const dy = SLOPE_REACH * stride
  const border = HEIGHT_PAD - CHUNK_GUTTER

  let out = 0
  for (let row = 0; row < size; row++) {
    let i = (row + border) * stride + border
    for (let col = 0; col < size; col++, i++, out++) {
      const height = heights[i]
      let shade = 1
      let wet = moisture[i]
      if (height >= seaLevel) {
        const nx = -(heights[i + dx] - heights[i - dx]) * slopeScale
        const ny = -(heights[i + dy] - heights[i - dy]) * slopeScale
        shade = (nx * LIGHT_X + ny * LIGHT_Y + LIGHT_Z) / (Math.sqrt(nx * nx + ny * ny + 1) * LIGHT_Z)
        if (relief) wet += MOISTURE_DETAIL * relief[i]
      }
      packed[out] = terrainColor(height, seaLevel, wet, temperature[i], shade)
    }
  }
  return pixels
}
