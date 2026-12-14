import { describe, expect, it } from 'vitest'
import { clamp, lerp } from './math.ts'

describe('clamp', () => {
  it('returns the value when inside the range', () => {
    expect(clamp(5, 0, 10)).toBe(5)
  })

  it('clamps to the bounds', () => {
    expect(clamp(-3, 0, 10)).toBe(0)
    expect(clamp(42, 0, 10)).toBe(10)
  })
})

describe('lerp', () => {
  it('hits both endpoints exactly', () => {
    expect(lerp(2, 8, 0)).toBe(2)
    expect(lerp(2, 8, 1)).toBe(8)
  })

  it('interpolates and extrapolates linearly', () => {
    expect(lerp(0, 10, 0.25)).toBe(2.5)
    expect(lerp(0, 10, 1.5)).toBe(15)
  })
})
