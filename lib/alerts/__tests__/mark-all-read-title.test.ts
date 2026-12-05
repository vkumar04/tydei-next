import { describe, it, expect } from "vitest"
import { markAllReadTitle } from "@/lib/alerts/mark-all-read-title"

describe("markAllReadTitle", () => {
  it("explains why Mark all read is disabled", () => {
    expect(markAllReadTitle(0)).toBe("No unread alerts to mark")
    expect(markAllReadTitle(3)).toBe("Mark every unread alert as read")
  })
})
