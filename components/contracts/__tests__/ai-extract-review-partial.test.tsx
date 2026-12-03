import { describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { AIExtractReview } from "@/components/contracts/ai-extract-review"
import { partialExtractionWarning } from "@/lib/ai/partial-extraction-warning"
import { fakeContract } from "@/tests/support/ai-route-helpers"

const partial = partialExtractionWarning({
  chunkCount: 4,
  failedCount: 1,
  failedSections: [{ pageStart: 11, pageEnd: 20 }],
})!

function render(reviewWarnings: Parameters<typeof AIExtractReview>[0]["reviewWarnings"]) {
  return renderToStaticMarkup(
    <AIExtractReview
      extracted={fakeContract()}
      confidence={0.9}
      onAccept={() => {}}
      reviewWarnings={reviewWarnings}
    />,
  )
}

describe("AIExtractReview — partial extraction", () => {
  it("shows an alert naming the unread sections above the review list", () => {
    const html = render([partial, { path: ["vendorName"], severity: "warning", message: "Vendor: check" }])
    expect(html).toContain('data-testid="partial-extraction-alert"')
    expect(html).toContain('role="alert"')
    expect(html).toContain("Part of this document was not read")
    expect(html).toContain("1 of 4 sections of this document could not be read (pages 11-20)")
    expect(html.indexOf("partial-extraction-alert")).toBeLessThan(html.indexOf("Vendor: check"))
    expect(html).toContain("1 thing to review")
  })

  it("shows no alert for a complete extraction", () => {
    const html = render([{ path: ["vendorName"], severity: "warning", message: "Vendor: check" }])
    expect(html).not.toContain("partial-extraction-alert")
    expect(html).not.toContain("Part of this document was not read")
  })
})
