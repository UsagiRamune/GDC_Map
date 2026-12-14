import type { DebugSnapshot } from './debugText.ts'
import { formatDebugText } from './debugText.ts'

/** How often the text is rewritten. Fast enough to follow, slow enough to read and to cost nothing. */
const REFRESH_MS = 250

export type DebugSource = () => Omit<DebugSnapshot, 'fps' | 'worstFrameMs'>

/**
 * Plain DOM text over the canvas, owned by the engine: per-frame numbers (FPS, camera) never go
 * through React. While hidden it does no work at all.
 */
export class DebugOverlay {
  private readonly element: HTMLPreElement
  private readonly source: DebugSource
  private visible = false
  private frames = 0
  private elapsedMs = 0
  private worstFrameMs = 0

  constructor(host: HTMLElement, source: DebugSource) {
    this.source = source
    this.element = document.createElement('pre')
    this.element.className = 'debug-overlay'
    this.element.hidden = true
    host.appendChild(this.element)
  }

  destroy(): void {
    this.element.remove()
  }

  setVisible(visible: boolean): void {
    if (visible === this.visible) return
    this.visible = visible
    this.element.hidden = !visible
    this.frames = 0
    this.elapsedMs = 0
    this.worstFrameMs = 0
    if (visible) this.write(0, 0)
  }

  /** Call once per rendered frame with the real time since the previous one. */
  frame(frameMs: number): void {
    if (!this.visible) return
    this.frames++
    this.elapsedMs += frameMs
    if (frameMs > this.worstFrameMs) this.worstFrameMs = frameMs
    if (this.elapsedMs < REFRESH_MS) return

    this.write((this.frames * 1000) / this.elapsedMs, this.worstFrameMs)
    this.frames = 0
    this.elapsedMs = 0
    this.worstFrameMs = 0
  }

  private write(fps: number, worstFrameMs: number): void {
    this.element.textContent = formatDebugText({ ...this.source(), fps, worstFrameMs })
  }
}
