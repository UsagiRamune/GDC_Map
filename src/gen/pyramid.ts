/**
 * Multi-resolution sample grids for one chunk.
 *
 * Evaluating every noise octave at every texel is far too slow (16 noise calls × 266 k texels).
 * But a smooth field does not need to be sampled per texel: sampling it on a coarser grid and
 * interpolating is indistinguishable as long as the grid has enough samples per wavelength.
 * So each component of the terrain is evaluated at the coarsest level that still resolves it, and
 * the levels are combined by repeated 2× Catmull-Rom upsampling.
 *
 * Grids live on one global lattice per LOD: sample `g` of level `L` sits at texel coordinate
 * `(g + 0.5) · 2^L`, counted from the world origin (so level 0 is exactly the texel centres).
 * Two consequences the renderer relies on:
 * - neighbouring chunks compute the very same lattice points with the very same arithmetic, so
 *   they agree bit-for-bit where they overlap (no seams);
 * - level `L` of LOD `n` is the same set of world points as level `L - 1` of LOD `n + 1`, so a
 *   component is sampled at the same world positions whatever the LOD, and the levels of detail
 *   agree with each other (the coarse shape does not move when zooming).
 */
export interface Grid {
  level: number
  /** Global index of the first sample on each axis. */
  firstX: number
  firstY: number
  /** Samples per side. */
  size: number
  /** Row-major `size × size` values. */
  data: Float32Array
}

/** Catmull-Rom weights for a point a quarter / three quarters of the way between two samples. */
const W_QUARTER = [-0.0703125, 0.8671875, 0.2265625, -0.0234375] as const
const W_THREE_QUARTERS = [-0.0234375, 0.2265625, 0.8671875, -0.0703125] as const

export interface GridRange {
  firstX: number
  firstY: number
  size: number
}

/**
 * The range one level coarser that `upsample2x` needs to produce `finer`: the samples under it
 * plus two on each side for the 4-tap interpolation. (One sample more than strictly needed for
 * some parities, which keeps the grids square.)
 */
export function coarserRange(finer: GridRange): GridRange {
  return {
    firstX: (finer.firstX >> 1) - 2,
    firstY: (finer.firstY >> 1) - 2,
    size: Math.ceil(finer.size / 2) + 5,
  }
}

export function createGrid(level: number, range: GridRange): Grid {
  return { level, ...range, data: new Float32Array(range.size * range.size) }
}

/** For each fine sample on one axis: the source index of its first tap, and whether it is odd. */
function taps(first: number, size: number, sourceFirst: number): { start: Int32Array; odd: Uint8Array } {
  // Fine sample i sits at coarse coordinate i/2 - 0.25: three quarters of the way from coarse
  // sample (i >> 1) - 1 to (i >> 1) when i is even, a quarter of the way from (i >> 1) to
  // (i >> 1) + 1 when odd. The four taps start one sample before that pair.
  const start = new Int32Array(size)
  const odd = new Uint8Array(size)
  for (let j = 0; j < size; j++) {
    const i = first + j
    odd[j] = i & 1
    start[j] = (i >> 1) - (odd[j] ? 1 : 2) - sourceFirst
  }
  return { start, odd }
}

/**
 * Upsample `source` (level L + 1) to `range` at level L with separable Catmull-Rom interpolation.
 * `source` must cover at least `coarserRange(range)`.
 */
export function upsample2x(source: Grid, range: GridRange): Grid {
  const target = createGrid(source.level - 1, range)
  const { size: srcSize, data: src } = source
  const size = range.size
  const tx = taps(range.firstX, size, source.firstX)
  const ty = taps(range.firstY, size, source.firstY)

  // Pass 1: interpolate along x for every source row.
  const rows = new Float32Array(srcSize * size)
  for (let y = 0; y < srcSize; y++) {
    const srcRow = y * srcSize
    const outRow = y * size
    for (let j = 0; j < size; j++) {
      const w = tx.odd[j] ? W_QUARTER : W_THREE_QUARTERS
      const s = srcRow + tx.start[j]
      rows[outRow + j] = src[s] * w[0] + src[s + 1] * w[1] + src[s + 2] * w[2] + src[s + 3] * w[3]
    }
  }

  // Pass 2: interpolate along y.
  const out = target.data
  for (let j = 0; j < size; j++) {
    const w = ty.odd[j] ? W_QUARTER : W_THREE_QUARTERS
    const r0 = ty.start[j] * size
    const r1 = r0 + size
    const r2 = r1 + size
    const r3 = r2 + size
    const outRow = j * size
    for (let x = 0; x < size; x++) {
      out[outRow + x] = rows[r0 + x] * w[0] + rows[r1 + x] * w[1] + rows[r2 + x] * w[2] + rows[r3 + x] * w[3]
    }
  }
  return target
}

