import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { QueryClient } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { invalidateContractLedgerQueries } from "@/hooks/contract-ledger-invalidation"

const ROOT = join(__dirname, "..", "..")

describe("invalidateContractLedgerQueries", () => {
  it("refreshes the capital split, timeline and header after a ledger change", () => {
    const qc = new QueryClient()
    const id = "c1"
    const keys = [
      queryKeys.contracts.capitalSchedule("facility", id),
      queryKeys.contracts.capitalSchedule("vendor", id),
      queryKeys.contracts.accrualTimeline(id),
      queryKeys.contracts.detail(id),
      queryKeys.contracts.rebates(id),
      queryKeys.contracts.capitalProjection(id),
      queryKeys.contracts.tieInShortfallLedger(id),
    ]
    for (const k of keys) qc.setQueryData(k, { v: 1 })
    qc.setQueryData(queryKeys.contracts.accrualTimeline("other"), { v: 1 })
    invalidateContractLedgerQueries(qc, id)
    for (const k of keys) {
      expect([JSON.stringify(k), qc.getQueryState(k)?.isInvalidated]).toEqual([JSON.stringify(k), true])
    }
    expect(qc.getQueryState(queryKeys.contracts.accrualTimeline("other"))?.isInvalidated).toBe(false)
  })

  it.each([
    "components/contracts/contract-transactions.tsx",
    "components/contracts/transactions/_transaction-dialog.tsx",
    "components/contracts/transactions/_edit-transaction-dialog.tsx",
    "components/contracts/edit-contract-client.tsx",
    "components/facility/contracts/contract-terms-page-client.tsx",
  ])("%s invalidates through the shared helper", (p) => {
    expect(readFileSync(join(ROOT, p), "utf8")).toContain(
      "invalidateContractLedgerQueries(queryClient, contractId)",
    )
  })

  it("resolves once every ledger query has been invalidated", async () => {
    const qc = new QueryClient()
    const id = "c2"
    qc.setQueryData(queryKeys.contracts.accrualTimeline(id), { v: 1 })
    const pending = invalidateContractLedgerQueries(qc, id)
    expect(pending).toBeInstanceOf(Promise)
    await pending
    expect(qc.getQueryState(queryKeys.contracts.accrualTimeline(id))?.isInvalidated).toBe(true)
  })

  it.each([
    "components/contracts/edit-contract-client.tsx",
    "components/facility/contracts/contract-terms-page-client.tsx",
  ])("%s awaits the ledger invalidation before continuing", (p) => {
    expect(readFileSync(join(ROOT, p), "utf8")).toContain(
      "await invalidateContractLedgerQueries(queryClient, contractId)",
    )
  })

  it.each([
    "components/contracts/edit-contract-client.tsx",
    "components/facility/contracts/contract-terms-page-client.tsx",
  ])("%s does not hand-roll ledger invalidations", (p) => {
    const s = readFileSync(join(ROOT, p), "utf8")
    expect(s).not.toMatch(/queryKey:\s*queryKeys\.contracts\.(rebates|periods|accrualTimeline|capitalScheduleBase)/)
  })
})
