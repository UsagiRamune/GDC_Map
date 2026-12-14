import type { MapEngine } from './MapEngine.ts'

declare global {
  interface Window {
    /** Dev-only handle for poking at the engine from the browser console. */
    __gdcEngine?: MapEngine | null
  }
}

/**
 * The one live engine instance, for UI code that needs to call the engine API directly
 * (e.g. a "fit" button). It is null until the canvas has mounted and Pixi has initialised.
 */
let current: MapEngine | null = null

export function getEngine(): MapEngine | null {
  return current
}

export function setEngine(engine: MapEngine | null): void {
  current = engine
  if (import.meta.env.DEV) window.__gdcEngine = engine
}
