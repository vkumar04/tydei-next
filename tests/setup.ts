import { config } from "dotenv"
import { vi } from "vitest"
config({ path: ".env", override: false })
delete process.env.TYPESAFE_API_KEY

const SUPER_CTX = { tier: "super" as const, side: "facility" as const }
vi.mock("@/lib/actions/auth-permissions", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/actions/auth-permissions")>()
  return {
    ...actual,
    getCurrentAccessContext: vi.fn().mockResolvedValue(SUPER_CTX),
    requireCan: vi.fn().mockResolvedValue(SUPER_CTX),
    requireCanMutate: vi.fn().mockResolvedValue(SUPER_CTX),
  }
})

vi.mock("next/server", async (importActual) => {
  const actual = await importActual<typeof import("next/server")>()
  return { ...actual, connection: vi.fn().mockResolvedValue(undefined) }
})

vi.mock("next/cache", async (importActual) => {
  const actual = await importActual<typeof import("next/cache")>()
  return {
    ...actual,
    cacheLife: vi.fn(),
    cacheTag: vi.fn(),
    updateTag: vi.fn(),
    revalidateTag: vi.fn(),
    revalidatePath: vi.fn(),
  }
})
