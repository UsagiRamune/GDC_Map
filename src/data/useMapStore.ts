import { useStore } from 'zustand'
import type { MapState } from './mapStore.ts'
import { mapStore } from './mapStore.ts'

/** React binding for `mapStore`. Always pass a selector so components re-render only when needed. */
export function useMapStore<T>(selector: (state: MapState) => T): T {
  return useStore(mapStore, selector)
}
