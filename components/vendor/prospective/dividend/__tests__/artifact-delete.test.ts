import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { showArtifactDelete } from "@/components/vendor/prospective/dividend/artifact-delete"

describe("showArtifactDelete", () => {
  it("shows the control only when the caller can mutate and the server says the row is deletable", () => {
    expect(showArtifactDelete(true, { canDelete: true })).toBe(true)
    expect(showArtifactDelete(true, { canDelete: false })).toBe(false)
    expect(showArtifactDelete(false, { canDelete: true })).toBe(false)
    expect(showArtifactDelete(true, {})).toBe(false)
    expect(showArtifactDelete(true, null)).toBe(false)
  })

  it("gates the dataset, P&L and proposal delete controls", () => {
    const root = process.cwd()
    const section = readFileSync(join(root, "app/vendor/prospective/sections/DividendImpactSection.tsx"), "utf8")
    const actions = readFileSync(
      join(root, "components/vendor/prospective/dividend/dividend-proposal-actions.tsx"),
      "utf8",
    )
    expect(section).toContain("activeDataset && showArtifactDelete(canMutate, activeDataset)")
    expect(section).toContain("proformaRef && showArtifactDelete(canMutate, proformaRef)")
    expect(actions).toContain("showArtifactDelete(canMutate, p)")
  })
})
