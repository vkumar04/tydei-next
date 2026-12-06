import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"

const state = vi.hoisted(() => ({
  canMutate: true,
  canManageAll: false,
  assignable: undefined as
    | { divisions: { id: string; name: string; code: string; categories: string[] }[]; restricted: boolean }
    | undefined,
  queryEnabled: [] as boolean[],
}))

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: { enabled: boolean }) => {
    state.queryEnabled.push(opts.enabled)
    return { data: opts.enabled ? state.assignable : undefined }
  },
}))
vi.mock("@/hooks/use-toast-mutation", () => ({
  useToastMutation: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock("@/components/shared/auth/access-context", () => ({
  useCanMutate: () => state.canMutate,
  useCan: (perm: string) => (perm === "settings.manage" ? state.canManageAll : true),
}))
vi.mock("@/lib/actions/vendor-divisions", () => ({
  getAssignableVendorDivisions: vi.fn(),
  setContractVendorDivision: vi.fn(),
}))

import { ContractDivisionControl } from "@/components/vendor/contracts/contract-division-control"

const div = (id: string, name: string) => ({ id, name, code: id, categories: [] })

function render(division: { id: string; name: string } | null, isPrimaryVendor = true) {
  return renderToStaticMarkup(
    <ContractDivisionControl contractId="c-1" division={division} isPrimaryVendor={isPrimaryVendor} />,
  )
}

beforeEach(() => {
  state.canMutate = true
  state.canManageAll = false
  state.assignable = { divisions: [div("d-recon", "Recon"), div("d-spine", "Spine")], restricted: true }
  state.queryEnabled = []
})

describe("ContractDivisionControl", () => {
  it("gives a restricted user in two divisions the select on a contract in one of them", () => {
    const html = render({ id: "d-recon", name: "Recon" })
    expect(html).toContain('aria-label="Contract division"')
    expect(html).not.toContain("contract-division-badge")
  })

  it("shows only a badge on an undivisioned contract or a single-division user", () => {
    expect(render(null)).toBe("")
    state.assignable = { divisions: [div("d-recon", "Recon")], restricted: true }
    const html = render({ id: "d-recon", name: "Recon" })
    expect(html).toContain("contract-division-badge")
    expect(html).not.toContain('aria-label="Contract division"')
  })

  it("never loads divisions or shows the select for a read-only user", () => {
    state.canMutate = false
    const html = render({ id: "d-recon", name: "Recon" })
    expect(state.queryEnabled.every((e) => e === false)).toBe(true)
    expect(html).toContain("contract-division-badge")
  })

  it("never shows the select on a contract the vendor is only secondary on", () => {
    const html = render({ id: "d-recon", name: "Recon" }, false)
    expect(state.queryEnabled.every((e) => e === false)).toBe(true)
    expect(html).not.toContain('aria-label="Contract division"')
  })

  it("keeps the super user's select", () => {
    state.canManageAll = true
    state.assignable = { divisions: [div("d-recon", "Recon")], restricted: false }
    expect(render(null)).toContain('aria-label="Contract division"')
  })
})
