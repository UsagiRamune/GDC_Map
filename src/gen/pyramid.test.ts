import { describe, expect, it } from 'vitest'
import type { Grid, GridRange } from './pyramid.ts'
import { buildField, coarserRange, createGrid, levelForWavelength, upsample2x } from './pyramid.ts'

/** Fill a grid from a function of the sample's coordinate in level-0 texels. */
function fill(level: number, range: GridRange, fn: (x: number, y: number) => number): Grid {
  const grid = createGrid(level, range)
  const step = 2 ** level
  for (let row = 0; row < range.size; row++) {
    for (let col = 0; col < range.size; col++) {
      grid.data[row * range.size + col] = fn((range.firstX + col + 0.5) * step, (range.firstY + row + 0.5) * step)
    }
  }
  return grid
}

function maxError(grid: Grid, fn: (x: number, y: number) => number): number {
  const expected = fill(grid.level, grid, fn)
  let worst = 0
  for (let i = 0; i < grid.data.length; i++) worst = Math.max(worst, Math.abs(grid.data[i] - expected.data[i]))
  return worst
}

describe('levelForWavelength', () => {
  it('is the coarsest level with at least the requested samples per wave', () => {
    expect(levelForWavelength(64, 8)).toBe(3) // step 8 → exactly 8 samples
    expect(levelForWavelength(63, 8)).toBe(2)
    expect(levelForWavelength(4096, 16)).toBe(8)
    expect(levelForWavelength(16, 4)).toBe(2)
  })

  it('is 0 when the feature is too small to subsample', () => {
    expect(levelForWavelength(8, 8)).toBe(0)
    expect(levelForWavelength(4, 16)).toBe(0)
    expect(levelForWavelength(0.5, 4)).toBe(0)
  })
})

describe('coarserRange', () => {
  it('covers the four taps of every fine sample, for any parity and sign', () => {
    for (const firstX of [-7, -4, -3, 0, 1, 510, 1021]) {
      for (const size of [1, 2, 5, 518]) {
        const fine: GridRange = { firstX, firstY: -firstX, size }
        const coarse = coarserRange(fine)
        for (const [first, coarseFirst] of [
          [fine.firstX, coarse.firstX],
          [fine.firstY, coarse.firstY],
        ] as const) {
          for (let i = first; i < first + size; i++) {
            const firstTap = (i >> 1) - (i & 1 ? 1 : 2)
            expect(firstTap).toBeGreaterThanOrEqual(coarseFirst)
            expect(firstTap + 3).toBeLessThan(coarseFirst + coarse.size)
          }
        }
      }
    }
  })
})

describe('upsample2x', () => {
  const fine: GridRange = { firstX: -3, firstY: 10, size: 40 }

  it('reproduces constant, linear and quadratic fields exactly', () => {
    const fields = [
      () => 3.5,
      (x: number, y: number) => 0.25 * x - 0.5 * y + 2,
      (x: number, y: number) => 0.01 * x * x - 0.02 * x * y + 0.005 * y * y + x,
    ]
    for (const field of fields) {
      const up = upsample2x(fill(1, coarserRange(fine), field), fine)
      expect(up.level).toBe(0)
      expect(maxError(up, field)).toBeLessThan(1e-3)
    }
  })

  it('closely follows a smooth wave sampled 16 times per wavelength', () => {
    const wave = (x: number, y: number) => Math.sin((x * 2 * Math.PI) / 32) * Math.cos((y * 2 * Math.PI) / 32)
    // Level 1 has one sample per 2 texels → 16 samples per 32-texel wave.
    const up = upsample2x(fill(1, coarserRange(fine), wave), fine)
    expect(maxError(up, wave)).toBeLessThan(0.005)
  })

  it('gives the same values wherever two target ranges overlap (seamless chunks)', () => {
    const noise = (x: number, y: number) => Math.sin(x * 0.37) * Math.cos(y * 0.23) + Math.sin(x * 0.11 + y * 0.05)
    const left: GridRange = { firstX: 0, firstY: 0, size: 20 }
    const right: GridRange = { firstX: 13, firstY: 5, size: 20 }
    const a = upsample2x(fill(1, coarserRange(left), noise), left)
    const b = upsample2x(fill(1, coarserRange(right), noise), right)
    let compared = 0
    for (let gy = 5; gy < 20; gy++) {
      for (let gx = 13; gx < 20; gx++) {
        // Bit-identical, not merely close.
        expect(a.data[gy * 20 + gx]).toBe(b.data[(gy - 5) * 20 + (gx - 13)])
        compared++
      }
    }
    expect(compared).toBe(105)
  })
})

