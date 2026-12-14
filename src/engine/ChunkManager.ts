import type { Texture } from 'pixi.js'
import { Container, Sprite } from 'pixi.js'
import type { ChunkCover } from '../lib/chunkCoverage.ts'
import { selectChunksToDraw } from '../lib/chunkCoverage.ts'
import {
  chunkBounds,
  chunkKey,
  chunkRangeInRect,
  chunksInRange,
  lodForScale,
  maxLod,
  rangeContains,
} from '../lib/chunks.ts'
import { LruCache } from '../lib/lru.ts'
import type { Rect } from '../types/geometry.ts'
import type { ChunkCoord, ChunkResult, TerrainParams } from '../types/terrain.ts'
import type { WorldSize } from '../types/world.ts'
import { createChunkTexture, destroyChunkTexture } from './chunkTexture.ts'
import type { TerrainWorkerPool } from './TerrainWorkerPool.ts'

/** SPEC §5: start at ~256 textures (≈1 MB of GPU memory each). */
const DEFAULT_CACHE_SIZE = 256
/** Chunks requested beyond the visible ones, on every side, so panning rarely outruns loading. */
const PRELOAD_MARGIN = 1
/**
 * Besides the target level, the view is also requested this many levels coarser (first, since it
 * is only a chunk or two). After a long jump it replaces the very blurry root chunk almost
 * immediately while the sharp chunks generate.
 */
const PREVIEW_LOD_STEP = 3
/** New chunks fade in over their fallback instead of popping. */
const FADE_MS = 140
/** Texture uploads happen on the main thread; cap them per frame to keep frames short. */
const MAX_UPLOADS_PER_FRAME = 4
const RETRY_DELAY_MS = 2000

interface ChunkVisual {
  sprite: Sprite
  texture: Texture
}

interface ChunkEntry {
  coord: ChunkCoord
  key: string
  /** Params version `current` was generated from. Older than the manager's version = stale. */
  version: number
  current: ChunkVisual
  /** The stale image being replaced; stays underneath until `current` has faded in. */
  previous: ChunkVisual | null
  /** Opacity of `current`, 0 → 1. */
  fade: number
  /** Never evicted (the root chunk: the fallback of last resort). */
  pinned: boolean
  /** Last frame this entry was drawn. */
  shownFrame: number
}

interface Job {
  coord: ChunkCoord
  key: string
  version: number
  running: boolean
  priority: number
}

interface Arrival {
  job: Job
  result: ChunkResult
}

export interface ChunkStats {
  /** Level currently being displayed/requested. */
  lod: number
  maxLod: number
  /** Chunks of the target level that intersect the view… */
  inView: number
  /** …and how many of those are up to date and fully faded in. */
  ready: number
  /** Sprites drawn this frame, fallbacks included. */
  drawn: number
  queued: number
  running: number
  cached: number
  cacheCapacity: number
  workers: number
  /** Worker time for the most recent chunk and a running average, in ms. */
  lastGenMs: number
  avgGenMs: number
  /** Chunks generated since the engine started. */
  generated: number
}

export interface ChunkManagerOptions {
  world: WorldSize
  pool: TerrainWorkerPool
  params: TerrainParams
  cacheSize?: number
}

/**
 * Keeps the terrain on screen: picks the LOD for the current zoom, asks the worker pool for the
 * chunks in view (nearest first), caches their textures in an LRU, and draws coarser or finer
 * cached chunks wherever the wanted ones are not ready so there are never holes.
 */
export class ChunkManager {
  /** Add this to the scene. One child container per level, coarsest first so finer draws on top. */
  readonly container = new Container()

  private readonly world: WorldSize
  private readonly pool: TerrainWorkerPool
  private readonly topLod: number
  private readonly layers: Container[] = []
  private readonly cache: LruCache<string, ChunkEntry>
  private readonly jobs = new Map<string, Job>()
  private readonly arrivals: Arrival[] = []
  private readonly retryAfter = new Map<string, number>()

  private params: TerrainParams
  private version = 1
  private frame = 0
  private destroyed = false
  private readonly stats: ChunkStats

  constructor(options: ChunkManagerOptions) {
    this.world = options.world
    this.pool = options.pool
    this.params = options.params
    this.topLod = maxLod(this.world)
    this.container.label = 'terrain'

    for (let lod = this.topLod; lod >= 0; lod--) {
      const layer = new Container()
      layer.label = `terrain-lod-${lod}`
      this.layers[lod] = layer
      this.container.addChild(layer)
    }

    this.cache = new LruCache<string, ChunkEntry>({
      capacity: options.cacheSize ?? DEFAULT_CACHE_SIZE,
      // Never drop the root or anything drawn in this or the previous frame.
      canEvict: (_key, entry) => !entry.pinned && entry.shownFrame < this.frame - 1,
      onEvict: (_key, entry) => this.destroyEntry(entry),
    })

    this.stats = {
      lod: this.topLod,
      maxLod: this.topLod,
      inView: 0,
      ready: 0,
      drawn: 0,
      queued: 0,
      running: 0,
      cached: 0,
      cacheCapacity: this.cache.capacity,
      workers: this.pool.size,
      lastGenMs: 0,
      avgGenMs: 0,
      generated: 0,
    }
  }

