import { MapCanvas } from './MapCanvas.tsx'
import { Toolbar } from './Toolbar.tsx'

export function App() {
  return (
    <div className="app">
      <Toolbar />
      <main className="app-stage">
        <MapCanvas />
      </main>
    </div>
  )
}
