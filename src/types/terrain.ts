/**
 * Everything terrain generation depends on. Two chunks generated from equal params (and equal
 * chunk coordinates) are pixel-identical.
 */
export interface TerrainParams {
  /** Non-negative integer seed. */
  seed: number
  /** Height threshold in [0, 1] below which terrain is water. */
  seaLevel: number
  worldWidth: number
  worldHeight: number
}

/**
 * Address of one terrain chunk in the LOD quadtree (SPEC §5). A chunk at level `lod` covers
 * `512 · 2^lod` world units per side; `cx`/`cy` count chunks from the world's top-left corner.
 */
export interface ChunkCoord {
  lod: number
  cx: number
  cy: number
}

export interface ChunkRequest extends ChunkCoord {
  params: TerrainParams
}

export interface ChunkResult {
  /**
   * `CHUNK_TEXTURE_SIZE` square image: the 512² chunk plus a `CHUNK_GUTTER` ring of the
   * neighbouring texels. Transferred from the worker, never copied.
   */
  bitmap: ImageBitmap
  /** Time spent generating in the worker, for the debug overlay. */
  genMs: number
}