/** An additive part of a field given as an arbitrary function of world position. */
export interface SampledComponent {
  /** Pyramid level to evaluate at (0 = every texel). */
  level: number
  /** Value at a world position. Must be a pure function of (x, y). */
  sample: (x: number, y: number) => number
}

/**
 * An additive part of a field that is one scaled noise octave:
 * `amplitude · noise(x · frequency + offsetX, y · frequency + offsetY)`.
 * Same result as a `SampledComponent`, but the hot loop calls `noise` directly, which the JIT can
 * inline (a call through an arbitrary closure cannot be, and that roughly doubles the cost).
 */
export interface NoiseComponent {
  level: number
  noise: (x: number, y: number) => number
  frequency: number
  amplitude: number
  offsetX: number
  offsetY: number
}

export type FieldComponent = SampledComponent | NoiseComponent

export interface PyramidFrame {
  /** World units per texel (`2^lod`). */
  texel: number
  /** The level-0 samples wanted, as global texel indices. */
  range: GridRange
}

/**
 * Sum `components` into a level-0 grid covering `frame.range`: start at the coarsest level any
 * component uses, add the components that live there, upsample one level, add that level's
 * components, and so on down to level 0.
 */
export function buildField(frame: PyramidFrame, components: readonly FieldComponent[]): Grid {
  let coarsest = 0
  for (const component of components) coarsest = Math.max(coarsest, component.level)
  const ranges: GridRange[] = [frame.range]
  for (let level = 1; level <= coarsest; level++) ranges.push(coarserRange(ranges[level - 1]))

  let grid: Grid | null = null
  for (let level = coarsest; level >= 0; level--) {
    const range = ranges[level]
    const current: Grid = grid ? upsample2x(grid, range) : createGrid(level, range)
    const { data, size } = current
    // World coordinates of the sample centres. Exact in floating point: they are dyadic numbers.
    const step = 2 ** level * frame.texel
    let xs: Float64Array | null = null
    let ys: Float64Array | null = null

    for (const component of components) {
      if (Math.max(0, component.level) !== level) continue
      if (!xs || !ys) {
        xs = new Float64Array(size)
        ys = new Float64Array(size)
        for (let j = 0; j < size; j++) {
          xs[j] = (range.firstX + j + 0.5) * step
          ys[j] = (range.firstY + j + 0.5) * step
        }
      }
      if ('noise' in component) {
        const { noise, frequency, amplitude, offsetX, offsetY } = component
        const us = new Float64Array(size)
        for (let j = 0; j < size; j++) us[j] = xs[j] * frequency + offsetX
        for (let row = 0; row < size; row++) {
          const v = ys[row] * frequency + offsetY
          const offset = row * size
          for (let col = 0; col < size; col++) data[offset + col] += amplitude * noise(us[col], v)
        }
      } else {
        const sample = component.sample
        for (let row = 0; row < size; row++) {
          const y = ys[row]
          const offset = row * size
          for (let col = 0; col < size; col++) data[offset + col] += sample(xs[col], y)
        }
      }
    }
    grid = current
  }
  return grid as Grid
}

/**
 * The coarsest level that still gives a feature of `wavelengthTexels` at least `samplesPerWave`
 * samples. Level 0 when the feature is too small for that.
 */
export function levelForWavelength(wavelengthTexels: number, samplesPerWave: number): number {
  let level = 0
  while (wavelengthTexels / 2 ** (level + 1) >= samplesPerWave) level++
  return level
}
