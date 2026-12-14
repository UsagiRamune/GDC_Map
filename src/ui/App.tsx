import { MapCanvas } from './MapCanvas.tsx'
import { Toolbar } from './Toolbar.tsx'
import { useGlobalShortcuts } from './useGlobalShortcuts.ts'

export function App() {
  useGlobalShortcuts()
  return (
    <div className="app">
      <Toolbar />
      <main className="app-stage">
        <MapCanvas />
      </main>
    </div>
  )
}
