import { describe, expect, it } from 'vitest'
import { LruCache } from './lru.ts'

function tracked(capacity: number, canEvict?: (key: string, value: number) => boolean) {
  const evicted: string[] = []
  const cache = new LruCache<string, number>({ capacity, canEvict, onEvict: (key) => evicted.push(key) })
  return { cache, evicted }
}

describe('LruCache', () => {
  it('evicts the least recently used entry when over capacity', () => {
    const { cache, evicted } = tracked(2)
    cache.set('a', 1)
    cache.set('b', 2)
    cache.set('c', 3)
    expect(evicted).toEqual(['a'])
    expect(cache.size).toBe(2)
    expect(cache.has('a')).toBe(false)
    expect(cache.peek('b')).toBe(2)
  })

  it('get() refreshes recency, peek() does not', () => {
    const { cache, evicted } = tracked(2)
    cache.set('a', 1)
    cache.set('b', 2)
    expect(cache.get('a')).toBe(1) // a is now newer than b
    cache.set('c', 3)
    expect(evicted).toEqual(['b'])

    expect(cache.peek('a')).toBe(1) // does not protect a
    cache.set('d', 4)
    expect(evicted).toEqual(['b', 'a'])
  })

  it('replacing a key keeps the size, refreshes it and does not report an eviction', () => {
    const { cache, evicted } = tracked(2)
    cache.set('a', 1)
    cache.set('b', 2)
    cache.set('a', 10)
    expect(cache.size).toBe(2)
    expect(evicted).toEqual([])
    cache.set('c', 3)
    expect(evicted).toEqual(['b'])
    expect(cache.peek('a')).toBe(10)
  })

  it('skips protected entries and evicts the next oldest instead', () => {
    const { cache, evicted } = tracked(2, (key) => key !== 'pinned')
    cache.set('pinned', 0)
    cache.set('a', 1)
    cache.set('b', 2)
    expect(evicted).toEqual(['a'])
    expect(cache.has('pinned')).toBe(true)
  })

  it('may exceed capacity when everything is protected, and recovers on trim()', () => {
    let locked = true
    const { cache, evicted } = tracked(1, () => !locked)
    cache.set('a', 1)
    cache.set('b', 2)
    cache.set('c', 3)
    expect(cache.size).toBe(3)
    locked = false
    cache.trim()
    expect(cache.size).toBe(1)
    expect(evicted).toEqual(['a', 'b'])
  })

  it('delete() and clear() report every removed entry', () => {
    const { cache, evicted } = tracked(5)
    cache.set('a', 1)
    cache.set('b', 2)
    cache.set('c', 3)
    expect(cache.delete('b')).toBe(true)
    expect(cache.delete('missing')).toBe(false)
    cache.clear()
    expect(evicted).toEqual(['b', 'a', 'c'])
    expect(cache.size).toBe(0)
  })

  it('iterates values oldest to newest', () => {
    const { cache } = tracked(5)
    cache.set('a', 1)
    cache.set('b', 2)
    cache.set('c', 3)
    cache.get('a')
    expect([...cache.values()]).toEqual([2, 3, 1])
  })
})
