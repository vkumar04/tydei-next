import { describe, expect, it } from "vitest"
import { isMemberUserUniqueViolation } from "@/lib/db/unique-violation"

const memberUserViolation = {
  name: "PrismaClientKnownRequestError",
  code: "P2002",
  meta: {
    driverAdapterError: {
      name: "DriverAdapterError",
      cause: {
        originalCode: "23505",
        originalMessage: 'duplicate key value violates unique constraint "member_userId_key"',
        kind: "UniqueConstraintViolation",
        constraint: { index: "member_userId_key" },
        table: "member",
      },
    },
    modelName: "Member",
  },
}

describe("isMemberUserUniqueViolation", () => {
  it("detects the P2002 Prisma 7 raises for member_userId_key", () => {
    expect(isMemberUserUniqueViolation(memberUserViolation)).toBe(true)
  })

  it("detects it when wrapped in another error's cause", () => {
    expect(
      isMemberUserUniqueViolation(new Error("adapter failed", { cause: memberUserViolation })),
    ).toBe(true)
  })

  it("ignores other unique violations", () => {
    expect(
      isMemberUserUniqueViolation({
        code: "P2002",
        meta: {
          driverAdapterError: { cause: { constraint: { index: "user_email_key" } } },
          modelName: "User",
        },
      }),
    ).toBe(false)
    expect(isMemberUserUniqueViolation(new Error("boom"))).toBe(false)
    expect(isMemberUserUniqueViolation(null)).toBe(false)
  })
})
