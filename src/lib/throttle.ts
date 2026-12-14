export interface Throttled<Args extends unknown[]> {
  (...args: Args): void
  /** Run a waiting call now instead of when its timer fires. */
  flush(): void
  /** Drop a waiting call. */
  cancel(): void
}

/**
 * Limit `fn` to one call per `intervalMs`. The first call runs immediately; calls during the
 * interval are collapsed into one trailing call with the most recent arguments, so the last value
 * always gets through (what a slider needs).
 */
export function throttle<Args extends unknown[]>(fn: (...args: Args) => void, intervalMs: number): Throttled<Args> {
  let timer: ReturnType<typeof setTimeout> | null = null
  let waiting: Args | null = null

  const startInterval = (): void => {
    timer = setTimeout(() => {
      timer = null
      if (waiting === null) return
      const args = waiting
      waiting = null
      startInterval()
      fn(...args)
    }, intervalMs)
  }

  const throttled = (...args: Args): void => {
    if (timer !== null) {
      waiting = args
      return
    }
    startInterval()
    fn(...args)
  }

  throttled.flush = (): void => {
    if (waiting === null) return
    const args = waiting
    waiting = null
    if (timer !== null) clearTimeout(timer)
    startInterval()
    fn(...args)
  }

  throttled.cancel = (): void => {
    if (timer !== null) clearTimeout(timer)
    timer = null
    waiting = null
  }

  return throttled
}
