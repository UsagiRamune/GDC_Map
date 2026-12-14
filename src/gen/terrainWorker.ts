import { expose, transfer } from 'comlink'
import type { ChunkRequest, ChunkResult } from '../types/terrain.ts'
import { CHUNK_TEXTURE_SIZE } from '../types/world.ts'
import { generateChunkPixels } from './chunk.ts'

/**
 * Worker entry point. All real work happens in the pure functions it calls; this file only turns
 * their pixels into an `ImageBitmap` and hands it back without copying.
 */
const api = {
  async generateChunk(request: ChunkRequest): Promise<ChunkResult> {
    const start = performance.now()
    const pixels = generateChunkPixels(request.params, request)
    const image = new ImageData(pixels, CHUNK_TEXTURE_SIZE, CHUNK_TEXTURE_SIZE)
    const bitmap = await createImageBitmap(image, { colorSpaceConversion: 'none' })
    return transfer({ bitmap, genMs: performance.now() - start }, [bitmap])
  },
}

export type TerrainWorkerApi = typeof api

expose(api)
