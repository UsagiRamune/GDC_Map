import { describe, expect, it } from 'vitest'
import { terrainColor } from './terrainColor.ts'

const SEA = 0.3

function rgba(packed: number): { r: number; g: number; b: number; a: number } {
  return { r: packed & 255, g: (packed >>> 8) & 255, b: (packed >>> 16) & 255, a: packed >>> 24 }
}

const brightness = (packed: number) => {
  const { r, g, b } = rgba(packed)
  return r + g + b
}

describe('terrainColor', () => {
  it('is always fully opaque', () => {
    for (const height of [0, 0.1, 0.29, 0.3, 0.31, 0.6, 1]) {
      for (const climate of [0, 0.5, 1]) {
        expect(rgba(terrainColor(height, SEA, climate, climate, 1)).a).toBe(255)
      }
    }
  })

  it('colours everything below sea level as water (blue dominant), darker with depth', () => {
    const shallow = terrainColor(0.29, SEA, 0.5, 0.5, 1)
    const middle = terrainColor(0.2, SEA, 0.5, 0.5, 1)
    const deep = terrainColor(0, SEA, 0.5, 0.5, 1)
    for (const water of [shallow, middle, deep]) {
      const { r, g, b } = rgba(water)
      expect(b).toBeGreaterThan(r)
      expect(b).toBeGreaterThan(g)
    }
    expect(brightness(shallow)).toBeGreaterThan(brightness(middle))
    expect(brightness(middle)).toBeGreaterThan(brightness(deep))
  })

  it('switches from water to land exactly at the sea level', () => {
    const justBelow = rgba(terrainColor(SEA - 1e-6, SEA, 0.5, 0.6, 1))
    const justAbove = rgba(terrainColor(SEA, SEA, 0.5, 0.6, 1))
    expect(justBelow.b).toBeGreaterThan(justBelow.r)
    expect(justAbove.r).toBeGreaterThan(justAbove.b) // beach sand
  })

  it('moving the sea level turns land into water', () => {
    const land = rgba(terrainColor(0.4, 0.3, 0.6, 0.6, 1))
    const flooded = rgba(terrainColor(0.4, 0.5, 0.6, 0.6, 1))
    expect(land.g).toBeGreaterThan(land.b)
    expect(flooded.b).toBeGreaterThan(flooded.g)
  })

  it('colours lowland by climate: desert, jungle, tundra', () => {
    const lowland = SEA + 0.07
    const desert = rgba(terrainColor(lowland, SEA, 0, 1, 1))
    const jungle = rgba(terrainColor(lowland, SEA, 1, 1, 1))
    const tundra = rgba(terrainColor(lowland, SEA, 0.5, 0, 1))
    expect(desert.r).toBeGreaterThan(desert.g) // sandy
    expect(jungle.g).toBeGreaterThan(jungle.r + 30) // green
    expect(Math.abs(tundra.r - tundra.b)).toBeLessThan(25) // greyish white
    expect(brightness(terrainColor(lowland, SEA, 0.5, 0, 1))).toBeGreaterThan(brightness(terrainColor(lowland, SEA, 1, 1, 1)))
  })

  it('blends smoothly across climate instead of stepping', () => {
    const lowland = SEA + 0.07
    let previous = rgba(terrainColor(lowland, SEA, 0, 0.5, 1))
    for (let i = 1; i <= 200; i++) {
      const current = rgba(terrainColor(lowland, SEA, i / 200, 0.5, 1))
      expect(Math.abs(current.r - previous.r)).toBeLessThanOrEqual(3)
      expect(Math.abs(current.g - previous.g)).toBeLessThanOrEqual(3)
      expect(Math.abs(current.b - previous.b)).toBeLessThanOrEqual(3)
      previous = current
    }
  })

  it('puts snow on the highest ground even in a hot climate', () => {
    const peak = rgba(terrainColor(1, SEA, 0.5, 1, 1))
    expect(peak.r).toBeGreaterThan(200)
    expect(peak.g).toBeGreaterThan(200)
    expect(peak.b).toBeGreaterThan(200)
  })

  it('hillshade brightens lit slopes and darkens shaded ones on land only', () => {
    const height = SEA + 0.2
    const flat = brightness(terrainColor(height, SEA, 0.5, 0.6, 1))
    expect(brightness(terrainColor(height, SEA, 0.5, 0.6, 1.3))).toBeGreaterThan(flat)
    expect(brightness(terrainColor(height, SEA, 0.5, 0.6, 0.6))).toBeLessThan(flat)
    expect(terrainColor(0.1, SEA, 0.5, 0.6, 0.6)).toBe(terrainColor(0.1, SEA, 0.5, 0.6, 1.3))
  })

  it('clamps out-of-range inputs instead of producing garbage', () => {
    for (const packed of [
      terrainColor(0.5, SEA, -3, 9, 5),
      terrainColor(0.5, SEA, 7, -2, -4),
      terrainColor(1.2, SEA, 0.5, 0.5, 1),
    ]) {
      expect(Number.isInteger(packed)).toBe(true)
      expect(packed).toBeGreaterThanOrEqual(0xff000000)
      expect(packed).toBeLessThanOrEqual(0xffffffff)
    }
  })
})
