import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { throttle } from './throttle.ts'

describe('throttle', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('runs the first call immediately', () => {
    const calls: number[] = []
    const throttled = throttle((value: number) => calls.push(value), 100)
    throttled(1)
    expect(calls).toEqual([1])
  })

  it('collapses calls during the interval into one trailing call with the latest value', () => {
    const calls: number[] = []
    const throttled = throttle((value: number) => calls.push(value), 100)
    throttled(1)
    throttled(2)
    throttled(3)
    expect(calls).toEqual([1])
    vi.advanceTimersByTime(99)
    expect(calls).toEqual([1])
    vi.advanceTimersByTime(1)
    expect(calls).toEqual([1, 3])
  })

  it('keeps at least one interval between calls while input keeps coming', () => {
    const times: number[] = []
    const throttled = throttle(() => times.push(Date.now()), 100)
    const start = Date.now()
    for (let elapsed = 0; elapsed < 1000; elapsed += 10) {
      throttled()
      vi.advanceTimersByTime(10)
    }
    vi.advanceTimersByTime(200)
    expect(times.length).toBeGreaterThanOrEqual(10)
    expect(times.length).toBeLessThanOrEqual(11)
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(100)
    expect(times[0]).toBe(start)
  })

  it('does not fire a trailing call when nothing came in during the interval', () => {
    const calls: number[] = []
    const throttled = throttle((value: number) => calls.push(value), 100)
    throttled(1)
    vi.advanceTimersByTime(500)
    expect(calls).toEqual([1])
    throttled(2)
    expect(calls).toEqual([1, 2])
  })

  it('flush runs a waiting call now, and only once', () => {
    const calls: number[] = []
    const throttled = throttle((value: number) => calls.push(value), 100)
    throttled(1)
    throttled(2)
    throttled.flush()
    expect(calls).toEqual([1, 2])
    throttled.flush()
    vi.advanceTimersByTime(500)
    expect(calls).toEqual([1, 2])
  })

  it('cancel drops a waiting call', () => {
    const calls: number[] = []
    const throttled = throttle((value: number) => calls.push(value), 100)
    throttled(1)
    throttled(2)
    throttled.cancel()
    vi.advanceTimersByTime(500)
    expect(calls).toEqual([1])
    throttled(3)
    expect(calls).toEqual([1, 3])
  })
})
