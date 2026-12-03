import { describe, it, expect } from "vitest"
import { isDisposableDatabaseName, seedGuardDecision, seedRefusalMessage } from "../seed-guard"

const LOCAL_DEFAULT = "postgresql://tydei:pw@localhost:5435/tydei"

describe("seed guard", () => {
  it("refuses the documented local default without ALLOW_SEED", () => {
    expect(seedGuardDecision({ DATABASE_URL: LOCAL_DEFAULT }).allowed).toBe(false)
  })

  it("allows the local default with ALLOW_SEED=1", () => {
    expect(seedGuardDecision({ DATABASE_URL: LOCAL_DEFAULT, ALLOW_SEED: "1" }).allowed).toBe(true)
  })

  it("treats only the exact value 1 as consent", () => {
    for (const value of ["true", "yes", "0", ""]) {
      expect(seedGuardDecision({ DATABASE_URL: LOCAL_DEFAULT, ALLOW_SEED: value }).allowed).toBe(false)
    }
  })

  it("refuses when DATABASE_URL is missing or unparseable", () => {
    expect(seedGuardDecision({}).allowed).toBe(false)
    expect(seedGuardDecision({ DATABASE_URL: "not a url", ALLOW_SEED: "1" }).allowed).toBe(false)
    expect(seedGuardDecision({ DATABASE_URL: "postgresql://localhost:5435/", ALLOW_SEED: "1" }).allowed).toBe(false)
  })

  it("allows a local database whose name marks it disposable", () => {
    for (const name of ["tydei_test", "tydei-e2e", "tmp_agent_3", "test"]) {
      expect(seedGuardDecision({ DATABASE_URL: `postgresql://u:p@127.0.0.1:5435/${name}` }).allowed).toBe(true)
    }
  })

  it("refuses a disposable name on a remote host without ALLOW_SEED", () => {
    expect(seedGuardDecision({ DATABASE_URL: "postgresql://u:p@db.example.net:5432/tydei_test" }).allowed).toBe(false)
  })

  it("matches disposable tokens as whole name parts", () => {
    expect(isDisposableDatabaseName("tydei_e2e")).toBe(true)
    expect(isDisposableDatabaseName("contest")).toBe(false)
    expect(isDisposableDatabaseName("attempt")).toBe(false)
    expect(isDisposableDatabaseName("tydei")).toBe(false)
  })

  it("the refusal message says how to proceed and never echoes credentials", () => {
    const decision = seedGuardDecision({ DATABASE_URL: "postgresql://tydei:s3cret@localhost:5435/tydei" })
    const message = seedRefusalMessage(decision.reason)
    expect(message).toContain("ALLOW_SEED=1 bun run db:seed")
    expect(message).not.toContain("s3cret")
  })
})
