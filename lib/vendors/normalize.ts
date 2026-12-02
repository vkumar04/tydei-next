const CORPORATE_SUFFIX_TOKENS = [
  "incorporated",
  "corporation",
  "corp",
  "inc",
  "llc",
  "l l c",
  "ltd",
  "limited",
  "lp",
  "llp",
  "plc",
  "gmbh",
  "sa",
  "nv",
  "bv",
  "ag",
  "co",
  "company",
  "holdings",
  "holding",
  "usa",
  "us",
]

export function vendorNameKey(name: string): string {
  let out = (name ?? "").toLowerCase()

  out = out.replace(/[^a-z0-9]+/g, " ")

  let changed = true
  while (changed) {
    changed = false
    out = out.trim().replace(/\s+/g, " ")
    for (const suffix of CORPORATE_SUFFIX_TOKENS) {
      const re = new RegExp(`(^|\\s)${suffix}$`)
      if (re.test(out)) {
        out = out.replace(re, "").trim()
        changed = true
      }
    }
  }

  return out.replace(/\s+/g, " ").trim()
}

export function isUsableVendorNameKey(name: string): boolean {
  return vendorNameKey(name).length > 0
}
