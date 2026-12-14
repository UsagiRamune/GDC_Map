import { createStore } from 'zustand/vanilla'
import { clamp } from '../lib/math.ts'
import type { WorldSize } from '../types/world.ts'
import { DEFAULT_WORLD_SIZE } from '../types/world.ts'

export const DEFAULT_SEED = 1
export const DEFAULT_SEA_LEVEL = 0.5

/**
 * Document + view settings for the open map. This is the vanilla (React-free) store so non-React
 * code can subscribe to it; React components read it through `useMapStore`.
 *
 * Nothing per-frame lives here (no camera position, no FPS) — see CLAUDE.md.
 */
export interface MapState {
  world: WorldSize
  /** Terrain seed: a non-negative integer (stored as `maps.seed`). */
  seed: number
  /** Height in [0, 1] below which terrain is water. */
  seaLevel: number
  showDebug: boolean

  setSeed: (seed: number) => void
  setSeaLevel: (seaLevel: number) => void
  setShowDebug: (show: boolean) => void
  toggleDebug: () => void
}

export const mapStore = createStore<MapState>()((set) => ({
  world: DEFAULT_WORLD_SIZE,
  seed: DEFAULT_SEED,
  seaLevel: DEFAULT_SEA_LEVEL,
  showDebug: false,

  setSeed: (seed) => set({ seed }),
  setSeaLevel: (seaLevel) => set({ seaLevel: clamp(seaLevel, 0, 1) }),
  setShowDebug: (show) => set({ showDebug: show }),
  toggleDebug: () => set((state) => ({ showDebug: !state.showDebug })),
}))
