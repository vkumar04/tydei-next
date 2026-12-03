import { describe, it, expect } from "vitest"
import { linkedCategoryOption } from "@/lib/categories/linked-category-option"

describe("linkedCategoryOption", () => {
  it("shows a superseded linked category under its own name with the mapped name as a hint", () => {
    expect(
      linkedCategoryOption({ id: "cat-src", name: "Instruments-Ortho", ownName: "Ortho Instruments" }),
    ).toEqual({
      id: "cat-src",
      name: "Ortho Instruments",
      isGlobal: false,
      mapsTo: "Instruments-Ortho",
    })
  })

  it("adds no hint when the category is not mapped", () => {
    expect(linkedCategoryOption({ id: "c1", name: "Spine", ownName: "Spine" })).toEqual({
      id: "c1",
      name: "Spine",
      isGlobal: false,
    })
    expect(linkedCategoryOption({ id: "c2", name: "Spine" })).toEqual({
      id: "c2",
      name: "Spine",
      isGlobal: false,
    })
  })

  it("leaves the picker with one entry named after the mapping target", () => {
    const base = [{ id: "cat-target", name: "Instruments-Ortho", isGlobal: true }]
    const picker = [
      ...base,
      linkedCategoryOption({ id: "cat-src", name: "Instruments-Ortho", ownName: "Ortho Instruments" }),
    ]
    expect(picker.filter((c) => c.name === "Instruments-Ortho")).toHaveLength(1)
  })
})
