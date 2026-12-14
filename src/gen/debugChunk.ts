import type { ChunkCoord } from '../types/terrain.ts'
import { CHUNK_GUTTER, CHUNK_SIZE, CHUNK_TEXTURE_SIZE } from '../types/world.ts'

/** One base colour per LOD so it is obvious on screen which level a chunk came from. */
const LOD_COLORS: readonly (readonly [number, number, number])[] = [
  [214, 69, 65],
  [230, 145, 56],
  [222, 205, 80],
  [106, 168, 79],
  [69, 150, 190],
  [103, 99, 190],
  [166, 90, 170],
  [120, 120, 120],
]

const CELL = 64

/**
 * Placeholder chunk image used until real terrain generation lands: a checkerboard tinted by LOD
 * with a dark outline. RGBA, `CHUNK_TEXTURE_SIZE` square (the gutter ring continues the pattern).
 */
export function renderDebugChunk(coord: ChunkCoord): Uint8ClampedArray<ArrayBuffer> {
  const size = CHUNK_TEXTURE_SIZE
  const pixels = new Uint8ClampedArray(size * size * 4)
  const [r, g, b] = LOD_COLORS[coord.lod % LOD_COLORS.length] ?? [120, 120, 120]

  for (let row = 0; row < size; row++) {
    const y = row - CHUNK_GUTTER
    for (let col = 0; col < size; col++) {
      const x = col - CHUNK_GUTTER
      const onEdge = x < 3 || y < 3 || x >= CHUNK_SIZE - 3 || y >= CHUNK_SIZE - 3
      const checker = (Math.floor(x / CELL) + Math.floor(y / CELL) + coord.cx + coord.cy) & 1
      const shade = onEdge ? 0.35 : checker ? 0.85 : 1
      const i = (row * size + col) * 4
      pixels[i] = r * shade
      pixels[i + 1] = g * shade
      pixels[i + 2] = b * shade
      pixels[i + 3] = 255
    }
  }
  return pixels
}
