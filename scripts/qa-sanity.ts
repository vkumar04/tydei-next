import { prisma } from "../lib/db"
import { pricedCaseFields, resolveCaseReimbursement } from "../lib/case-costing/cpt-rate-map"
import { reimbursementBasisSplit } from "../lib/case-costing/priced-margin"
import { loadPayorRateSchedule } from "../lib/case-costing/payor-rate-schedule"
import { ContractType, RebateMethod } from "../lib/generated/prisma/enums"

type Invariant = {
  name: string
  describe: string
  check: () => Promise<{ ok: true } | { ok: false; detail: string }>
}

const GREEN = "\x1b[32m"
const RED = "\x1b[31m"
const YELLOW = "\x1b[33m"
const DIM = "\x1b[2m"
const RESET = "\x1b[0m"

async function getDemoFacility() {
  const facility = await prisma.facility.findFirst({
    where: { name: "Lighthouse Surgical Center" },
    select: { id: true, name: true },
  })
  if (!facility) {
    throw new Error(
      "Seed is missing the Lighthouse Surgical Center facility. Run `ALLOW_SEED=1 bun run db:seed`.",
    )
  }
  return facility
}

const APPLIES_TO_DOMAIN = [
  "all_products",
  "specific_category",
  "specific_items",
] as const
const EVALUATION_PERIOD_DOMAIN = ["annual", "monthly", "quarterly"] as const
const PAYMENT_TIMING_DOMAIN = [
  "monthly",
  "quarterly",
  "semi_annual",
  "annual",
] as const

const SCHEMA_ENUMS = {
  RebateMethod: Object.values(RebateMethod),
  ContractType: Object.values(ContractType),
} as const

function schemaEnumValues(enumName: keyof typeof SCHEMA_ENUMS): readonly string[] {
  const values = SCHEMA_ENUMS[enumName]
  if (!values) {
    throw new Error(`No enum values registered for "${enumName}"`)
  }
  return values
}

function coverageTable(
  label: string,
  expected: readonly string[],
  seen: Set<string>,
): { ok: true } | { ok: false; detail: string } {
  const missing = expected.filter((v) => !seen.has(v))
  if (missing.length === 0) return { ok: true }
  const lines: string[] = []
  lines.push(`${label} is missing: ${missing.join(", ")}`)
  lines.push(`  expected: ${expected.join(", ")}`)
  lines.push(`  seen:     ${[...seen].sort().join(", ") || "(none)"}`)
  return { ok: false, detail: lines.join("\n    ") }
}

