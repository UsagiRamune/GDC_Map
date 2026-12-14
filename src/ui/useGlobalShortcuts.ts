import { useEffect } from 'react'
import { mapStore } from '../data/mapStore.ts'
import { isTypingTarget } from '../lib/dom.ts'

/** Physical keys (layout-independent) that toggle the debug overlay. */
const DEBUG_KEYS: ReadonlySet<string> = new Set(['Backquote', 'F3'])

/**
 * App-wide keyboard shortcuts that change store state. Navigation keys (WASD, arrows, zoom, fit)
 * are handled inside the engine, see `engine/KeyboardNav`.
 */
export function useGlobalShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return
      if (isTypingTarget(event.target)) return
      if (DEBUG_KEYS.has(event.code)) {
        mapStore.getState().toggleDebug()
        event.preventDefault()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}
