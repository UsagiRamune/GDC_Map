import { describe, expect, it } from 'vitest'
import type { DebugSnapshot } from './debugText.ts'
import { formatDebugText } from './debugText.ts'

const snapshot: DebugSnapshot = {
  fps: 59.6,
  worstFrameMs: 17.24,
  camera: { centerX: 13500.4, centerY: 5199.7, scale: 0.125 },
  view: { x: 8380.2, y: 2487.9, width: 10240, height: 5424 },
  resolution: 2,
  chunks: {
    lod: 2,
    maxLod: 6,
    inView: 9,
    ready: 7,
    drawn: 12,
    queued: 3,
    running: 2,
    cached: 143,
    cacheCapacity: 256,
    workers: 4,
    lastGenMs: 46.4,
    avgGenMs: 44.2,
    generated: 337,
  },
}

describe('formatDebugText', () => {
  const lines = formatDebugText(snapshot).split('\n')
  const line = (label: string) => lines.find((candidate) => candidate.startsWith(label)) ?? ''

  it('shows the frame rate and the worst frame', () => {
    expect(line('FPS')).toContain('60')
    expect(line('FPS')).toContain('17.2 ms')
  })

  it('shows the LOD and how large its texels are on screen, in device pixels', () => {
    expect(line('LOD')).toContain('LOD      2 ')
    expect(line('LOD')).toContain('6 = whole world')
    expect(line('LOD')).toContain('1 texel = 1.00 px') // 0.125 × 2 × 2²
    expect(line('Zoom')).toContain('12.5 %')
  })

  it('shows chunks loaded, pending and cached', () => {
    const chunks = lines.slice(3, 5).join(' ')
    expect(chunks).toContain('loaded 7/9 in view')
    expect(chunks).toContain('drawn 12')
    expect(chunks).toContain('pending 5 (2 running, 3 queued)')
    expect(chunks).toContain('cached 143/256')
    expect(line('Workers')).toContain('avg 44 ms')
  })

  it('shows the camera position and the visible world rectangle in whole world units', () => {
    expect(line('Camera')).toBe('Camera   x 13500   y 5200')
    expect(line('View')).toBe('View     x 8380 … 18620   y 2488 … 7912')
  })

  it('prints large zoom factors without decimals', () => {
    const zoomed = formatDebugText({ ...snapshot, camera: { ...snapshot.camera, scale: 4 } })
    expect(zoomed).toContain('Zoom     400 %')
  })
})
