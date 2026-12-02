export function clamp(n: number, min: number, max: number): number {
  if (Number.isNaN(n)) return min
  return Math.min(max, Math.max(min, n))
}

export function clamp01(n: number): number {
  return clamp(n, 0, 1)
}

export function clamp0100(n: number): number {
  return clamp(n, 0, 100)
}
