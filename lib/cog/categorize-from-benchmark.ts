export interface CategorizeInput {
  currentCategory: string | null
  vendorItemNo: string | null
}

export function inferCategoryFromBenchmark(
  input: CategorizeInput,
  benchmarkCategoryByItem: ReadonlyMap<string, string>
): string | null {
  if (input.currentCategory !== null && input.currentCategory !== "") {
    return null
  }
  if (!input.vendorItemNo) {
    return null
  }
  const inferred = benchmarkCategoryByItem.get(input.vendorItemNo)
  return inferred ?? null
}
