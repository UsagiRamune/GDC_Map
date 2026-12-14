import type { MapEngine } from '../engine/MapEngine.ts'
import { mapStore } from './mapStore.ts'

/**
 * Keep an engine in sync with the store: store changes become engine API calls. Returns the
 * function that stops the syncing. This is the only place that knows about both sides.
 */
export function bindEngineToStore(engine: MapEngine): () => void {
  return mapStore.subscribe((state, previous) => {
    if (state.seed !== previous.seed || state.seaLevel !== previous.seaLevel) {
      engine.setTerrain({ seed: state.seed, seaLevel: state.seaLevel })
    }
  })
}
