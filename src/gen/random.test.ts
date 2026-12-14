import { describe, expect, it } from 'vitest'
import { mulberry32, parseSeed, streamSeed } from './random.ts'

describe('mulberry32', () => {
  it('produces the same sequence for the same seed', () => {
    const a = mulberry32(42)
    const b = mulberry32(42)
    for (let i = 0; i < 100; i++) expect(a()).toBe(b())
  })

  it('produces different sequences for different seeds', () => {
    const a = mulberry32(1)
    const b = mulberry32(2)
    const same = Array.from({ length: 20 }, () => a() === b()).filter(Boolean).length
    expect(same).toBe(0)
  })

  it('stays in [0, 1) and is roughly uniform', () => {
    const next = mulberry32(7)
    let sum = 0
    for (let i = 0; i < 10000; i++) {
      const value = next()
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThan(1)
      sum += value
    }
    expect(sum / 10000).toBeCloseTo(0.5, 1)
  })
})

describe('streamSeed', () => {
  it('is deterministic and a 32-bit unsigned integer', () => {
    const seed = streamSeed(123456, 3)
    expect(seed).toBe(streamSeed(123456, 3))
    expect(Number.isInteger(seed)).toBe(true)
    expect(seed).toBeGreaterThanOrEqual(0)
    expect(seed).toBeLessThan(2 ** 32)
  })

  it('gives every stream of a seed, and neighbouring seeds, a different value', () => {
    const values = new Set<number>()
    for (let seed = 0; seed < 50; seed++) {
      for (let stream = 0; stream < 6; stream++) values.add(streamSeed(seed, stream))
    }
    expect(values.size).toBe(300)
  })

  it('uses the high bits of seeds above 2^32', () => {
    expect(streamSeed(5, 0)).not.toBe(streamSeed(5 + 2 ** 32, 0))
    expect(streamSeed(5 + 2 ** 32, 0)).not.toBe(streamSeed(5 + 2 ** 33, 0))
  })
})

describe('parseSeed', () => {
  it('uses plain non-negative integers as they are', () => {
    expect(parseSeed('0')).toBe(0)
    expect(parseSeed('42')).toBe(42)
    expect(parseSeed('  2026  ')).toBe(2026)
    expect(parseSeed('123456789012345')).toBe(123456789012345)
  })

  it('hashes any other text to a stable 32-bit seed', () => {
    const seed = parseSeed('Ashen Sea')
    expect(seed).toBe(parseSeed('Ashen Sea'))
    expect(Number.isInteger(seed)).toBe(true)
    expect(seed).toBeGreaterThanOrEqual(0)
    expect(seed).toBeLessThan(2 ** 32)
    expect(parseSeed('ashen sea')).not.toBe(seed)
    expect(parseSeed('ทะเลเถ้า')).not.toBe(parseSeed('ทะเลเถา'))
  })

  it('hashes numbers that are not plain non-negative integers', () => {
    // These must not silently become a different number than what was typed.
    for (const text of ['-5', '3.14', '1e9', '1234567890123456789']) {
      const seed = parseSeed(text)
      expect(Number.isSafeInteger(seed)).toBe(true)
      expect(seed).toBeGreaterThanOrEqual(0)
    }
    expect(parseSeed('-5')).not.toBe(5)
  })

  it('returns null for empty input', () => {
    expect(parseSeed('')).toBeNull()
    expect(parseSeed('   ')).toBeNull()
  })
})
