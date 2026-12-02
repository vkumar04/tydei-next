import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const ROOT = join(__dirname, "..", "..", "..", "..")
const ACTION = join(ROOT, "lib/actions/notifications/in-app.ts")
const BELL = join(ROOT, "components/shared/notification-bell.tsx")

const actionSrc = () => readFileSync(ACTION, "utf8")
const bellSrc = () => readFileSync(BELL, "utf8")

describe("getMyNotifications", () => {
  it("returns an uncapped total beside the capped rows", () => {
    const src = actionSrc()
    expect(src).toMatch(/prisma\.notification\.count\(\{\s*where:\s*\{\s*userId\s*\}\s*\}\)/)
    expect(src).toContain("total")
  })

  it("caps the list with a named constant, not a bare literal", () => {
    const src = actionSrc()
    expect(src).toContain("take: NOTIFICATION_BELL_LIMIT")
    expect(src).not.toMatch(/take:\s*20\b/)
  })

  it("keeps the limit module-local — a 'use server' file may only export async functions", () => {
    const src = actionSrc()
    expect(src).toMatch(/^const NOTIFICATION_BELL_LIMIT/m)
    expect(src).not.toMatch(/^export const NOTIFICATION_BELL_LIMIT/m)
  })

  it("ships the limit to the client in the payload instead of duplicating it", () => {
    expect(actionSrc()).toContain("limit: NOTIFICATION_BELL_LIMIT")
  })
})

describe("notification bell UI", () => {
  it("states the truncation when rows are hidden", () => {
    const src = bellSrc()
    expect(src).toContain("hidden")
    expect(src).toMatch(/Showing the \{rows\.length\} most recent of \{total\}/)
  })

  it("derives hidden from the server total, not from the page length alone", () => {
    expect(bellSrc()).toMatch(/Math\.max\(0,\s*total\s*-\s*rows\.length\)/)
  })

  it("names the count on the mark-all button", () => {
    expect(bellSrc()).toMatch(/Mark all \{unreadCount\} read/)
  })

  it("scrolls rather than clipping the longer list", () => {
    expect(bellSrc()).toMatch(/overflow-y-auto/)
  })

  it("preserves untouched fields in both optimistic updates", () => {
    const src = bellSrc()
    const spreads = src.match(/setQueryData<NotificationsData>\(NOTIF_KEY,\s*\{\s*\.\.\.prev/g)
    expect(spreads).toHaveLength(2)
  })
})
