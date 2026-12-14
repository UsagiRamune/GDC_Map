import type { FormEvent } from 'react'
import { useRef, useState } from 'react'
import { mapStore } from '../data/mapStore.ts'
import { useMapStore } from '../data/useMapStore.ts'
import { getEngine } from '../engine/engineHandle.ts'
import { parseSeed } from '../gen/random.ts'
import { randomSeed } from '../lib/randomSeed.ts'

const DIGITS_ONLY = /^\d+$/

/**
 * Seed box + "Regenerate" + "Random". The box takes a number or any text (a name is hashed into a
 * seed, see `parseSeed`), so the same input always gives the same world.
 */
export function SeedControl() {
  const seed = useMapStore((state) => state.seed)
  const [text, setText] = useState(() => String(seed))
  const [shownSeed, setShownSeed] = useState(seed)
  const inputRef = useRef<HTMLInputElement>(null)

  // The seed changed somewhere else (e.g. "Random"): show it, unless the box already means it.
  if (seed !== shownSeed) {
    setShownSeed(seed)
    if (parseSeed(text) !== seed) setText(String(seed))
  }

  const parsed = parseSeed(text)
  const isName = parsed !== null && !DIGITS_ONLY.test(text.trim())

  const regenerate = (event: FormEvent): void => {
    event.preventDefault()
    if (parsed === null) return
    const state = mapStore.getState()
    if (parsed === state.seed) {
      // Same seed: generate it again anyway. The map must come back identical.
      getEngine()?.setTerrain({ seed: state.seed, seaLevel: state.seaLevel })
    } else {
      state.setSeed(parsed)
    }
    // Give the keyboard back to the map (WASD would otherwise type into the box).
    inputRef.current?.blur()
  }

  return (
    <form className="toolbar-group" onSubmit={regenerate}>
      <label htmlFor="seed-input">Seed</label>
      <input
        id="seed-input"
        ref={inputRef}
        className="seed-input"
        type="text"
        value={text}
        spellCheck={false}
        autoComplete="off"
        maxLength={64}
        aria-invalid={parsed === null}
        title="A number, or any word or name. The same seed always gives the same world."
        onChange={(event) => setText(event.target.value)}
      />
      {isName && <span className="toolbar-hint">= {parsed}</span>}
      <button type="submit" disabled={parsed === null} title="Generate the world for this seed (Enter)">
        Regenerate
      </button>
      <button type="button" title="Pick a random seed" onClick={() => mapStore.getState().setSeed(randomSeed())}>
        Random
      </button>
    </form>
  )
}
