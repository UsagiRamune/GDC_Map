/**
 * Tracks which navigation keys are held. Uses `KeyboardEvent.code` (physical keys) so WASD works
 * no matter which keyboard layout is active (e.g. Thai).
 */
const PAN_KEYS: Readonly<Record<string, readonly [number, number]>> = {
  KeyW: [0, -1],
  ArrowUp: [0, -1],
  KeyS: [0, 1],
  ArrowDown: [0, 1],
  KeyA: [-1, 0],
  ArrowLeft: [-1, 0],
  KeyD: [1, 0],
  ArrowRight: [1, 0],
}

const ZOOM_KEYS: Readonly<Record<string, number>> = {
  Equal: 1,
  NumpadAdd: 1,
  KeyE: 1,
  Minus: -1,
  NumpadSubtract: -1,
  KeyQ: -1,
}

const FIT_KEYS: ReadonlySet<string> = new Set(['Digit0', 'Numpad0', 'Home', 'KeyF'])

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true
  // Sliders, checkboxes and buttons don't take text, so WASD still pans while one has focus.
  // Arrow keys are left to the control (handled in onKeyDown).
  return target instanceof HTMLInputElement && !['range', 'checkbox', 'radio', 'button'].includes(target.type)
}

function isArrowKeyOnControl(event: KeyboardEvent): boolean {
  return event.code.startsWith('Arrow') && event.target instanceof HTMLInputElement
}

export interface NavInput {
  /** Pan direction, each component in [-1, 1]. */
  panX: number
  panY: number
  /** +1 zoom in, -1 zoom out, 0 none. */
  zoom: number
  /** True while a Shift key is held (move faster). */
  fast: boolean
}

export class KeyboardNav {
  private readonly held = new Set<string>()
  private readonly onFit: () => void

  constructor(onFit: () => void) {
    this.onFit = onFit
    window.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('keyup', this.onKeyUp)
    window.addEventListener('blur', this.onBlur)
  }

  destroy(): void {
    window.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('keyup', this.onKeyUp)
    window.removeEventListener('blur', this.onBlur)
    this.held.clear()
  }

  /** True when any navigation key is down (so the caller can skip work when idle). */
  get active(): boolean {
    return this.held.size > 0
  }

  read(): NavInput {
    let panX = 0
    let panY = 0
    let zoom = 0
    for (const code of this.held) {
      const pan = PAN_KEYS[code]
      if (pan) {
        panX += pan[0]
        panY += pan[1]
      }
      zoom += ZOOM_KEYS[code] ?? 0
    }
    return {
      panX: Math.sign(panX),
      panY: Math.sign(panY),
      zoom: Math.sign(zoom),
      fast: this.shift,
    }
  }

  private shift = false

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    this.shift = event.shiftKey
    if (event.ctrlKey || event.metaKey || event.altKey) return
    if (isTypingTarget(event.target) || isArrowKeyOnControl(event)) return

    if (event.code in PAN_KEYS || event.code in ZOOM_KEYS) {
      this.held.add(event.code)
      event.preventDefault()
    } else if (FIT_KEYS.has(event.code) && !event.repeat) {
      this.onFit()
      event.preventDefault()
    }
  }

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.shift = event.shiftKey
    this.held.delete(event.code)
  }

  private readonly onBlur = (): void => {
    this.held.clear()
    this.shift = false
  }
}
