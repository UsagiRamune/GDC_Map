import type { Camera } from '../lib/coords.ts'
import type { Rect } from '../types/geometry.ts'
import type { ChunkStats } from './ChunkManager.ts'

export interface DebugSnapshot {
  /** Frames per second over the last refresh interval. */
  fps: number
  /** Longest single frame in that interval, in ms. */
  worstFrameMs: number
  camera: Camera
  /** World rectangle on screen. */
  view: Rect
  /** Device pixels per CSS pixel the canvas renders at. */
  resolution: number
  chunks: Readonly<ChunkStats>
}

const int = (value: number): string => Math.round(value).toString()

function zoomPercent(scale: number): string {
  const percent = scale * 100
  return percent >= 100 ? int(percent) : percent.toPrecision(3)
}

/** The text of the debug overlay. Pure, so it can be tested without a canvas. */
export function formatDebugText(snapshot: DebugSnapshot): string {
  const { camera, view, chunks } = snapshot
  const texelPixels = camera.scale * snapshot.resolution * 2 ** chunks.lod
  const pending = chunks.queued + chunks.running
  return [
    `FPS      ${int(snapshot.fps)}   worst frame ${snapshot.worstFrameMs.toFixed(1)} ms`,
    `LOD      ${chunks.lod} (0 = finest, ${chunks.maxLod} = whole world)   1 texel = ${texelPixels.toFixed(2)} px`,
    `Zoom     ${zoomPercent(camera.scale)} %`,
    `Chunks   loaded ${chunks.ready}/${chunks.inView} in view   drawn ${chunks.drawn}`,
    `         pending ${pending} (${chunks.running} running, ${chunks.queued} queued)   cached ${chunks.cached}/${chunks.cacheCapacity}`,
    `Workers  ${chunks.workers}   last ${chunks.lastGenMs.toFixed(0)} ms   avg ${chunks.avgGenMs.toFixed(0)} ms   generated ${chunks.generated}`,
    `Camera   x ${int(camera.centerX)}   y ${int(camera.centerY)}`,
    `View     x ${int(view.x)} … ${int(view.x + view.width)}   y ${int(view.y)} … ${int(view.y + view.height)}`,
  ].join('\n')
}
