import { ImageSource, Rectangle, Texture } from 'pixi.js'
import { chunkTexelsInWorld } from '../lib/chunks.ts'
import type { ChunkCoord } from '../types/terrain.ts'
import type { WorldSize } from '../types/world.ts'
import { CHUNK_GUTTER } from '../types/world.ts'

/**
 * Wrap a worker-produced chunk bitmap in a Pixi texture.
 *
 * The texture frame skips the gutter ring (it stays in the GPU texture so edge texels filter
 * against their real neighbours) and is cropped to the part of the chunk that lies inside the
 * world, which is how chunks overhanging the world edge get clipped (SPEC §5).
 */
export function createChunkTexture(bitmap: ImageBitmap, coord: ChunkCoord, world: WorldSize): Texture {
  const source = new ImageSource({
    resource: bitmap,
    scaleMode: 'linear',
    addressMode: 'clamp-to-edge',
    autoGenerateMipmaps: false,
  })
  const { cols, rows } = chunkTexelsInWorld(world, coord)
  return new Texture({ source, frame: new Rectangle(CHUNK_GUTTER, CHUNK_GUTTER, cols, rows) })
}

/** Free the GPU texture and the bitmap behind it. */
export function destroyChunkTexture(texture: Texture): void {
  const resource: unknown = texture.source.resource
  texture.destroy(true)
  if (resource instanceof ImageBitmap) resource.close()
}
