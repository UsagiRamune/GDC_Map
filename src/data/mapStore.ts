import { createStore } from 'zustand/vanilla'
import type { WorldSize } from '../types/world.ts'
import { DEFAULT_WORLD_SIZE } from '../types/world.ts'

/**
 * Document + view settings for the open map. This is the vanilla (React-free) store so non-React
 * code can subscribe to it; React components read it through `useMapStore`.
 *
 * Nothing per-frame lives here (no camera position, no FPS) — see CLAUDE.md.
 */
export interface MapState {
  world: WorldSize
  showDebug: boolean

  setShowDebug: (show: boolean) => void
  toggleDebug: () => void
}

export const mapStore = createStore<MapState>()((set) => ({
  world: DEFAULT_WORLD_SIZE,
  showDebug: false,

  setShowDebug: (show) => set({ showDebug: show }),
  toggleDebug: () => set((state) => ({ showDebug: !state.showDebug })),
}))
