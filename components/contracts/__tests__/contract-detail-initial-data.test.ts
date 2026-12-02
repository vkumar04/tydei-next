import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const REPO_ROOT = join(__dirname, "..", "..", "..")

function read(relPath: string): string {
  return readFileSync(join(REPO_ROOT, relPath), "utf8")
}

describe("W2.A.5 — contract-detail initialData wiring", () => {
  it("server page pre-fetches the contract and passes it as initialContract", () => {
    const src = read("app/dashboard/contracts/[id]/page.tsx")
    expect(src).toMatch(/getContract\s*\(/)
    expect(src).toMatch(/initialContract\s*=\s*\{/)
  })

  it("ContractDetailClient accepts initialContract and pipes it into useContract", () => {
    const src = read("components/contracts/contract-detail-client.tsx")
    expect(src).toMatch(/initialContract\?:/)
    expect(src).toMatch(/useContract\([\s\S]*?initialData:\s*initialContract/)
  })

  it("useContract threads initialData into useQuery", () => {
    const src = read("hooks/use-contracts.ts")
    expect(src).toMatch(/options\?:\s*\{\s*initialData\?:/)
    expect(src).toMatch(/initialData:\s*periodId\s*\?\s*undefined\s*:\s*options\?\.initialData/)
  })
})
