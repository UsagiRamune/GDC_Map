import type { Rect, Size, Vec2 } from '../types/geometry.ts'
import { clamp } from './math.ts'

/**
 * A 2D camera over the world. `centerX/centerY` is the world point shown at the middle of the screen
 * and `scale` is screen pixels per world unit (so `scale = 1` shows LOD 0 at 1:1).
 */
export interface Camera {
  centerX: number
  centerY: number
  scale: number
}

export function worldToScreen(camera: Camera, screen: Size, world: Vec2): Vec2 {
  return {
    x: (world.x - camera.centerX) * camera.scale + screen.width / 2,
    y: (world.y - camera.centerY) * camera.scale + screen.height / 2,
  }
}

export function screenToWorld(camera: Camera, screen: Size, point: Vec2): Vec2 {
  return {
    x: (point.x - screen.width / 2) / camera.scale + camera.centerX,
    y: (point.y - screen.height / 2) / camera.scale + camera.centerY,
  }
}

/** The world rectangle visible on screen. It may extend past the world when zoomed far out. */
export function viewBounds(camera: Camera, screen: Size): Rect {
  const width = screen.width / camera.scale
  const height = screen.height / camera.scale
  return { x: camera.centerX - width / 2, y: camera.centerY - height / 2, width, height }
}

/**
 * The largest scale at which the whole world is visible (letterboxed on the other axis when the
 * aspect ratios differ).
 */
export function fitScale(world: Size, screen: Size): number {
  return Math.min(screen.width / world.width, screen.height / world.height)
}

/** Change the zoom while keeping the world point under the screen point `anchor` fixed. */
export function zoomAt(camera: Camera, screen: Size, anchor: Vec2, newScale: number): Camera {
  const pinned = screenToWorld(camera, screen, anchor)
  return {
    centerX: pinned.x - (anchor.x - screen.width / 2) / newScale,
    centerY: pinned.y - (anchor.y - screen.height / 2) / newScale,
    scale: newScale,
  }
}

/**
 * Keep the view inside the world. On an axis where the world is smaller than the screen it is
 * centered instead (that is the letterbox case).
 */
export function clampCamera(camera: Camera, screen: Size, world: Size): Camera {
  const halfW = screen.width / camera.scale / 2
  const halfH = screen.height / camera.scale / 2
  return {
    centerX: halfW * 2 >= world.width ? world.width / 2 : clamp(camera.centerX, halfW, world.width - halfW),
    centerY: halfH * 2 >= world.height ? world.height / 2 : clamp(camera.centerY, halfH, world.height - halfH),
    scale: camera.scale,
  }
}
