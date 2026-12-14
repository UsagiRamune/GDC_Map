import { mapStore } from '../data/mapStore.ts'
import { useMapStore } from '../data/useMapStore.ts'
import { getEngine } from '../engine/engineHandle.ts'

export function Toolbar() {
  const showDebug = useMapStore((state) => state.showDebug)

  return (
    <header className="toolbar">
      <span className="toolbar-title">GDC Map</span>
      <div className="toolbar-spacer" />
      <label className="toolbar-check" title="Show FPS, LOD, chunk counters and camera position (` or F3)">
        <input
          type="checkbox"
          checked={showDebug}
          onChange={(event) => mapStore.getState().setShowDebug(event.target.checked)}
        />
        Debug
      </label>
      <button type="button" onClick={() => getEngine()?.fitWorld()} title="Zoom to fit the whole world (F)">
        Fit world
      </button>
    </header>
  )
}
