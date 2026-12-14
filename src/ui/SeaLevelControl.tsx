import { useState } from 'react'
import { mapStore } from '../data/mapStore.ts'
import { useMapStore } from '../data/useMapStore.ts'
import { throttle } from '../lib/throttle.ts'

/**
 * Every sea-level change regenerates the chunks on screen, so the store is updated at most this
 * often while the slider is dragged; the trailing call makes sure the final value lands.
 */
const COMMIT_INTERVAL_MS = 150

const commitSeaLevel = throttle((seaLevel: number) => mapStore.getState().setSeaLevel(seaLevel), COMMIT_INTERVAL_MS)

export function SeaLevelControl() {
  const seaLevel = useMapStore((state) => state.seaLevel)
  // The value under the thumb while it is ahead of the (throttled) store; null once they agree.
  const [dragged, setDragged] = useState<number | null>(null)
  if (dragged !== null && dragged === seaLevel) setDragged(null)

  const shown = dragged ?? seaLevel

  return (
    <div className="toolbar-group">
      <label htmlFor="sea-level-input">Sea level</label>
      <input
        id="sea-level-input"
        className="sea-level-input"
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={shown}
        title="Height below which terrain is water"
        onChange={(event) => {
          const value = Number(event.target.value)
          setDragged(value)
          commitSeaLevel(value)
        }}
        // After a mouse drag, hand the arrow keys back to the map.
        onPointerUp={(event) => {
          commitSeaLevel.flush()
          event.currentTarget.blur()
        }}
      />
      <output className="toolbar-value" htmlFor="sea-level-input">
        {shown.toFixed(2)}
      </output>
    </div>
  )
}
