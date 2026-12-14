import { describe, expect, it } from 'vitest'
import type { Camera } from './coords.ts'
import { clampCamera, fitScale, screenToWorld, viewBounds, worldToScreen, zoomAt } from './coords.ts'

const screen = { width: 1280, height: 720 }
const world = { width: 32768, height: 16384 }

describe('worldToScreen / screenToWorld', () => {
  const camera: Camera = { centerX: 5000, centerY: 3000, scale: 0.25 }

  it('maps the camera center to the middle of the screen', () => {
    expect(worldToScreen(camera, screen, { x: 5000, y: 3000 })).toEqual({ x: 640, y: 360 })
  })

  it('scales offsets from the center', () => {
    // 400 world units right and 200 down at scale 0.25 is 100 px right and 50 px down.
    expect(worldToScreen(camera, screen, { x: 5400, y: 3200 })).toEqual({ x: 740, y: 410 })
  })

  it('round-trips in both directions', () => {
    for (const point of [
      { x: 0, y: 0 },
      { x: 1280, y: 720 },
      { x: 333.5, y: 12.25 },
    ]) {
      const back = worldToScreen(camera, screen, screenToWorld(camera, screen, point))
      expect(back.x).toBeCloseTo(point.x, 9)
      expect(back.y).toBeCloseTo(point.y, 9)
    }
  })
})

describe('viewBounds', () => {
  it('is the screen size divided by the scale, centered on the camera', () => {
    expect(viewBounds({ centerX: 1000, centerY: 1000, scale: 2 }, screen)).toEqual({
      x: 680,
      y: 820,
      width: 640,
      height: 360,
    })
  })
})

describe('fitScale', () => {
  it('is limited by width when the screen is taller than the 2:1 world (letterbox)', () => {
    expect(fitScale(world, { width: 1024, height: 768 })).toBe(1024 / 32768)
  })

  it('is limited by height on an ultrawide screen', () => {
    expect(fitScale(world, { width: 3440, height: 1000 })).toBe(1000 / 16384)
  })

  it('shows the whole world at the returned scale', () => {
    const scale = fitScale(world, screen)
    const bounds = viewBounds({ centerX: world.width / 2, centerY: world.height / 2, scale }, screen)
    expect(bounds.x).toBeLessThanOrEqual(0)
    expect(bounds.y).toBeLessThanOrEqual(0)
    expect(bounds.x + bounds.width).toBeGreaterThanOrEqual(world.width)
    expect(bounds.y + bounds.height).toBeGreaterThanOrEqual(world.height)
  })
})

describe('zoomAt', () => {
  it('keeps the world point under the cursor fixed', () => {
    const camera: Camera = { centerX: 8000, centerY: 4000, scale: 0.1 }
    const cursor = { x: 200, y: 650 }
    const before = screenToWorld(camera, screen, cursor)
    const zoomed = zoomAt(camera, screen, cursor, 0.8)
    const after = screenToWorld(zoomed, screen, cursor)
    expect(zoomed.scale).toBe(0.8)
    expect(after.x).toBeCloseTo(before.x, 6)
    expect(after.y).toBeCloseTo(before.y, 6)
  })

  it('does not move the center when zooming at the middle of the screen', () => {
    const camera: Camera = { centerX: 8000, centerY: 4000, scale: 0.1 }
    const zoomed = zoomAt(camera, screen, { x: 640, y: 360 }, 3)
    expect(zoomed.centerX).toBeCloseTo(8000, 9)
    expect(zoomed.centerY).toBeCloseTo(4000, 9)
  })
})

describe('clampCamera', () => {
  it('leaves a camera that is already inside the world alone', () => {
    const camera: Camera = { centerX: 10000, centerY: 8000, scale: 1 }
    expect(clampCamera(camera, screen, world)).toEqual(camera)
  })

  it('stops the view at the world edges', () => {
    const topLeft = clampCamera({ centerX: -500, centerY: -500, scale: 1 }, screen, world)
    expect(topLeft).toEqual({ centerX: 640, centerY: 360, scale: 1 })
    const bottomRight = clampCamera({ centerX: 1e9, centerY: 1e9, scale: 1 }, screen, world)
    expect(bottomRight).toEqual({ centerX: 32768 - 640, centerY: 16384 - 360, scale: 1 })
  })

  it('centers an axis on which the world is smaller than the screen', () => {
    // 1024 x 768 screen at fit scale: the world fills the width and is letterboxed vertically.
    const tall = { width: 1024, height: 768 }
    const scale = fitScale(world, tall)
    const clamped = clampCamera({ centerX: 123, centerY: 99999, scale }, tall, world)
    expect(clamped.centerX).toBe(world.width / 2)
    expect(clamped.centerY).toBe(world.height / 2)
  })
})
