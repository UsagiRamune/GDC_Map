import { clamp01, smoothstep } from './terrainShape.ts'

/**
 * Land colour by climate: rows are temperature (cold → hot), columns moisture (dry → wet), three
 * numbers (r, g, b) per cell. Colours are interpolated between cells, so biomes blend into each
 * other instead of forming hard-edged regions.
 */
// prettier-ignore
const BIOME_COLORS = new Float64Array([
  // polar:     bare tundra    tundra          snow
  176, 180, 170,   204, 210, 208,   228, 233, 238,
  // cool:      cold steppe    boreal meadow   taiga
  158, 154, 118,   112, 136, 94,    64, 104, 80,
  // temperate: dry grassland  grassland       forest
  186, 174, 120,   122, 158, 88,    66, 126, 70,
  // hot:       desert         savanna         jungle
  222, 200, 146,   172, 170, 98,    46, 114, 62,
])
const MOISTURE_CELLS = 3
const TEMPERATURE_STEPS = BIOME_COLORS.length / (MOISTURE_CELLS * 3) - 1
const MOISTURE_STEPS = MOISTURE_CELLS - 1
const ROW = MOISTURE_CELLS * 3

const WATER_SHALLOW_R = 78
const WATER_SHALLOW_G = 146
const WATER_SHALLOW_B = 180
const WATER_MID_R = 38
const WATER_MID_G = 94
const WATER_MID_B = 146
const WATER_DEEP_R = 20
const WATER_DEEP_G = 50
const WATER_DEEP_B = 92
/** Relative depth (0 at the shore, 1 at height 0) where shallow → mid and mid → deep finish. */
const SHELF_DEPTH = 0.14
const ABYSS_DEPTH = 0.7

const SAND_R = 216
const SAND_G = 202
const SAND_B = 152
const BEACH_ELEVATION = 0.014

const ROCK_R = 132
const ROCK_G = 122
const ROCK_B = 110
const ROCK_START = 0.36
const ROCK_FULL = 0.64

const SNOW_R = 226
const SNOW_G = 230
const SNOW_B = 236
const SNOW_BAND = 0.08

/** How much colder a mountain top is than sea level (in temperature units). */
const LAPSE = 0.5
/** How strongly hillshading darkens/brightens land (0 = flat colours). */
const SHADE_STRENGTH = 0.85

function pack(r: number, g: number, b: number): number {
  const r8 = r <= 0 ? 0 : r >= 255 ? 255 : (r + 0.5) | 0
  const g8 = g <= 0 ? 0 : g >= 255 ? 255 : (g + 0.5) | 0
  const b8 = b <= 0 ? 0 : b >= 255 ? 255 : (b + 0.5) | 0
  // Byte order R, G, B, A in memory on little-endian machines (every platform browsers run on).
  return (0xff000000 | (b8 << 16) | (g8 << 8) | r8) >>> 0
}

const DEEP_WATER = pack(WATER_DEEP_R, WATER_DEEP_G, WATER_DEEP_B)

/**
 * Colour of one texel as an opaque pixel packed for a little-endian `Uint32Array` view of RGBA
 * bytes.
 *
 * @param height terrain height in [0, 1]
 * @param seaLevel heights below this are water
 * @param moisture 0 (arid) … 1 (wet); values outside are clamped
 * @param temperature sea-level temperature, 0 (polar) … 1 (hot); only affects land
 * @param shade hillshade factor: 1 on flat ground, above 1 facing the light, below 1 facing away
 */
export function terrainColor(
  height: number,
  seaLevel: number,
  moisture: number,
  temperature: number,
  shade: number,
): number {
  let r: number
  let g: number
  let b: number

  if (height < seaLevel) {
    // ── water: by depth ──
    const depth = (seaLevel - height) / seaLevel
    if (depth >= ABYSS_DEPTH) return DEEP_WATER

    const toMid = smoothstep(0, SHELF_DEPTH, depth)
    const toDeep = smoothstep(SHELF_DEPTH, ABYSS_DEPTH, depth)
    r = WATER_SHALLOW_R + (WATER_MID_R - WATER_SHALLOW_R) * toMid
    g = WATER_SHALLOW_G + (WATER_MID_G - WATER_SHALLOW_G) * toMid
    b = WATER_SHALLOW_B + (WATER_MID_B - WATER_SHALLOW_B) * toMid
    r += (WATER_DEEP_R - r) * toDeep
    g += (WATER_DEEP_G - g) * toDeep
    b += (WATER_DEEP_B - b) * toDeep

    return pack(r, g, b)
  }

  // ── land: biome colour by climate ──
  const elevation = (height - seaLevel) / (1 - seaLevel)
  const t = clamp01(temperature - LAPSE * elevation) * TEMPERATURE_STEPS
  const m = clamp01(moisture) * MOISTURE_STEPS
  const t0 = t >= TEMPERATURE_STEPS ? TEMPERATURE_STEPS - 1 : t | 0
  const m0 = m >= MOISTURE_STEPS ? MOISTURE_STEPS - 1 : m | 0
  const tf = t - t0
  const mf = m - m0
  const i = t0 * ROW + m0 * 3
  const w00 = (1 - tf) * (1 - mf)
  const w01 = (1 - tf) * mf
  const w10 = tf * (1 - mf)
  const w11 = tf * mf
  r = BIOME_COLORS[i] * w00 + BIOME_COLORS[i + 3] * w01 + BIOME_COLORS[i + ROW] * w10 + BIOME_COLORS[i + ROW + 3] * w11
  g =
    BIOME_COLORS[i + 1] * w00 +
    BIOME_COLORS[i + 4] * w01 +
    BIOME_COLORS[i + ROW + 1] * w10 +
    BIOME_COLORS[i + ROW + 4] * w11
  b =
    BIOME_COLORS[i + 2] * w00 +
    BIOME_COLORS[i + 5] * w01 +
    BIOME_COLORS[i + ROW + 2] * w10 +
    BIOME_COLORS[i + ROW + 5] * w11

  // ── elevation effects ──
  if (elevation < BEACH_ELEVATION) {
    // A thin beach, except where the climate is frozen.
    const beach = (1 - elevation / BEACH_ELEVATION) * smoothstep(0.12, 0.3, temperature) * 0.8
    r += (SAND_R - r) * beach
    g += (SAND_G - g) * beach
    b += (SAND_B - b) * beach
  } else if (elevation > ROCK_START) {
    // Bare rock on high ground, snow above the (temperature-dependent) snow line.
    const rock = smoothstep(ROCK_START, ROCK_FULL, elevation) * 0.8
    r += (ROCK_R - r) * rock
    g += (ROCK_G - g) * rock
    b += (ROCK_B - b) * rock
    const snowLine = 0.6 + 0.3 * temperature
    if (elevation > snowLine) {
      const snow = smoothstep(snowLine, snowLine + SNOW_BAND, elevation)
      r += (SNOW_R - r) * snow
      g += (SNOW_G - g) * snow
      b += (SNOW_B - b) * snow
    }
  }

  const light = 1 + SHADE_STRENGTH * (shade - 1)
  return pack(r * light, g * light, b * light)
}
