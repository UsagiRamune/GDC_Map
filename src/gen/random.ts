/** MurmurHash3's 32-bit finaliser: a cheap, well-mixed integer hash. */
function mix32(value: number): number {
  let h = value | 0
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return h >>> 0
}

/**
 * Derive an independent 32-bit seed for one noise "stream" (continents, relief, moisture, …) from
 * the map seed. The map seed may be any non-negative safe integer; both 32-bit halves are used.
 */
export function streamSeed(seed: number, stream: number): number {
  const low = seed >>> 0
  const high = Math.floor(seed / 2 ** 32) >>> 0
  return mix32(mix32(low ^ Math.imul(stream + 1, 0x9e3779b9)) ^ mix32(high + stream))
}

/** Small, fast, deterministic PRNG returning floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const TEXT_SEED_PATTERN = /^\d{1,15}$/

/**
 * Turn what the user typed into a seed. Plain non-negative integers are used as-is (so a seed can
 * be read off the screen and typed back); any other text is hashed (FNV-1a), so words work too.
 * Returns null for empty input.
 */
export function parseSeed(text: string): number | null {
  const trimmed = text.trim()
  if (trimmed === '') return null
  if (TEXT_SEED_PATTERN.test(trimmed)) return Number(trimmed)

  let hash = 0x811c9dc5
  for (let i = 0; i < trimmed.length; i++) {
    hash ^= trimmed.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}
