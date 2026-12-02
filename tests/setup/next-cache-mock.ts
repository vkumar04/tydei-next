import { vi } from "vitest"

export const revalidatePath = vi.fn()
export const revalidateTag = vi.fn()
export const updateTag = vi.fn()

export const cacheLife = vi.fn()
export const cacheTag = vi.fn()
export const refresh = vi.fn()
export const io = vi.fn(async () => {})
export const prefetch = vi.fn(async () => {})
export const navigation = vi.fn(async () => {})

export function unstable_cache<TArgs extends unknown[], TReturn>(
  fn: (...args: TArgs) => TReturn,
): (...args: TArgs) => TReturn {
  return fn
}