  destroy(): void {
    this.destroyed = true
    this.jobs.clear()
    for (const arrival of this.arrivals) arrival.result.bitmap.close()
    this.arrivals.length = 0
    this.cache.clear()
    this.container.destroy({ children: true })
  }

  /**
   * Switch to new generation parameters. Chunks already on screen stay there (as stale fallbacks)
   * until their replacements arrive, so the map never blanks while it regenerates.
   */
  setParams(params: TerrainParams): void {
    const differentWorld =
      params.seed !== this.params.seed ||
      params.worldWidth !== this.params.worldWidth ||
      params.worldHeight !== this.params.worldHeight
    this.params = params
    this.version++
    this.retryAfter.clear()

    if (differentWorld) {
      // Off-screen chunks of the old world must not flash up later as "fallbacks" for the new one.
      // What is on screen right now stays and cross-fades into the new world.
      const offScreen = [...this.cache.values()].filter((entry) => entry.shownFrame < this.frame)
      for (const entry of offScreen) this.cache.delete(entry.key)
    }
  }

  getStats(): Readonly<ChunkStats> {
    return this.stats
  }

  /**
   * Call once per frame.
   * @param view world rectangle visible on screen
   * @param pixelsPerUnit device pixels per world unit (viewport scale × renderer resolution)
   * @param deltaMs time since the previous frame
   */
  update(view: Rect, pixelsPerUnit: number, deltaMs: number): void {
    if (this.destroyed) return
    this.frame++
    this.acceptArrivals()

    const lod = lodForScale(pixelsPerUnit, this.topLod)
    const viewRange = chunkRangeInRect(this.world, view, lod)
    const inView = chunksInRange(viewRange)

    // ── what to draw ──
    for (const coord of selectChunksToDraw(this.world, inView, this.coverOf)) {
      // get() also marks the entry as recently used, which is what keeps it in the LRU.
      const entry = this.cache.get(chunkKey(coord))
      if (entry) entry.shownFrame = this.frame
    }
    let drawn = 0
    for (const entry of this.cache.values()) {
      if (entry.shownFrame === this.frame) {
        this.advanceFade(entry, deltaMs)
        drawn += entry.previous ? 2 : 1
      } else {
        // Off screen: nothing to cross-fade with, so it is simply ready for when it comes back.
        this.finishFade(entry)
      }
      this.setVisible(entry, entry.shownFrame === this.frame)
    }

    // ── what to generate ──
    const centerX = view.x + view.width / 2
    const centerY = view.y + view.height / 2
    const wanted = new Map<string, Job>()
    const want = (coord: ChunkCoord, priorityBase: number): void => {
      const key = chunkKey(coord)
      if (wanted.has(key) || this.isFresh(key)) return
      const bounds = chunkBounds(coord)
      // Distance from the view center in chunk sizes: nearest chunks generate first.
      const distance =
        Math.hypot(bounds.x + bounds.width / 2 - centerX, bounds.y + bounds.height / 2 - centerY) / bounds.width
      wanted.set(key, { coord, key, version: this.version, running: false, priority: priorityBase + distance })
    }

    want({ lod: this.topLod, cx: 0, cy: 0 }, -2000)
    const previewLod = Math.min(this.topLod, lod + PREVIEW_LOD_STEP)
    if (previewLod > lod) {
      for (const coord of chunksInRange(chunkRangeInRect(this.world, view, previewLod))) want(coord, -1000)
    }
    let ready = 0
    for (const coord of inView) {
      want(coord, 0)
      if (this.coverOf(coord) === 'opaque' && this.isFresh(chunkKey(coord))) ready++
    }
    for (const coord of chunksInRange(chunkRangeInRect(this.world, view, lod, PRELOAD_MARGIN))) {
      if (!rangeContains(viewRange, coord)) want(coord, 1000)
    }
    this.schedule(wanted)

    // ── stats ──
    let running = 0
    for (const job of this.jobs.values()) if (job.running) running++
    this.stats.lod = lod
    this.stats.inView = inView.length
    this.stats.ready = ready
    this.stats.drawn = drawn
    this.stats.running = running
    this.stats.queued = this.jobs.size - running
    this.stats.cached = this.cache.size
  }

  // ───────────────────────────── drawing ─────────────────────────────