describe('buildField', () => {
  const frame = { texel: 4, range: { firstX: 100, firstY: -20, size: 48 } }
  // A smooth function of *world* position (texel index × frame.texel).
  const smooth = (x: number, y: number) => Math.sin(x / 150) + Math.cos(y / 210)
  const worldField = (fn: (x: number, y: number) => number) => (tx: number, ty: number) => fn(tx * frame.texel, ty * frame.texel)

  it('evaluates level-0 components exactly at the texel centres, in world units', () => {
    const grid = buildField(frame, [{ level: 0, sample: smooth }])
    expect(grid.size).toBe(48)
    expect(grid.firstX).toBe(100)
    expect(grid.firstY).toBe(-20)
    expect(maxError(grid, worldField(smooth))).toBeLessThan(1e-6)
    // First sample is texel 100 on x, -20 on y: centre at (100.5, -19.5) texels = (402, -78) world.
    expect(grid.data[0]).toBeCloseTo(smooth(402, -78), 6)
  })

  it('approximates a smooth component evaluated on a coarse level', () => {
    // Wavelength ≈ 2π·150 world = 236 texels; level 3 (8-texel steps) is ~30 samples per wave.
    const grid = buildField(frame, [{ level: 3, sample: smooth }])
    expect(maxError(grid, worldField(smooth))).toBeLessThan(2e-3)
  })

  it('sums components from different levels', () => {
    const ripple = (x: number, y: number) => 0.1 * Math.sin(x / 7) * Math.sin(y / 9)
    const grid = buildField(frame, [
      { level: 3, sample: smooth },
      { level: 0, sample: ripple },
    ])
    expect(maxError(grid, worldField((x, y) => smooth(x, y) + ripple(x, y)))).toBeLessThan(2e-3)
  })

  it('treats a noise component exactly like the equivalent sampled component', () => {
    const noise = (u: number, v: number) => Math.sin(u * 3.1) * Math.cos(v * 2.3)
    const spec = { frequency: 1 / 64, amplitude: 0.7, offsetX: 5.5, offsetY: -2.25 }
    for (const level of [0, 2]) {
      const viaNoise = buildField(frame, [{ level, noise, ...spec }])
      const viaSample = buildField(frame, [
        { level, sample: (x, y) => spec.amplitude * noise(x * spec.frequency + spec.offsetX, y * spec.frequency + spec.offsetY) },
      ])
      expect(Array.from(viaNoise.data)).toEqual(Array.from(viaSample.data))
    }
  })

  it('samples a component at the same world points at every LOD', () => {
    // LOD n level L and LOD n+1 level L-1 are the same lattice, so the coarse texels of the finer
    // LOD's level-1 grid equal the coarser LOD's level-0 grid. Check through buildField: a
    // component placed one level lower at the coarser LOD gives identical values.
    const seen1: string[] = []
    const seen2: string[] = []
    buildField({ texel: 4, range: { firstX: 64, firstY: 32, size: 16 } }, [
      { level: 3, sample: (x, y) => (seen1.push(`${x},${y}`), 0) },
    ])
    buildField({ texel: 8, range: { firstX: 32, firstY: 16, size: 8 } }, [
      { level: 2, sample: (x, y) => (seen2.push(`${x},${y}`), 0) },
    ])
    const set1 = new Set(seen1)
    const shared = seen2.filter((point) => set1.has(point))
    // The grids have different padding, but they overlap on the same lattice points.
    expect(shared.length).toBeGreaterThan(20)
    for (const point of [...seen1, ...seen2]) {
      const [x, y] = point.split(',').map(Number)
      // Level 3 at texel 4 (and level 2 at texel 8): centres at (g + 0.5) · 32 world units.
      expect((x / 32) % 1).toBe(0.5)
      expect(Math.abs((y / 32) % 1)).toBe(0.5)
    }
  })

  it('returns zeros for no components', () => {
    const grid = buildField(frame, [])
    expect(grid.data.every((value) => value === 0)).toBe(true)
  })
})
