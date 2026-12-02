export interface VendorNameOption {
  id: string
  name: string
  displayName: string | null
}

export function resolveAnalysisVendorId(
  selectedVendorId: string | null,
  detectedVendorId: string | null,
): string | null {
  return selectedVendorId ?? detectedVendorId
}

export function normalizeVendorNameLoose(name: string): string {
  return name
    .trim()
    .replace(
      /(?:[,.]\s*|\s+)(incorporated|inc|llc|corp(oration)?|co|ltd)\.?$/i,
      "",
    )
    .trim()
    .toLowerCase()
}

export function vendorNamesLooselyMatch(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  if (!a?.trim() || !b?.trim()) return false
  return normalizeVendorNameLoose(a) === normalizeVendorNameLoose(b)
}

export function matchVendorOptionByName<T extends VendorNameOption>(
  vendors: readonly T[],
  detectedName: string | null | undefined,
): T | null {
  if (!detectedName?.trim()) return null
  const matches = vendors.filter(
    (v) =>
      vendorNamesLooselyMatch(v.name, detectedName) ||
      vendorNamesLooselyMatch(v.displayName, detectedName),
  )
  return matches.length === 1 ? matches[0] : null
}
