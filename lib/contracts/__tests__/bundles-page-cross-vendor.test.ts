import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

describe("Bundles page renders the optimizer's cross-vendor card", () => {
  const source = readFileSync(
    join(process.cwd(), "app/dashboard/contracts/bundles/page.tsx"),
    "utf8",
  )

  it("prefetches the optimizer's query factory for the session facility and renders the same card", () => {
    expect(source).toMatch(/rebateOptimizerQueries\.crossVendorTieIns\(facility\.id\)/)
    expect(source).toMatch(/<CrossVendorTieInsCard facilityId=\{facility\.id\} \/>/)
    expect(source).toMatch(/HydrationBoundary state=\{dehydrate\(queryClient\)\}/)
    expect(source).not.toMatch(/crossVendorTieInsElsewhereNote|countActiveCrossVendorTieIns/)
  })

  it("shows the empty state only through showNoBundlesEmptyState", () => {
    expect(source).toMatch(/showNoBundlesEmptyState\(bundles\.length, crossVendorCount\)/)
  })
})
