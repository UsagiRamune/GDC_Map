export interface Vec2 {
  x: number
  y: number
}

export interface Size {
  width: number
  height: number
}

/** Axis-aligned rectangle. `x`/`y` is the top-left corner (+y is down, same as Pixi). */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}
