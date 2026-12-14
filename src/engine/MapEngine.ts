import { Viewport } from 'pixi-viewport'
import { Application, Graphics } from 'pixi.js'
import type { Camera } from '../lib/coords.ts'
import { clampCamera, fitScale } from '../lib/coords.ts'
import { clamp } from '../lib/math.ts'
import type { Rect, Size } from '../types/geometry.ts'
import type { TerrainParams } from '../types/terrain.ts'
import type { WorldSize } from '../types/world.ts'
import type { ChunkStats } from './ChunkManager.ts'
import { ChunkManager } from './ChunkManager.ts'
import { DebugOverlay } from './DebugOverlay.ts'
import { KeyboardNav } from './KeyboardNav.ts'
import { TerrainWorkerPool } from './TerrainWorkerPool.ts'

/** Deepest zoom: LOD 0 texels shown at 4 screen pixels each. */
const MAX_SCALE = 4
/** Keyboard pan speed in screen pixels per second (Shift multiplies it). */
const KEY_PAN_SPEED = 900
/** Keyboard zoom speed in doublings per second. */
const KEY_ZOOM_SPEED = 1.6
const KEY_FAST_MULTIPLIER = 2.5
const FLY_DURATION_MS = 450

const BACKGROUND_COLOR = 0x0e1116
const OCEAN_COLOR = 0x1d3f63

/** The part of the terrain parameters the user controls; the world size is fixed per engine. */
export type TerrainSettings = Pick<TerrainParams, 'seed' | 'seaLevel'>

export interface MapEngineOptions {
  world: WorldSize
  terrain: TerrainSettings
}

/**
 * Owns the Pixi application, the camera and the terrain. React never touches Pixi directly: it
 * creates one engine per canvas host element and talks to it through the public methods below.
 */
export class MapEngine {
  static async create(host: HTMLElement, options: MapEngineOptions): Promise<MapEngine> {
    const app = new Application()
    await app.init({
      background: BACKGROUND_COLOR,
      antialias: false,
      autoDensity: true,
      resolution: window.devicePixelRatio || 1,
      preference: 'webgl',
      powerPreference: 'high-performance',
      width: Math.max(1, host.clientWidth),
      height: Math.max(1, host.clientHeight),
    })
    return new MapEngine(host, app, options)
  }

  private readonly host: HTMLElement
  private readonly app: Application
  private readonly viewport: Viewport
  private readonly world: WorldSize
  private readonly keyboard: KeyboardNav
  private readonly resizeObserver: ResizeObserver
  private readonly pool: TerrainWorkerPool
  private readonly chunks: ChunkManager
  private readonly debug: DebugOverlay
  private screen: Size
  private minScale = 0
  private hasFitted = false
  private destroyed = false

  private constructor(host: HTMLElement, app: Application, options: MapEngineOptions) {
    this.host = host
    this.app = app
    this.world = options.world
    this.screen = { width: app.screen.width, height: app.screen.height }

    app.canvas.classList.add('map-canvas-surface')
    host.appendChild(app.canvas)

    this.viewport = new Viewport({
      screenWidth: this.screen.width,
      screenHeight: this.screen.height,
      worldWidth: this.world.width,
      worldHeight: this.world.height,
      events: app.renderer.events,
      ticker: app.ticker,
      // Non-passive so the wheel never scrolls/zooms the page itself (incl. trackpad pinch).
      passiveWheel: false,
    })
    app.stage.addChild(this.viewport)

    this.viewport
      .drag({ wheel: false })
      .pinch()
      .wheel({ percent: 0.1, smooth: 4, trackpadPinch: true, trackpadPinchSpeed: 2.5 })
      .decelerate({ friction: 0.92 })
      .clamp({ direction: 'all', underflow: 'center' })
    this.updateZoomLimits()

    // Ocean-coloured backdrop the size of the world, shown until the first chunk has loaded.
    const backdrop = new Graphics().rect(0, 0, this.world.width, this.world.height).fill(OCEAN_COLOR)
    backdrop.label = 'world-backdrop'
    this.viewport.addChild(backdrop)

    this.pool = new TerrainWorkerPool()
    this.chunks = new ChunkManager({
      world: this.world,
      pool: this.pool,
      params: this.terrainParams(options.terrain),
    })
    this.viewport.addChild(this.chunks.container)

    this.debug = new DebugOverlay(host, () => ({
      camera: this.getCamera(),
      view: this.getViewBounds(),
      resolution: this.app.renderer.resolution,
      chunks: this.chunks.getStats(),
    }))

    this.keyboard = new KeyboardNav(() => this.fitWorld())
    // Added after the viewport registered its own ticker callback, so each frame runs
    // viewport input → this → render, and chunks are chosen for the camera about to be drawn.
    app.ticker.add(this.onTick)

    this.resizeObserver = new ResizeObserver(() => this.handleResize())
    this.resizeObserver.observe(host)
    this.handleResize()
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.resizeObserver.disconnect()
    this.keyboard.destroy()
    this.app.ticker.remove(this.onTick)
    this.debug.destroy()
    this.pool.destroy()
    this.chunks.destroy()
    // The viewport unhooks itself from the ticker when destroyed, so it has to go first:
    // app.destroy() tears the ticker down before the stage, and removing a listener from a
    // destroyed ticker throws.
    this.viewport.destroy({ children: true })
    this.app.destroy({ removeView: true }, { children: true, texture: true })
  }

