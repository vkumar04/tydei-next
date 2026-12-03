const RETIRED_VENDOR_NAME = /^\s*do\s+not\s+use\b/i

export function isRetiredVendorName(name: string | null | undefined): boolean {
  return typeof name === "string" && RETIRED_VENDOR_NAME.test(name)
}
