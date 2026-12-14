import { getEngine } from '../engine/engineHandle.ts'

export function Toolbar() {
  return (
    <header className="toolbar">
      <span className="toolbar-title">GDC Map</span>
      <div className="toolbar-spacer" />
      <button type="button" onClick={() => getEngine()?.fitWorld()} title="Zoom to fit the whole world (F)">
        Fit world
      </button>
    </header>
  )
}