  // ───────────────────────────── public API ─────────────────────────────

  /** Zoom out so the whole world is visible, centered (letterboxed if the aspect differs). */
  fitWorld(animate = true): void {
    this.flyTo(this.world.width / 2, this.world.height / 2, this.minScale, animate)
  }

  /** Move the camera so world point (x, y) is at the screen center, optionally changing zoom. */
  flyTo(x: number, y: number, scale?: number, animate = true): void {
    const target = clampCamera(
      { centerX: x, centerY: y, scale: clamp(scale ?? this.viewport.scaled, this.minScale, MAX_SCALE) },
      this.screen,
      this.world,
    )
    // Stop any drag momentum / wheel smoothing so they don't fight the move.
    this.viewport.plugins.reset()
    if (animate) {
      this.viewport.animate({
        position: { x: target.centerX, y: target.centerY },
        scale: target.scale,
        time: FLY_DURATION_MS,
        ease: 'easeInOutSine',
        removeOnInterrupt: true,
      })
    } else {
      this.viewport.plugins.remove('animate')
      this.applyCamera(target)
    }
  }

  /** World rectangle currently visible on screen (may extend past the world when letterboxed). */
  getViewBounds(): Rect {
    const bounds = this.viewport.getVisibleBounds()
    return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }
  }

  /** Current camera in world coordinates. */
  getCamera(): Camera {
    const center = this.viewport.center
    return { centerX: center.x, centerY: center.y, scale: this.viewport.scaled }
  }

  /**
   * Regenerate the terrain from a new seed and/or sea level. What is on screen stays visible and
   * cross-fades into the new terrain as chunks arrive.
   */
  setTerrain(settings: TerrainSettings): void {
    this.chunks.setParams(this.terrainParams(settings))
  }

  /** Show or hide the debug overlay (FPS, LOD, chunk counters, camera position). */
  setDebugVisible(visible: boolean): void {
    this.debug.setVisible(visible)
  }

  /** Live chunk/LOD counters (the same object every call; read it, don't keep it). */
  getChunkStats(): Readonly<ChunkStats> {
    return this.chunks.getStats()
  }

  // ───────────────────────────── internals ─────────────────────────────

  private terrainParams(settings: TerrainSettings): TerrainParams {
    return {
      seed: settings.seed,
      seaLevel: settings.seaLevel,
      worldWidth: this.world.width,
      worldHeight: this.world.height,
    }
  }

  private applyCamera(camera: Camera): void {
    this.viewport.setZoom(camera.scale, true)
    this.viewport.moveCenter(camera.centerX, camera.centerY)
  }

  private updateZoomLimits(): void {
    this.minScale = Math.min(fitScale(this.world, this.screen), MAX_SCALE)
    this.viewport.clampZoom({ minScale: this.minScale, maxScale: MAX_SCALE })
  }

  private handleResize(): void {
    if (this.destroyed) return
    const width = this.host.clientWidth
    const height = this.host.clientHeight
    if (width === 0 || height === 0) return

    const camera = this.getCamera()
    const wasFitted = !this.hasFitted || camera.scale <= this.minScale * 1.0001

    this.screen = { width, height }
    this.app.renderer.resize(width, height)
    this.viewport.resize(width, height, this.world.width, this.world.height)
    this.updateZoomLimits()

    if (wasFitted) {
      // Stay fitted while the window is resized (and do the initial fit on first layout).
      this.hasFitted = true
      this.fitWorld(false)
    } else {
      const scale = clamp(camera.scale, this.minScale, MAX_SCALE)
      this.applyCamera(clampCamera({ ...camera, scale }, this.screen, this.world))
    }
    // Resizing clears the canvas; draw right away so it never shows an empty frame.
    this.updateChunks(0)
    this.app.render()
  }

  private readonly onTick = (): void => {
    const deltaMs = this.app.ticker.deltaMS
    if (this.keyboard.active) this.applyKeyboard(deltaMs / 1000)
    this.updateChunks(deltaMs)
    // elapsedMS is the real time between frames (deltaMS is capped and speed-scaled).
    this.debug.frame(this.app.ticker.elapsedMS)
  }

  private updateChunks(deltaMs: number): void {
    this.chunks.update(this.getViewBounds(), this.viewport.scaled * this.app.renderer.resolution, deltaMs)
  }

  private applyKeyboard(dt: number): void {
    const input = this.keyboard.read()
    if (input.panX === 0 && input.panY === 0 && input.zoom === 0) return

    const speed = input.fast ? KEY_FAST_MULTIPLIER : 1
    const camera = this.getCamera()
    const scale = clamp(
      camera.scale * 2 ** (input.zoom * KEY_ZOOM_SPEED * speed * dt),
      this.minScale,
      MAX_SCALE,
    )
    // Normalise diagonals so they are not faster than straight moves.
    const length = Math.hypot(input.panX, input.panY) || 1
    const step = (KEY_PAN_SPEED * speed * dt) / scale / length

    this.viewport.plugins.remove('animate')
    this.applyCamera(
      clampCamera(
        { centerX: camera.centerX + input.panX * step, centerY: camera.centerY + input.panY * step, scale },
        this.screen,
        this.world,
      ),
    )
  }
}
