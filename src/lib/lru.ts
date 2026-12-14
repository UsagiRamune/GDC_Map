export interface LruOptions<K, V> {
  /** Maximum number of entries kept. Protected entries (see `canEvict`) can push it over. */
  capacity: number
  /** Called for every entry that leaves the cache through eviction, `delete` or `clear`. */
  onEvict?: (key: K, value: V) => void
  /** Return false to protect an entry from eviction for now (e.g. it is on screen). */
  canEvict?: (key: K, value: V) => boolean
}

/**
 * Least-recently-used cache. `get` and `set` mark an entry as most recently used; when the cache is
 * over capacity the least recently used evictable entries are dropped.
 */
export class LruCache<K, V> {
  // A Map iterates in insertion order, so re-inserting on use keeps it sorted oldest → newest.
  private readonly map = new Map<K, V>()
  private readonly options: LruOptions<K, V>

  constructor(options: LruOptions<K, V>) {
    if (!(options.capacity >= 0)) throw new RangeError('LruCache capacity must be >= 0')
    this.options = options
  }

  get size(): number {
    return this.map.size
  }

  get capacity(): number {
    return this.options.capacity
  }

  has(key: K): boolean {
    return this.map.has(key)
  }

  /** Look up without changing recency. */
  peek(key: K): V | undefined {
    return this.map.get(key)
  }

  /** Look up and mark as most recently used. */
  get(key: K): V | undefined {
    const value = this.map.get(key)
    if (value !== undefined) {
      this.map.delete(key)
      this.map.set(key, value)
    }
    return value
  }

  /**
   * Insert or replace, mark as most recently used, then evict down to capacity. Replacing does not
   * call `onEvict` for the old value: the caller already has it and decides what to do with it.
   */
  set(key: K, value: V): void {
    this.map.delete(key)
    this.map.set(key, value)
    this.trim()
  }

  delete(key: K): boolean {
    const value = this.map.get(key)
    if (value === undefined) return false
    this.map.delete(key)
    this.options.onEvict?.(key, value)
    return true
  }

  clear(): void {
    const entries = [...this.map]
    this.map.clear()
    for (const [key, value] of entries) this.options.onEvict?.(key, value)
  }

  /** Oldest → newest. */
  values(): IterableIterator<V> {
    return this.map.values()
  }

  /** Evict least recently used entries until at or under capacity, skipping protected ones. */
  trim(): void {
    if (this.map.size <= this.options.capacity) return
    const { canEvict, onEvict } = this.options
    for (const [key, value] of this.map) {
      if (this.map.size <= this.options.capacity) break
      if (canEvict && !canEvict(key, value)) continue
      this.map.delete(key)
      onEvict?.(key, value)
    }
  }
}
