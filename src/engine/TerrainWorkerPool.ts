import type { Remote } from 'comlink'
import { releaseProxy, wrap } from 'comlink'
import type { TerrainWorkerApi } from '../gen/terrainWorker.ts'
import { clamp } from '../lib/math.ts'
import type { ChunkRequest, ChunkResult } from '../types/terrain.ts'

const MAX_WORKERS = 4

/** SPEC §9: `hardwareConcurrency - 1`, at least 1, at most 4. */
export function poolSizeFor(hardwareConcurrency: number | undefined): number {
  return clamp((hardwareConcurrency ?? 2) - 1, 1, MAX_WORKERS)
}

interface Slot {
  worker: Worker
  api: Remote<TerrainWorkerApi>
  busy: boolean
}

/**
 * A fixed set of terrain workers. The pool deliberately has no queue: the chunk manager decides
 * what to generate next (priorities change every time the camera moves), and only hands a job over
 * when a worker is idle.
 */
export class TerrainWorkerPool {
  private readonly slots: Slot[] = []
  private destroyed = false

  constructor(size: number = poolSizeFor(navigator.hardwareConcurrency)) {
    for (let i = 0; i < size; i++) {
      const worker = new Worker(new URL('../gen/terrainWorker.ts', import.meta.url), {
        type: 'module',
        name: `terrain-${i}`,
      })
      this.slots.push({ worker, api: wrap<TerrainWorkerApi>(worker), busy: false })
    }
  }

  get size(): number {
    return this.slots.length
  }

  get idleCount(): number {
    let idle = 0
    for (const slot of this.slots) if (!slot.busy) idle++
    return idle
  }

  /**
   * Generate one chunk on an idle worker. Check `idleCount` first: calling this with every worker
   * busy is a bug and rejects. If the pool is destroyed before the job finishes, the promise
   * rejects and any bitmap that still arrives is closed.
   */
  async run(request: ChunkRequest): Promise<ChunkResult> {
    const slot = this.slots.find((candidate) => !candidate.busy)
    if (!slot || this.destroyed) throw new Error('TerrainWorkerPool.run: no idle worker')

    slot.busy = true
    try {
      const result = await slot.api.generateChunk(request)
      if (this.destroyed) {
        result.bitmap.close()
        throw new Error('TerrainWorkerPool destroyed')
      }
      return result
    } finally {
      slot.busy = false
    }
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    for (const slot of this.slots) {
      slot.api[releaseProxy]()
      slot.worker.terminate()
    }
    this.slots.length = 0
  }
}
