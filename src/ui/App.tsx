export function App() {
  return (
    <div className="app">
      <header className="app-toolbar">
        <span className="app-title">GDC Map</span>
        <span className="app-phase">Phase 1 — scaffold</span>
      </header>
      {/* The engine (PixiJS + pixi-viewport) mounts its canvas here in the next step. */}
      <main className="app-stage">
        <p className="app-placeholder">Map canvas goes here.</p>
      </main>
    </div>
  )
}