const invariants: Invariant[] = [
  {
    name: "demo-facility-exists",
    describe: "Lighthouse Surgical Center facility is seeded",
    async check() {
      const f = await prisma.facility.findFirst({
        where: { name: "Lighthouse Surgical Center" },
        select: { id: true },
      })
      return f
        ? { ok: true }
        : { ok: false, detail: "Run `ALLOW_SEED=1 bun run db:seed`" }
    },
  },

  {
    name: "demo-users-exist",
    describe: "demo-facility@tydei.com / demo-vendor@tydei.com / demo-admin@tydei.com all exist",
    async check() {
      const users = await prisma.user.findMany({
        where: {
          email: {
            in: [
              "demo-facility@tydei.com",
              "demo-vendor@tydei.com",
              "demo-admin@tydei.com",
            ],
          },
        },
        select: { email: true },
      })
      if (users.length !== 3) {
        return {
          ok: false,
          detail: `Found ${users.length}/3 demo users. Missing: ${[
            "demo-facility@tydei.com",
            "demo-vendor@tydei.com",
            "demo-admin@tydei.com",
          ]
            .filter((e) => !users.some((u) => u.email === e))
            .join(", ")}`,
        }
      }
      return { ok: true }
    },
  },

  {
    name: "active-contracts-with-tiers",
    describe: "demo facility has ≥3 active/expiring contracts with tier structure",
    async check() {
      const facility = await getDemoFacility()
      const contracts = await prisma.contract.findMany({
        where: {
          OR: [
            { facilityId: facility.id },
            { contractFacilities: { some: { facilityId: facility.id } } },
          ],
          status: { in: ["active", "expiring"] },
          terms: { some: { tiers: { some: {} } } },
        },
        select: { id: true, name: true },
      })
      if (contracts.length < 3) {
        return {
          ok: false,
          detail: `Only ${contracts.length} contract(s) with tiers. Rebate optimizer will show "No data coming up". Check prisma/seeds/contracts.ts.`,
        }
      }
      return { ok: true }
    },
  },

  {
    name: "on-contract-spend",
    describe: "≥$500k of COG spend matches an active contract's vendor",
    async check() {
      const facility = await getDemoFacility()
      const agg = await prisma.cOGRecord.aggregate({
        where: {
          facilityId: facility.id,
          vendor: {
            contracts: {
              some: {
                status: { in: ["active", "expiring"] },
                OR: [
                  { facilityId: facility.id },
                  { contractFacilities: { some: { facilityId: facility.id } } },
                ],
              },
            },
          },
        },
        _sum: { extendedPrice: true },
      })
      const spend = Number(agg._sum.extendedPrice ?? 0)
      if (spend < 500_000) {
        return {
          ok: false,
          detail: `On-contract spend is $${spend.toFixed(
            0,
          )}. Dashboard "On Contract %" card will look broken. Verify seedCOGForContracts is running and contract.facilityId or contractFacilities is populated.`,
        }
      }
      return { ok: true }
    },
  },

  {
    name: "earned-rebates",
    describe: "demo facility has ≥$10k in earned rebates (from Rebate or ContractPeriod tables)",
    async check() {
      const facility = await getDemoFacility()
      const [rebateAgg, periodAgg] = await Promise.all([
        prisma.rebate.aggregate({
          where: { facilityId: facility.id },
          _sum: { rebateEarned: true },
        }),
        prisma.contractPeriod.aggregate({
          where: { facilityId: facility.id },
          _sum: { rebateEarned: true },
        }),
      ])
      const fromRebates = Number(rebateAgg._sum.rebateEarned ?? 0)
      const fromPeriods = Number(periodAgg._sum.rebateEarned ?? 0)
      const total = Math.max(fromRebates, fromPeriods)
      if (total < 10_000) {
        return {
          ok: false,
          detail: `Only $${total.toFixed(
            0,
          )} earned rebates. Dashboard "Rebates Earned" card will read $0. Verify seedCOGForContracts is generating ContractPeriod + Rebate rows.`,
        }
      }
      return { ok: true }
    },
  },

  {
    name: "pricing-file-category-coverage",
    describe: "≥50% of COG rows can resolve a category via pricing file match",
    async check() {
      const facility = await getDemoFacility()
      const totalCog = await prisma.cOGRecord.count({
        where: { facilityId: facility.id },
      })
      if (totalCog === 0) {
        return { ok: false, detail: "No COG records at demo facility." }
      }

      const withInlineCategory = await prisma.cOGRecord.count({
        where: {
          facilityId: facility.id,
          category: { not: null, notIn: ["", "Uncategorized"] },
        },
      })

      const pricingMatched = await prisma.$queryRaw<[{ count: bigint }]>`
        SELECT COUNT(DISTINCT cr.id)::bigint AS count
        FROM cog_record cr
        INNER JOIN pricing_file pf
          ON pf."vendorId" = cr."vendorId"
          AND pf."vendorItemNo" = cr."vendorItemNo"
          AND pf.category IS NOT NULL
        WHERE cr."facilityId" = ${facility.id}
      `.then((r) => Number(r[0]?.count ?? 0))

      const viaContract = await prisma.cOGRecord.count({
        where: {
          facilityId: facility.id,
          category: null,
          vendor: {
            contracts: {
              some: {
                status: { in: ["active", "expiring"] },
                OR: [
                  { facilityId: facility.id },
                  { contractFacilities: { some: { facilityId: facility.id } } },
                ],
                productCategoryId: { not: null },
              },
            },
          },
        },
      })

      const approxResolved = Math.min(
        totalCog,
        withInlineCategory + pricingMatched + viaContract,
      )
      const coverage = approxResolved / totalCog
      if (coverage < 0.5) {
        return {
          ok: false,
          detail: `Only ${(coverage * 100).toFixed(
            1,
          )}% of ${totalCog} COG rows can resolve a category (inline: ${withInlineCategory}, pricing-file: ${pricingMatched}, contract: ${viaContract}). Spend by Category chart will show mostly "Uncategorized". Expand pricing file seed or ensure COG import matches pricing files.`,
        }
      }
      return { ok: true }
    },
  },

  {
    name: "no-orphan-cog-rows",
    describe: "<5% of facility's COG rows are missing vendorItemNo AND fileImportId",
    async check() {
      const facility = await getDemoFacility()
      const total = await prisma.cOGRecord.count({
        where: { facilityId: facility.id },
      })
      if (total === 0) return { ok: true }
      const orphans = await prisma.cOGRecord.count({
        where: {
          facilityId: facility.id,
          vendorItemNo: null,
          fileImportId: null,
        },
      })
      const pct = orphans / total
      if (pct >= 0.05) {
        return {
          ok: false,
          detail: `${orphans} of ${total} COG rows (${(pct * 100).toFixed(1)}%) are missing both vendorItemNo and fileImportId. These usually indicate aborted verify-against-oracle / e2e-synthetic runs that left bulk-created rows behind. Run \`ALLOW_SEED=1 bun run db:seed\` to clear, then investigate which script left them.`,
        }
      }
      return { ok: true }
    },
  },

  {
    name: "case-reimbursement-coverage",
    describe: "≥50% of cases can compute a reimbursement via payor CPT rate lookup",
    async check() {
      const facility = await getDemoFacility()
      const totalCases = await prisma.case.count({
        where: { facilityId: facility.id },
      })
      if (totalCases === 0) {
        return { ok: true }
      }

      const cptRateSchedule = await loadPayorRateSchedule(facility.id)

      const cases = await prisma.case.findMany({
        where: { facilityId: facility.id },
        include: { procedures: { select: { cptCode: true } } },
      })
      const priced = reimbursementBasisSplit(
        cases.map((c) => ({
          totalSpend: Number(c.totalSpend),
          ...pricedCaseFields(
            resolveCaseReimbursement(
              {
                storedReimbursement: Number(c.totalReimbursement),
                payorClass: c.payorClass,
                payorContractId: c.payorContractId,
                primaryCptCode: c.primaryCptCode,
                procedureCptCodes: c.procedures.map((p) => p.cptCode),
              },
              cptRateSchedule,
              c.dateOfSurgery,
            ),
          ),
        })),
      )
      const matchedCount = priced.pricedCaseCount
      const coverage = matchedCount / totalCases
      if (coverage < 0.5) {
        return {
          ok: false,
          detail: `Only ${matchedCount}/${totalCases} cases (${(
            coverage * 100
          ).toFixed(
            1,
          )}%) will produce a non-zero reimbursement. Case costing Margin table will look blank. Expand payor contract CPT coverage in prisma/seeds/payor-contracts.ts.`,
        }
      }
      return { ok: true }
    },
  },

  {
    name: "dashboard-recent-contracts",
    describe: "dashboard getRecentContracts returns ≥3 contracts",
    async check() {
      const facility = await getDemoFacility()
      const contracts = await prisma.contract.findMany({
        where: {
          OR: [
            { facilityId: facility.id },
            { contractFacilities: { some: { facilityId: facility.id } } },
          ],
        },
        take: 5,
      })
      if (contracts.length < 3) {
        return {
          ok: false,
          detail: `Only ${contracts.length} contracts visible to demo facility. Dashboard Recent Contracts card will look empty.`,
        }
      }
      return { ok: true }
    },
  },

  {
    name: "alerts-populated",
    describe: "demo facility has ≥5 alerts",
    async check() {
      const facility = await getDemoFacility()
      const count = await prisma.alert.count({
        where: { facilityId: facility.id },
      })
      if (count < 5) {
        return {
          ok: false,
          detail: `Only ${count} alerts. Alerts page and bell badge will look empty.`,
        }
      }
      return { ok: true }
    },
  },

  {
    name: "coverage-contract-term-appliesTo",
    describe: "ContractTerm.appliesTo covers all_products, specific_category (with categories), and specific_items",
    async check() {
      const terms = await prisma.contractTerm.findMany({
        select: { appliesTo: true, categories: true, referenceNumbers: true, products: { select: { id: true } } },
      })
      const seen = new Set<string>()
      for (const t of terms) {
        seen.add(t.appliesTo)
      }
      const base = coverageTable(
        "ContractTerm.appliesTo",
        APPLIES_TO_DOMAIN,
        seen,
      )
      if (!base.ok) return base

      const specificCatWithList = terms.filter(
        (t) => t.appliesTo === "specific_category" && t.categories.length >= 1,
      )
      if (specificCatWithList.length === 0) {
        return {
          ok: false,
          detail:
            "Found `specific_category` term(s) but none have `categories.length >= 1`. Category-scope math can't exercise.",
        }
      }
      const specificItems = terms.filter((t) => t.appliesTo === "specific_items")
      if (specificItems.length === 0) {
        return {
          ok: false,
          detail:
            "No `specific_items` terms seeded — covered by domain but not by concrete rows.",
        }
      }
      const itemBound = specificItems.filter(
        (t) => t.referenceNumbers.length > 0 || t.products.length > 0,
      )
      if (itemBound.length === 0) {
        return {
          ok: false,
          detail:
            "Found `specific_items` term(s) but none have `referenceNumbers` or ContractTermProduct rows to bind to.",
        }
      }
      return { ok: true }
    },
  },

  {
    name: "coverage-contract-term-evaluationPeriod",
    describe: `ContractTerm.evaluationPeriod covers ${EVALUATION_PERIOD_DOMAIN.join(", ")}`,
    async check() {
      const groups = await prisma.contractTerm.groupBy({
        by: ["evaluationPeriod"],
        _count: { _all: true },
      })
      const seen = new Set(groups.map((g) => g.evaluationPeriod))
      return coverageTable(
        "ContractTerm.evaluationPeriod",
        EVALUATION_PERIOD_DOMAIN,
        seen,
      )
    },
  },

  {
    name: "coverage-contract-term-paymentTiming",
    describe: `ContractTerm.paymentTiming covers ${PAYMENT_TIMING_DOMAIN.join(", ")}`,
    async check() {
      const groups = await prisma.contractTerm.groupBy({
        by: ["paymentTiming"],
        _count: { _all: true },
      })
      const seen = new Set(groups.map((g) => g.paymentTiming))
      return coverageTable(
        "ContractTerm.paymentTiming",
        PAYMENT_TIMING_DOMAIN,
        seen,
      )
    },
  },

  {
    name: "coverage-contract-term-rebateMethod",
    describe: `ContractTerm.rebateMethod covers every RebateMethod enum value (${schemaEnumValues("RebateMethod").join(", ")})`,
    async check() {
      const expected = schemaEnumValues("RebateMethod")
      const groups = await prisma.contractTerm.groupBy({
        by: ["rebateMethod"],
        _count: { _all: true },
      })
      const seen = new Set(groups.map((g) => String(g.rebateMethod)))
      return coverageTable("ContractTerm.rebateMethod", expected, seen)
    },
  },

  {
    name: "coverage-contract-contractType",
    describe: `Contract.contractType covers every ContractType enum value (${schemaEnumValues("ContractType").join(", ")})`,
    async check() {
      const expected = schemaEnumValues("ContractType")
      const groups = await prisma.contract.groupBy({
        by: ["contractType"],
        _count: { _all: true },
      })
      const seen = new Set(groups.map((g) => String(g.contractType)))
      return coverageTable("Contract.contractType", expected, seen)
    },
  },

  {
    name: "active-contracts-resolve-rebates-at-read-time",
    describe: "every active contract with tiers can compute non-zero spend OR rebates at read time",
    async check() {
      const facility = await getDemoFacility()
      const contracts = await prisma.contract.findMany({
        where: {
          OR: [
            { facilityId: facility.id },
            { contractFacilities: { some: { facilityId: facility.id } } },
          ],
          status: { in: ["active", "expiring"] },
          terms: { some: { tiers: { some: {} } } },
        },
        include: {
          periods: { select: { totalSpend: true, rebateEarned: true } },
          rebates: { select: { rebateEarned: true } },
        },
      })
      const empty: string[] = []
      for (const c of contracts) {
        const periodSpend = c.periods.reduce(
          (s, p) => s + Number(p.totalSpend),
          0,
        )
        const rebateEarned =
          c.periods.reduce((s, p) => s + Number(p.rebateEarned), 0) +
          c.rebates.reduce((s, r) => s + Number(r.rebateEarned), 0)

        let cogFallback = 0
        if (periodSpend === 0 && c.vendorId) {
          const cogAgg = await prisma.cOGRecord.aggregate({
            where: {
              facilityId: facility.id,
              vendorId: c.vendorId,
              transactionDate: {
                gte: new Date(c.effectiveDate),
                lte: new Date(c.expirationDate),
              },
            },
            _sum: { extendedPrice: true },
          })
          cogFallback = Number(cogAgg._sum.extendedPrice ?? 0)
        }

        if (periodSpend === 0 && rebateEarned === 0 && cogFallback === 0) {
          empty.push(c.name)
        }
      }
      if (empty.length > 0) {
        return {
          ok: false,
          detail: `${empty.length} contract(s) with tiers show no spend/rebates via ANY path: ${empty
            .slice(0, 3)
            .join(
              ", ",
            )}. Detail page Performance tab will be blank for these.`,
        }
      }
      return { ok: true }
    },
  },
]

