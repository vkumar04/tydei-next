import { describe, it, expect } from "vitest"
import {
  envFileDefines,
  isDisposableDatabaseName,
  isLoadedEnvFileName,
  isRailwayHost,
  seedGuardDecision,
  seedRefusalMessage,
} from "../seed-guard"

const LOCAL_DEFAULT = "postgresql://tydei:pw@localhost:5435/tydei"

describe("seed guard: local targets", () => {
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
    expect(seedGuardDecision({ DATABASE_URL: "postgresql://u:p@[::1]:5435/tydei_test" }).allowed).toBe(true)
  })

  it("matches disposable tokens as whole name parts", () => {
    expect(isDisposableDatabaseName("tydei_e2e")).toBe(true)
    expect(isDisposableDatabaseName("contest")).toBe(false)
    expect(isDisposableDatabaseName("attempt")).toBe(false)
    expect(isDisposableDatabaseName("tydei")).toBe(false)
  })
})

describe("seed guard: remote targets", () => {
  const REMOTE = "postgresql://u:p@db.example.net:5432/tydei_test"

  it("refuses a remote host with ALLOW_SEED alone, even with a disposable name", () => {
    expect(seedGuardDecision({ DATABASE_URL: REMOTE }).allowed).toBe(false)
    const decision = seedGuardDecision({ DATABASE_URL: REMOTE, ALLOW_SEED: "1" })
    expect(decision.allowed).toBe(false)
    expect(decision.reason).toContain("ALLOW_REMOTE_SEED=db.example.net")
  })

  it("allows a remote host only when ALLOW_REMOTE_SEED names that exact host", () => {
    expect(
      seedGuardDecision({ DATABASE_URL: REMOTE, ALLOW_SEED: "1", ALLOW_REMOTE_SEED: "db.example.net" }).allowed,
    ).toBe(true)
    for (const wrong of ["example.net", "db.example.net.", "DB.example.net ", "*", "1"]) {
      expect(seedGuardDecision({ DATABASE_URL: REMOTE, ALLOW_SEED: "1", ALLOW_REMOTE_SEED: wrong }).allowed).toBe(false)
    }
    expect(seedGuardDecision({ DATABASE_URL: REMOTE, ALLOW_REMOTE_SEED: "db.example.net" }).allowed).toBe(false)
  })

  it("refuses Railway hosts outright, whatever the flags say", () => {
    for (const host of [
      "monorail.proxy.rlwy.net",
      "postgres.railway.internal",
      "tydei-production.up.railway.app",
      "rlwy.net",
    ]) {
      expect(isRailwayHost(host)).toBe(true)
      const decision = seedGuardDecision({
        DATABASE_URL: `postgresql://u:p@${host}:5432/railway_test`,
        ALLOW_SEED: "1",
        ALLOW_REMOTE_SEED: host,
      })
      expect(decision.allowed).toBe(false)
      expect(decision.reason).toContain("Railway")
    }
    expect(isRailwayHost("notrlwy.net")).toBe(false)
  })
})

describe("seed guard: ?host= query parameter", () => {
  it("uses ?host= as the resolved host when the URL has none", () => {
    expect(seedGuardDecision({ DATABASE_URL: "postgresql://u:p@/tydei_test?host=localhost" }).allowed).toBe(true)
    expect(
      seedGuardDecision({ DATABASE_URL: "postgresql://u:p@/tydei_test?host=/var/run/postgresql" }).allowed,
    ).toBe(true)
    const remote = seedGuardDecision({ DATABASE_URL: "postgresql://u:p@/tydei_test?host=db.example.net", ALLOW_SEED: "1" })
    expect(remote.allowed).toBe(false)
    expect(remote.reason).toContain("db.example.net")
  })

  it("refuses a Railway host hidden in ?host=", () => {
    expect(
      seedGuardDecision({
        DATABASE_URL: "postgresql://u:p@/tydei_test?host=postgres.railway.internal",
        ALLOW_SEED: "1",
        ALLOW_REMOTE_SEED: "postgres.railway.internal",
      }).allowed,
    ).toBe(false)
  })

  it("refuses when the URL host and ?host= disagree", () => {
    const decision = seedGuardDecision({
      DATABASE_URL: "postgresql://u:p@localhost:5435/tydei_test?host=db.example.net",
      ALLOW_SEED: "1",
    })
    expect(decision.allowed).toBe(false)
    expect(decision.reason).toContain("two hosts")
  })

  it("accepts a URL host and ?host= that agree", () => {
    expect(
      seedGuardDecision({ DATABASE_URL: "postgresql://u:p@localhost:5435/tydei_test?host=localhost" }).allowed,
    ).toBe(true)
  })
})

describe("seed guard: consent must come from the shell", () => {
  it("refuses when ALLOW_SEED is written in a loaded .env file", () => {
    const decision = seedGuardDecision(
      { DATABASE_URL: LOCAL_DEFAULT, ALLOW_SEED: "1" },
      { ".env": "DATABASE_URL=postgresql://x@localhost/tydei\nALLOW_SEED=1\n" },
    )
    expect(decision.allowed).toBe(false)
    expect(decision.reason).toContain("ALLOW_SEED is set in .env")
    expect(decision.reason).toContain("command line")
  })

  it("refuses ALLOW_REMOTE_SEED or an exported ALLOW_SEED in any .env* variant", () => {
    expect(
      seedGuardDecision({ DATABASE_URL: LOCAL_DEFAULT, ALLOW_SEED: "1" }, { ".env.local": "export ALLOW_SEED=1" }).allowed,
    ).toBe(false)
    expect(
      seedGuardDecision(
        { DATABASE_URL: LOCAL_DEFAULT, ALLOW_SEED: "1" },
        { ".env.development": "ALLOW_REMOTE_SEED=db.example.net" },
      ).allowed,
    ).toBe(false)
  })

  it("refuses even a disposable local target when a .env file carries consent", () => {
    expect(
      seedGuardDecision({ DATABASE_URL: "postgresql://u@localhost/tydei_test" }, { ".env": "ALLOW_SEED=1" }).allowed,
    ).toBe(false)
  })

  it("allows shell consent when .env files do not mention it", () => {
    expect(
      seedGuardDecision(
        { DATABASE_URL: LOCAL_DEFAULT, ALLOW_SEED: "1" },
        { ".env": "DATABASE_URL=x\n# ALLOW_SEED=1\nNOT_ALLOW_SEED=1\n", ".env.example": "ALLOW_SEED=1" },
      ).allowed,
    ).toBe(true)
  })

  it("only treats files bun loads as .env files", () => {
    expect(isLoadedEnvFileName(".env")).toBe(true)
    expect(isLoadedEnvFileName(".env.local")).toBe(true)
    expect(isLoadedEnvFileName(".env.production.local")).toBe(true)
    expect(isLoadedEnvFileName(".env.example")).toBe(false)
    expect(isLoadedEnvFileName(".envrc")).toBe(false)
    expect(envFileDefines("  ALLOW_SEED = 1", "ALLOW_SEED")).toBe(true)
    expect(envFileDefines("ALLOW_SEEDS=1", "ALLOW_SEED")).toBe(false)
  })
})

describe("seed guard: message", () => {
  it("says how to proceed and never echoes credentials", () => {
    const decision = seedGuardDecision({ DATABASE_URL: "postgresql://tydei:s3cret@localhost:5435/tydei" })
    const message = seedRefusalMessage(decision.reason)
    expect(message).toContain("ALLOW_SEED=1 bun run db:seed")
    expect(message).toContain("ALLOW_REMOTE_SEED")
    expect(message).not.toContain("s3cret")
  })
})