  private readonly coverOf = (coord: ChunkCoord): ChunkCover => {
    const entry = this.cache.peek(chunkKey(coord))
    if (!entry) return 'none'
    // A stale image underneath makes the pair opaque even while the new one fades in.
    return entry.fade >= 1 || entry.previous ? 'opaque' : 'translucent'
  }

  private isFresh(key: string): boolean {
    return this.cache.peek(key)?.version === this.version
  }

  private advanceFade(entry: ChunkEntry, deltaMs: number): void {
    if (entry.fade >= 1) return
    entry.fade = Math.min(1, entry.fade + deltaMs / FADE_MS)
    entry.current.sprite.alpha = entry.fade
    if (entry.fade >= 1) this.finishFade(entry)
  }

  private finishFade(entry: ChunkEntry): void {
    entry.fade = 1
    entry.current.sprite.alpha = 1
    if (entry.previous) {
      this.destroyVisual(entry.previous)
      entry.previous = null
    }
  }

  private setVisible(entry: ChunkEntry, visible: boolean): void {
    entry.current.sprite.visible = visible
    if (entry.previous) entry.previous.sprite.visible = visible
  }

  private createVisual(coord: ChunkCoord, bitmap: ImageBitmap): ChunkVisual {
    const texture = createChunkTexture(bitmap, coord, this.world)
    const sprite = new Sprite(texture)
    const bounds = chunkBounds(coord)
    sprite.position.set(bounds.x, bounds.y)
    sprite.scale.set(2 ** coord.lod)
    sprite.visible = false
    // Added last = drawn above an older image of the same chunk in the same layer.
    this.layers[coord.lod]?.addChild(sprite)
    return { sprite, texture }
  }

  private destroyVisual(visual: ChunkVisual): void {
    visual.sprite.destroy()
    destroyChunkTexture(visual.texture)
  }

  private destroyEntry(entry: ChunkEntry): void {
    this.destroyVisual(entry.current)
    if (entry.previous) this.destroyVisual(entry.previous)
    entry.previous = null
  }

  // ───────────────────────────── loading ─────────────────────────────

  /** Turn finished worker results into sprites, a few per frame. */
  private acceptArrivals(): void {
    for (let i = 0; i < MAX_UPLOADS_PER_FRAME; i++) {
      const arrival = this.arrivals.shift()
      if (!arrival) return
      const { job, result } = arrival
      if (job.version !== this.version) {
        // Generated from parameters that have changed since; it would be wrong on arrival.
        result.bitmap.close()
        i--
        continue
      }

      const visual = this.createVisual(job.coord, result.bitmap)
      const existing = this.cache.peek(job.key)
      if (existing) {
        if (existing.previous) this.destroyVisual(existing.previous)
        existing.current.sprite.alpha = 1
        existing.previous = existing.current
        existing.current = visual
        existing.version = job.version
        existing.fade = 0
        visual.sprite.alpha = 0
      } else {
        visual.sprite.alpha = 0
        this.cache.set(job.key, {
          coord: job.coord,
          key: job.key,
          version: job.version,
          current: visual,
          previous: null,
          fade: 0,
          pinned: job.coord.lod === this.topLod,
          shownFrame: 0,
        })
      }
    }
  }

  /** Reconcile the job list with what is wanted now, then hand work to idle workers. */
  private schedule(wanted: Map<string, Job>): void {
    const now = performance.now()

    for (const [id, job] of this.jobs) {
      if (job.running) continue
      const still = job.version === this.version ? wanted.get(job.key) : undefined
      if (still) job.priority = still.priority
      else this.jobs.delete(id)
    }
    for (const job of wanted.values()) {
      const id = `${job.version}:${job.key}`
      if (this.jobs.has(id)) continue
      const retryAt = this.retryAfter.get(id)
      if (retryAt !== undefined && retryAt > now) continue
      this.jobs.set(id, job)
    }

    while (this.pool.idleCount > 0) {
      let next: Job | null = null
      for (const job of this.jobs.values()) {
        if (!job.running && (!next || job.priority < next.priority)) next = job
      }
      if (!next) break
      this.start(next)
    }
  }

  private start(job: Job): void {
    const id = `${job.version}:${job.key}`
    job.running = true
    this.pool.run({ ...job.coord, params: this.params }).then(
      (result) => {
        this.jobs.delete(id)
        if (this.destroyed) {
          result.bitmap.close()
          return
        }
        this.stats.generated++
        this.stats.lastGenMs = result.genMs
        this.stats.avgGenMs += (result.genMs - this.stats.avgGenMs) / Math.min(this.stats.generated, 30)
        this.arrivals.push({ job, result })
      },
      (cause: unknown) => {
        this.jobs.delete(id)
        if (this.destroyed) return
        console.error(`Chunk ${job.key} failed to generate; retrying in ${RETRY_DELAY_MS} ms`, cause)
        this.retryAfter.set(id, performance.now() + RETRY_DELAY_MS)
      },
    )
  }
}