async function main() {
  console.log(`\n${DIM}tydei qa-sanity — post-seed invariant check${RESET}\n`)

  let passed = 0
  let failed = 0
  const failures: { name: string; describe: string; detail: string }[] = []

  for (const inv of invariants) {
    try {
      const result = await inv.check()
      if (result.ok) {
        console.log(`${GREEN}✓${RESET} ${inv.name} ${DIM}— ${inv.describe}${RESET}`)
        passed++
      } else {
        console.log(`${RED}✗${RESET} ${inv.name} ${DIM}— ${inv.describe}${RESET}`)
        console.log(`  ${YELLOW}→ ${result.detail}${RESET}`)
        failed++
        failures.push({
          name: inv.name,
          describe: inv.describe,
          detail: result.detail,
        })
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.log(`${RED}✗${RESET} ${inv.name} ${DIM}— ${inv.describe}${RESET}`)
      console.log(`  ${RED}→ threw: ${msg}${RESET}`)
      failed++
      failures.push({ name: inv.name, describe: inv.describe, detail: msg })
    }
  }

  console.log(
    `\n${DIM}──────────────────────────────${RESET}\n${
      failed === 0 ? GREEN : RED
    }${passed}/${passed + failed} passing${RESET}\n`,
  )

  if (failed > 0) {
    console.log(`${RED}qa-sanity FAILED${RESET}\n`)
    for (const f of failures) {
      console.log(`  ${RED}${f.name}${RESET}: ${f.detail}`)
    }
    await prisma.$disconnect()
    process.exit(1)
  }

  const [appliesGroups, evalGroups, payGroups, methodGroups, typeGroups] = await Promise.all([
    prisma.contractTerm.groupBy({ by: ["appliesTo"], _count: { _all: true } }),
    prisma.contractTerm.groupBy({ by: ["evaluationPeriod"], _count: { _all: true } }),
    prisma.contractTerm.groupBy({ by: ["paymentTiming"], _count: { _all: true } }),
    prisma.contractTerm.groupBy({ by: ["rebateMethod"], _count: { _all: true } }),
    prisma.contract.groupBy({ by: ["contractType"], _count: { _all: true } }),
  ])
  const renderRow = (label: string, rows: { _count: { _all: number }; [k: string]: unknown }[], key: string) => {
    const cells = rows
      .map((r) => `${String(r[key])}=${r._count._all}`)
      .sort()
      .join("  ")
    return `  ${label.padEnd(32)} ${cells}`
  }
  console.log(`${DIM}seed-coverage matrix:${RESET}`)
  console.log(renderRow("ContractTerm.appliesTo", appliesGroups, "appliesTo"))
  console.log(renderRow("ContractTerm.evaluationPeriod", evalGroups, "evaluationPeriod"))
  console.log(renderRow("ContractTerm.paymentTiming", payGroups, "paymentTiming"))
  console.log(renderRow("ContractTerm.rebateMethod", methodGroups, "rebateMethod"))
  console.log(renderRow("Contract.contractType", typeGroups, "contractType"))
  console.log()

  console.log(`${GREEN}qa-sanity OK${RESET}\n`)
  await prisma.$disconnect()
  process.exit(0)
}

main().catch(async (err) => {
  console.error(err)
  await prisma.$disconnect()
  process.exit(1)
})
