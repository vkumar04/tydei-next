export function normalizeSku(sku: string | null | undefined): string {
  if (sku == null) return ""
  return sku
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "")
}
