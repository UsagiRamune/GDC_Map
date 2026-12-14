import { useEffect, useRef, useState } from 'react'
import { mapStore } from '../data/mapStore.ts'
import { setEngine } from '../engine/engineHandle.ts'
import { MapEngine } from '../engine/MapEngine.ts'

/**
 * Hosts the engine's canvas. This component renders once and never re-renders per frame: the
 * engine owns everything inside the host element.
 */
export function MapCanvas() {
  const hostRef = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    let disposed = false
    let engine: MapEngine | null = null

    MapEngine.create(host, { world: mapStore.getState().world })
      .then((created) => {
        // React StrictMode mounts effects twice in dev; drop the engine from the discarded mount.
        if (disposed) {
          created.destroy()
          return
        }
        engine = created
        setEngine(created)
      })
      .catch((cause: unknown) => {
        console.error('Failed to start the map engine', cause)
        if (!disposed) setError(cause instanceof Error ? cause.message : String(cause))
      })

    return () => {
      disposed = true
      if (engine) {
        setEngine(null)
        engine.destroy()
      }
    }
  }, [])

  return (
    <div ref={hostRef} className="map-canvas">
      {error !== null && (
        <p className="map-canvas-error">
          Could not start the map renderer (WebGL may be unavailable): {error}
        </p>
      )}
    </div>
  )
}
