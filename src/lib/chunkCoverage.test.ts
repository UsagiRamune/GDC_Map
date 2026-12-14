import { describe, expect, it } from 'vitest'
import type { ChunkCoord } from '../types/terrain.ts'
import type { ChunkCover } from './chunkCoverage.ts'
import { selectChunksToDraw } from './chunkCoverage.ts'
import { chunkKey, chunkRangeInRect, chunksInRange, maxLod, parentChunk } from './chunks.ts'

const world = { width: 32768, height: 16384 }
const ROOT = '6/0/0'

/** Build a `coverOf` from a table of chunk keys; anything not listed is not cached. */
function cache(table: Record<string, ChunkCover>) {
  return (coord: ChunkCoord): ChunkCover => table[chunkKey(coord)] ?? 'none'
}

function keys(chunks: ChunkCoord[]): string[] {
  return chunks.map(chunkKey).sort()
}

describe('selectChunksToDraw', () => {
  const a: ChunkCoord = { lod: 2, cx: 4, cy: 2 }
  const b: ChunkCoord = { lod: 2, cx: 5, cy: 2 }

  it('draws exactly the wanted chunks when they are all ready', () => {
    const drawn = selectChunksToDraw(world, [a, b], cache({ '2/4/2': 'opaque', '2/5/2': 'opaque', [ROOT]: 'opaque' }))
    expect(keys(drawn)).toEqual(['2/4/2', '2/5/2'])
  })

  it('falls back to the nearest cached ancestor for a missing chunk', () => {
    // a's parent 3/2/1 is not cached, its grandparent 4/1/0 is.
    const drawn = selectChunksToDraw(world, [a], cache({ '4/1/0': 'opaque', [ROOT]: 'opaque' }))
    expect(keys(drawn)).toEqual(['4/1/0'])
  })

  it('shares one ancestor between sibling chunks without duplicating it', () => {
    const drawn = selectChunksToDraw(world, [a, b], cache({ '3/2/1': 'opaque', [ROOT]: 'opaque' }))
    expect(keys(drawn)).toEqual(['3/2/1'])
  })

  it('keeps the fallback underneath a chunk that is still fading in', () => {
    const drawn = selectChunksToDraw(world, [a], cache({ '2/4/2': 'translucent', '3/2/1': 'opaque' }))
    expect(keys(drawn)).toEqual(['2/4/2', '3/2/1'])
  })

  it('walks past a translucent ancestor to an opaque one', () => {
    const drawn = selectChunksToDraw(
      world,
      [a],
      cache({ '3/2/1': 'translucent', '4/1/0': 'none', '5/0/0': 'opaque', [ROOT]: 'opaque' }),
    )
    expect(keys(drawn)).toEqual(['3/2/1', '5/0/0'])
  })

  it('also draws cached finer chunks over the fallback (zooming out)', () => {
    // Wanted 2/4/2 is not ready; two of its children and one grandchild are still cached.
    const drawn = selectChunksToDraw(
      world,
      [a],
      cache({ '1/8/4': 'opaque', '1/9/5': 'opaque', '0/18/8': 'opaque', [ROOT]: 'opaque' }),
    )
    expect(keys(drawn)).toEqual(['0/18/8', '1/8/4', '1/9/5', ROOT].sort())
  })

  it('does not look under an opaque child', () => {
    const drawn = selectChunksToDraw(world, [a], cache({ '1/8/4': 'opaque', '0/16/8': 'opaque', [ROOT]: 'opaque' }))
    expect(keys(drawn)).toEqual(['1/8/4', ROOT].sort())
  })

  it('draws nothing when nothing is cached yet', () => {
    expect(selectChunksToDraw(world, [a, b], cache({}))).toEqual([])
  })

  it('never leaves a hole once the root chunk is loaded, whatever else the cache holds', () => {
    // Deterministic pseudo-random cache contents.
    let state = 12345
    const random = () => {
      state = (Math.imul(state, 1103515245) + 12345) >>> 0
      return state / 2 ** 32
    }
    const top = maxLod(world)

    for (let round = 0; round < 200; round++) {
      const table: Record<string, ChunkCover> = { [ROOT]: 'opaque' }
      const lod = Math.floor(random() * top)
      const view = { x: random() * 30000, y: random() * 15000, width: 300 + random() * 4000, height: 200 + random() * 2500 }
      const wanted = chunksInRange(chunkRangeInRect(world, view, lod))
      // Randomly cache chunks around the wanted ones at assorted levels.
      for (const coord of wanted) {
        for (let c = coord; c.lod < top; c = parentChunk(c)) {
          const roll = random()
          if (roll < 0.3) table[chunkKey(c)] = 'opaque'
          else if (roll < 0.45) table[chunkKey(c)] = 'translucent'
        }
      }

      const drawn = new Set(keys(selectChunksToDraw(world, wanted, cache(table))))
      for (const key of drawn) expect(table[key]).toBeDefined() // only cached chunks are drawn

      for (const coord of wanted) {
        // Each wanted chunk must be covered by itself or an ancestor that is drawn and opaque.
        let covered = false
        for (let c = coord; c.lod <= top; c = parentChunk(c)) {
          if (drawn.has(chunkKey(c)) && table[chunkKey(c)] === 'opaque') {
            covered = true
            break
          }
        }
        expect(covered, `hole at ${chunkKey(coord)} in round ${round}`).toBe(true)
      }
    }
  })
})
