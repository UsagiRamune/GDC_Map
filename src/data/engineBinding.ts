import type { MapEngine } from '../engine/MapEngine.ts'
import { mapStore } from './mapStore.ts'

/**
 * Keep an engine in sync with the store: the current state is applied right away and every later
 * store change becomes an engine API call. Returns the function that stops the syncing. This is
 * the only place that knows about both sides.
 */
export function bindEngineToStore(engine: MapEngine): () => void {
  const initial = mapStore.getState()
  engine.setDebugVisible(initial.showDebug)

  return mapStore.subscribe((state, previous) => {
    if (state.seed !== previous.seed || state.seaLevel !== previous.seaLevel) {
      engine.setTerrain({ seed: state.seed, seaLevel: state.seaLevel })
    }
    if (state.showDebug !== previous.showDebug) engine.setDebugVisible(state.showDebug)
  })
}
