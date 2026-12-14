/**
 * A fresh world seed for the "random" button. Deliberately not deterministic, which is why it lives
 * here and not in `gen/` (everything there is a pure function of its inputs).
 */
export function randomSeed(): number {
  return Math.floor(Math.random() * 2 ** 32)
}
