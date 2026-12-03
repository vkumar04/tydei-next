import dns from "node:dns"
import { PrismaClient } from "@/lib/generated/prisma/client"
import { Pool } from "pg"
import { PrismaPg } from "@prisma/adapter-pg"
import { clean } from "./seeds/clean"
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { isLoadedEnvFileName, seedGuardDecision, seedRefusalMessage, type SeedEnvFiles } from "./seed-guard"

dns.setDefaultResultOrder("ipv6first")
import { seedHealthSystems } from "./seeds/health-systems"
import { seedVendors } from "./seeds/vendors"
import { seedCategories } from "./seeds/categories"
import { seedUsers } from "./seeds/users"
import { seedContracts } from "./seeds/contracts"
import { seedContractPeriods } from "./seeds/contract-periods"
import { seedRebateAccruals } from "./seeds/rebates"
import { seedFeatureFlags } from "./seeds/feature-flags"
import { seedPayorContracts } from "./seeds/payor-contracts"
import { seedBenchmarks } from "./seeds/benchmarks"
import { seedPendingContracts } from "./seeds/pending-contracts"
import { seedCOGRecords } from "./seeds/cog-records"
import { seedCOGForContracts } from "./seeds/cog-for-contracts"
import { seedContractPricing } from "./seeds/contract-pricing"
import { seedPricingFiles } from "./seeds/pricing-files"
import { seedAlerts } from "./seeds/alerts"
import { seedPurchaseOrders } from "./seeds/purchase-orders"
import { seedInvoices } from "./seeds/invoices"
import { seedCases } from "./seeds/cases"
import { seedCrossVendorTieIns } from "./seeds/cross-vendor-tie-ins"

function loadedEnvFiles(dir: string): SeedEnvFiles {
  const files: Record<string, string> = {}
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && isLoadedEnvFileName(entry.name)) {
      files[entry.name] = readFileSync(path.join(dir, entry.name), "utf8")
    }
  }
  return files
}

const guard = seedGuardDecision(process.env, loadedEnvFiles(process.cwd()))
if (!guard.allowed) {
  console.error(seedRefusalMessage(guard.reason))
  process.exit(1)
}
console.info(guard.reason)

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  family: 0,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} as any)
const adapter = new PrismaPg(pool)
const prisma = new PrismaClient({ adapter })

async function main() {
  console.log("Seeding TYDEi database...\n")

  await clean(prisma)

  const { facilities } = await seedHealthSystems(prisma)
  const { vendors } = await seedVendors(prisma)
  const { categories } = await seedCategories(prisma)
  const { users } = await seedUsers(prisma, { facilities, vendors })
  const { contracts } = await seedContracts(prisma, { facilities, vendors, categories, users })

  await seedContractPeriods(prisma, { contracts, facilities })
  await seedPendingContracts(prisma, { vendors, facilities })

  await seedFeatureFlags(prisma, { facilities })
  await seedPayorContracts(prisma, { facilities })

  await seedBenchmarks(prisma)

  await seedContractPricing(prisma)
  await seedCOGRecords(prisma, { facilities, vendors })
  await seedCOGForContracts(prisma)
  await seedPricingFiles(prisma, { facilities, vendors })
  await seedAlerts(prisma, { facilities, vendors, contracts })
  await seedPurchaseOrders(prisma, { facilities, vendors })
  await seedInvoices(prisma, { facilities, vendors })
  await seedCases(prisma, { facilities })
  await seedCrossVendorTieIns(prisma, { facilities, vendors })
  await seedRebateAccruals(prisma)

  console.log("\nSeed complete!")
  console.log("  Demo logins:")
  console.log("    demo-facility@tydei.com / demo-facility-2024")
  console.log("    demo-vendor@tydei.com   / demo-vendor-2024")
  console.log("    demo-admin@tydei.com    / demo-admin-2024")
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error("Seed failed:", e)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
    await pool.end()
  })
