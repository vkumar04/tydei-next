import type { Client } from "pg"
import { facilityIdByName, withDb } from "./db"
import type { Cell, CogFixtureRow } from "./upload-fixtures"
import { COG_HEADER } from "./upload-fixtures"

export const SCENARIO_VENDOR_PREFIX = "E2E Scn "
export const SCENARIO_CONTRACT_PREFIX = "e2e-scn-"
export const SCENARIO_PO_PREFIX = "PO-SCN-"
export const SCENARIO_CATEGORY = "E2E Scn Implants"
export const SCENARIO_SHARE_CATEGORY = "E2E Scn Share Category"

export interface Quarter {
  index: number
  start: Date
  end: Date
  mid: Date
  iso: string
}

export function openQuarterStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), Math.floor(now.getUTCMonth() / 3) * 3, 1))
}

export function completedQuarters(count = 3, now = new Date()): Quarter[] {
  const currentQuarterStart = Date.UTC(now.getUTCFullYear(), Math.floor(now.getUTCMonth() / 3) * 3, 1)
  const quarters: Quarter[] = []
  for (let i = count; i >= 1; i--) {
    const s = new Date(currentQuarterStart)
    s.setUTCMonth(s.getUTCMonth() - 3 * i)
    const start = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), 1))
    const end = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + 3, 0))
    const mid = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + 1, 15))
    quarters.push({ index: count - i, start, end, mid, iso: start.toISOString().slice(0, 10) })
  }
  return quarters
}

export type TermType =
  | "spend_rebate"
  | "volume_rebate"
  | "market_share"
  | "carve_out"
  | "po_rebate"
  | "payment_rebate"
export type RebateType = "percent_of_spend" | "fixed_rebate" | "fixed_rebate_per_unit"

export interface TierSpec {
  min: number
  max: number | null
  rebateType: RebateType
  value: number
  volume?: boolean
}

export interface TermSpec {
  termType: TermType
  method: "cumulative" | "marginal"
  categories?: string[]
  tiers: TierSpec[]
}

export interface PricingSpec {
  sku: string
  unitPrice: number
  carveOutPercent?: number
}

export interface CogLine {
  quarter: number | "open"
  vendor: string
  sku: string
  quantity: number
  unitCost: number
  category?: string
}

export interface ExpectedPeriod {
  quarter: number
  basis: number
  tier: number | null
  earned: number
}

export interface Scenario {
  key: string
  contractName: string
  vendor: string
  contractType: "usage" | "grouped"
  additionalVendors?: string[]
  term: TermSpec
  pricing?: PricingSpec[]
  cog?: CogLine[]
  purchaseOrders?: { quarter: number; count: number }[]
  invoices?: { quarter: number; count: number }[]
  expected: ExpectedPeriod[]
}

const V = (name: string) => `${SCENARIO_VENDOR_PREFIX}${name}`
const pct = (min: number, max: number | null, value: number): TierSpec => ({ min, max, rebateType: "percent_of_spend", value })
const fixed = (min: number, max: number | null, value: number): TierSpec => ({ min, max, rebateType: "fixed_rebate", value })
const perUnit = (min: number, max: number | null, value: number): TierSpec => ({ min, max, rebateType: "fixed_rebate_per_unit", value, volume: true })
const countTier = (min: number, max: number | null, value: number): TierSpec => ({ min, max, rebateType: "fixed_rebate_per_unit", value })

const priced = (...items: [string, number][]): PricingSpec[] => items.map(([sku, unitPrice]) => ({ sku, unitPrice }))

const PROD_STYLE_PERCENT_LADDER = [pct(0, 49_999, 0.02), pct(50_000, 99_999, 0.03)]
const FIXED_LADDER = [fixed(25_000, 74_999, 1_000), fixed(75_000, 199_999, 5_000), fixed(200_000, null, 12_000)]

export const SCENARIOS: Scenario[] = [
  {
    key: "spend-cumulative",
    contractName: "E2E Scn Spend Cumulative",
    vendor: V("Spend Cumulative"),
    contractType: "usage",
    term: { termType: "spend_rebate", method: "cumulative", tiers: [...PROD_STYLE_PERCENT_LADDER, pct(100_000, 149_999, 0.04)] },
    pricing: priced(["SC-1", 1_250], ["SC-2", 2_500], ["SC-3", 4_000]),
    cog: [
      { quarter: 0, vendor: V("Spend Cumulative"), sku: "SC-1", quantity: 20, unitCost: 1_250 },
      { quarter: 0, vendor: V("Spend Cumulative"), sku: "SC-2", quantity: 10, unitCost: 2_500 },
      { quarter: 1, vendor: V("Spend Cumulative"), sku: "SC-1", quantity: 1, unitCost: 49_999.5 },
      { quarter: 2, vendor: V("Spend Cumulative"), sku: "SC-3", quantity: 40, unitCost: 4_000 },
    ],
    expected: [
      { quarter: 0, basis: 50_000, tier: 2, earned: 50_000 * 0.03 },
      { quarter: 1, basis: 49_999.5, tier: 1, earned: 999.99 },
      { quarter: 2, basis: 160_000, tier: 3, earned: 160_000 * 0.04 },
    ],
  },
  {
    key: "spend-marginal",
    contractName: "E2E Scn Spend Marginal",
    vendor: V("Spend Marginal"),
    contractType: "usage",
    term: { termType: "spend_rebate", method: "marginal", tiers: [...PROD_STYLE_PERCENT_LADDER, pct(100_000, null, 0.04)] },
    pricing: priced(["SM-1", 10_000], ["SM-2", 25_000]),
    cog: [
      { quarter: 0, vendor: V("Spend Marginal"), sku: "SM-1", quantity: 12, unitCost: 10_000 },
      { quarter: 1, vendor: V("Spend Marginal"), sku: "SM-1", quantity: 5, unitCost: 10_000 },
      { quarter: 2, vendor: V("Spend Marginal"), sku: "SM-2", quantity: 3, unitCost: 25_000 },
    ],
    expected: [
      { quarter: 0, basis: 120_000, tier: 3, earned: 50_000 * 0.02 + 50_000 * 0.03 + 20_000 * 0.04 },
      { quarter: 1, basis: 50_000, tier: 2, earned: 50_000 * 0.02 },
      { quarter: 2, basis: 75_000, tier: 2, earned: 50_000 * 0.02 + 25_000 * 0.03 },
    ],
  },
  {
    key: "fixed",
    contractName: "E2E Scn Fixed Rebate",
    vendor: V("Fixed Rebate"),
    contractType: "usage",
    term: {
      termType: "spend_rebate",
      method: "cumulative",
      tiers: FIXED_LADDER,
    },
    pricing: priced(["FX-1", 5_000]),
    cog: [
      { quarter: 0, vendor: V("Fixed Rebate"), sku: "FX-1", quantity: 6, unitCost: 5_000 },
      { quarter: 1, vendor: V("Fixed Rebate"), sku: "FX-1", quantity: 16, unitCost: 5_000 },
      { quarter: 2, vendor: V("Fixed Rebate"), sku: "FX-1", quantity: 2, unitCost: 5_000 },
    ],
    expected: [
      { quarter: 0, basis: 30_000, tier: 1, earned: 1_000 },
      { quarter: 1, basis: 80_000, tier: 2, earned: 5_000 },
      { quarter: 2, basis: 10_000, tier: 0, earned: 0 },
    ],
  },
  {
    key: "fixed-open-quarter",
    contractName: "E2E Scn Fixed Open Quarter",
    vendor: V("Fixed Open Quarter"),
    contractType: "usage",
    term: { termType: "spend_rebate", method: "cumulative", tiers: FIXED_LADDER },
    pricing: priced(["FO-1", 5_000]),
    cog: [{ quarter: "open", vendor: V("Fixed Open Quarter"), sku: "FO-1", quantity: 16, unitCost: 5_000 }],
    expected: [],
  },
  {
    key: "volume-cumulative",
    contractName: "E2E Scn Volume Cumulative",
    vendor: V("Volume Cumulative"),
    contractType: "usage",
    term: { termType: "volume_rebate", method: "cumulative", tiers: [perUnit(0, 9, 10), perUnit(10, 24, 15), perUnit(25, null, 20)] },
    pricing: priced(["VC-1", 100]),
    cog: [
      { quarter: 0, vendor: V("Volume Cumulative"), sku: "VC-1", quantity: 10, unitCost: 100 },
      { quarter: 1, vendor: V("Volume Cumulative"), sku: "VC-1", quantity: 24, unitCost: 100 },
      { quarter: 2, vendor: V("Volume Cumulative"), sku: "VC-1", quantity: 30, unitCost: 100 },
    ],
    expected: [
      { quarter: 0, basis: 10, tier: 2, earned: 10 * 15 },
      { quarter: 1, basis: 24, tier: 2, earned: 24 * 15 },
      { quarter: 2, basis: 30, tier: 3, earned: 30 * 20 },
    ],
  },
  {
    key: "volume-marginal",
    contractName: "E2E Scn Volume Marginal",
    vendor: V("Volume Marginal"),
    contractType: "usage",
    term: { termType: "volume_rebate", method: "marginal", tiers: [perUnit(0, 9, 10), perUnit(10, 24, 15), perUnit(25, null, 20)] },
    pricing: priced(["VM-1", 100]),
    cog: [{ quarter: 0, vendor: V("Volume Marginal"), sku: "VM-1", quantity: 30, unitCost: 100 }],
    expected: [{ quarter: 0, basis: 30, tier: 3, earned: 10 * 10 + 15 * 15 + 5 * 20 }],
  },
  {
    key: "carve-out",
    contractName: "E2E Scn Carve Out",
    vendor: V("Carve Out"),
    contractType: "usage",
    term: { termType: "carve_out", method: "cumulative", tiers: [] },
    pricing: [
      { sku: "CO-100", unitPrice: 100, carveOutPercent: 0.05 },
      { sku: "co-100 ", unitPrice: 100, carveOutPercent: 0.05 },
      { sku: "Co -100", unitPrice: 100, carveOutPercent: 0.05 },
      { sku: "CO-200", unitPrice: 200, carveOutPercent: 0.1 },
    ],
    cog: [
      { quarter: 0, vendor: V("Carve Out"), sku: "CO-100", quantity: 10, unitCost: 100 },
      { quarter: 0, vendor: V("Carve Out"), sku: "CO-200", quantity: 5, unitCost: 200 },
      { quarter: 1, vendor: V("Carve Out"), sku: "co-100", quantity: 20, unitCost: 100 },
      { quarter: 1, vendor: V("Carve Out"), sku: "CO-999", quantity: 1, unitCost: 500 },
    ],
    expected: [
      { quarter: 0, basis: 2_000, tier: null, earned: 1_000 * 0.05 + 1_000 * 0.1 },
      { quarter: 1, basis: 2_000, tier: null, earned: 2_000 * 0.05 },
    ],
  },
  {
    key: "grouped",
    contractName: "E2E Scn Grouped",
    vendor: V("Grouped Primary"),
    contractType: "grouped",
    additionalVendors: [V("Grouped Partner")],
    term: { termType: "spend_rebate", method: "cumulative", tiers: [pct(0, 9_999, 0.01), pct(10_000, null, 0.03)] },
    pricing: priced(["GP-1", 5_000]),
    cog: [
      { quarter: 0, vendor: V("Grouped Partner"), sku: "GP-1", quantity: 4, unitCost: 5_000 },
      { quarter: 1, vendor: V("Grouped Partner"), sku: "GP-1", quantity: 1, unitCost: 5_000 },
    ],
    expected: [
      { quarter: 0, basis: 20_000, tier: 2, earned: 20_000 * 0.03 },
      { quarter: 1, basis: 5_000, tier: 1, earned: 5_000 * 0.01 },
    ],
  },
  {
    key: "market-share",
    contractName: "E2E Scn Market Share",
    vendor: V("Share Vendor"),
    contractType: "usage",
    term: {
      termType: "market_share",
      method: "cumulative",
      categories: [SCENARIO_SHARE_CATEGORY],
      tiers: [pct(40, 59.99, 0.01), pct(60, null, 0.02)],
    },
    pricing: priced(["MS-1", 10_000]),
    cog: [
      { quarter: 0, vendor: V("Share Vendor"), sku: "MS-1", quantity: 6, unitCost: 10_000, category: SCENARIO_SHARE_CATEGORY },
      { quarter: 0, vendor: V("Share Rival"), sku: "MR-1", quantity: 4, unitCost: 10_000, category: SCENARIO_SHARE_CATEGORY },
      { quarter: 1, vendor: V("Share Vendor"), sku: "MS-1", quantity: 3, unitCost: 10_000, category: SCENARIO_SHARE_CATEGORY },
      { quarter: 1, vendor: V("Share Rival"), sku: "MR-1", quantity: 7, unitCost: 10_000, category: SCENARIO_SHARE_CATEGORY },
      { quarter: 2, vendor: V("Share Vendor"), sku: "MS-1", quantity: 9, unitCost: 5_000, category: SCENARIO_SHARE_CATEGORY },
      { quarter: 2, vendor: V("Share Rival"), sku: "MR-1", quantity: 11, unitCost: 5_000, category: SCENARIO_SHARE_CATEGORY },
    ],
    expected: [
      { quarter: 0, basis: 60, tier: 2, earned: 60_000 * 0.02 },
      { quarter: 2, basis: 45, tier: 1, earned: 45_000 * 0.01 },
    ],
  },
  {
    key: "po-rebate",
    contractName: "E2E Scn PO Rebate",
    vendor: V("PO Rebate"),
    contractType: "usage",
    term: { termType: "po_rebate", method: "cumulative", tiers: [countTier(0, 2, 25), countTier(3, null, 40)] },
    purchaseOrders: [
      { quarter: 0, count: 3 },
      { quarter: 1, count: 2 },
    ],
    expected: [
      { quarter: 0, basis: 3, tier: 2, earned: 3 * 40 },
      { quarter: 1, basis: 2, tier: 1, earned: 2 * 25 },
    ],
  },
  {
    key: "payment-rebate",
    contractName: "E2E Scn Invoice Rebate",
    vendor: V("Invoice Rebate"),
    contractType: "usage",
    term: { termType: "payment_rebate", method: "cumulative", tiers: [countTier(0, 1, 30), countTier(2, null, 50)] },
    invoices: [
      { quarter: 0, count: 2 },
      { quarter: 1, count: 1 },
    ],
    expected: [
      { quarter: 0, basis: 2, tier: 2, earned: 2 * 50 },
      { quarter: 1, basis: 1, tier: 1, earned: 1 * 30 },
    ],
  },
]

export const FIXED_PERFORMANCE_EXPECTED = {
  openQuarterSpend: 0,
  rebateAtCurrentSpend: 0,
  maxAtTopTier: 12_000,
  missed: 12_000 - 0,
  additionalSpendForTopTier: 200_000 - 0,
}

export const FIXED_OPEN_QUARTER_EXPECTED = {
  openQuarterSpend: 16 * 5_000,
  tier: 2,
  rebateAtCurrentSpend: 5_000,
  maxAtTopTier: 12_000,
  missed: 12_000 - 5_000,
  additionalSpendForTopTier: 200_000 - 16 * 5_000,
}

export function scenario(key: string): Scenario {
  const s = SCENARIOS.find((x) => x.key === key)
  if (!s) throw new Error(`unknown scenario ${key}`)
  return s
}

export function scenarioVendors(): string[] {
  const names = new Set<string>()
  for (const s of SCENARIOS) {
    names.add(s.vendor)
    for (const v of s.additionalVendors ?? []) names.add(v)
    for (const l of s.cog ?? []) names.add(l.vendor)
  }
  return [...names]
}

export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10)
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100
}

export function expectedTotal(s: Scenario): number {
  return round2(s.expected.reduce((a, e) => a + e.earned, 0))
}

export function cogRowsFor(scenarios: Scenario[], quarters: Quarter[]): CogFixtureRow[] {
  const rows: CogFixtureRow[] = []
  let n = 0
  for (const s of scenarios) {
    for (const l of s.cog ?? []) {
      n++
      rows.push({
        po: `${SCENARIO_PO_PREFIX}${s.key.toUpperCase()}-${String(n).padStart(3, "0")}`,
        date: l.quarter === "open" ? openQuarterStart() : quarters[l.quarter]!.mid,
        vendorItemNo: l.sku,
        description: `${s.contractName} item ${l.sku.trim()}`,
        vendor: l.vendor,
        category: l.category ?? SCENARIO_CATEGORY,
        quantity: l.quantity,
        unitCost: l.unitCost,
      })
    }
  }
  return rows
}

export function scenarioCogMatrix(rows: CogFixtureRow[]): Cell[][] {
  return [
    COG_HEADER,
    ...rows.map((r) => [r.po, r.date, r.vendorItemNo, r.description, r.vendor, r.category, r.quantity, r.unitCost, round2(r.quantity * r.unitCost)]),
  ]
}

export function contractIdFor(s: Scenario): string {
  return `${SCENARIO_CONTRACT_PREFIX}${s.key}`
}

interface ForeignKey {
  child: string
  column: string
  childHasId: boolean
}

const fkCache = new Map<string, ForeignKey[]>()

async function foreignKeysTo(c: Client, table: string): Promise<ForeignKey[]> {
  const cached = fkCache.get(table)
  if (cached) return cached
  const { rows } = await c.query(
    `select kcu.table_name as child, kcu.column_name as column,
            exists (select 1 from information_schema.columns col
                     where col.table_schema = kcu.table_schema and col.table_name = kcu.table_name and col.column_name = 'id') as "childHasId"
       from information_schema.referential_constraints rc
       join information_schema.key_column_usage kcu
         on kcu.constraint_name = rc.constraint_name and kcu.constraint_schema = rc.constraint_schema
       join information_schema.constraint_column_usage ccu
         on ccu.constraint_name = rc.unique_constraint_name and ccu.constraint_schema = rc.unique_constraint_schema
      where ccu.table_schema = 'public' and ccu.table_name = $1 and ccu.column_name = 'id'`,
    [table],
  )
  const fks = rows as ForeignKey[]
  fkCache.set(table, fks)
  return fks
}

export async function purgeRows(c: Client, table: string, ids: string[], depth = 0): Promise<void> {
  if (ids.length === 0) return
  if (depth > 8) throw new Error(`purgeRows recursion too deep at ${table}`)
  for (const fk of await foreignKeysTo(c, table)) {
    if (fk.child === table) continue
    if (fk.childHasId) {
      const { rows } = await c.query(`select id from "${fk.child}" where "${fk.column}" = any($1::text[])`, [ids])
      await purgeRows(c, fk.child, rows.map((r: { id: string }) => r.id), depth + 1)
    } else {
      await c.query(`delete from "${fk.child}" where "${fk.column}" = any($1::text[])`, [ids])
    }
  }
  await c.query(`delete from "${table}" where id = any($1::text[])`, [ids])
}

export async function cleanupScenarios(): Promise<void> {
  await withDb(async (c) => {
    const contracts = await c.query(`select id from contract where id like $1 or name like 'E2E Scn %'`, [`${SCENARIO_CONTRACT_PREFIX}%`])
    await purgeRows(c, "contract", contracts.rows.map((r: { id: string }) => r.id))
    const vendors = await c.query(`select id from vendor where name like $1`, [`${SCENARIO_VENDOR_PREFIX}%`])
    await purgeRows(c, "vendor", vendors.rows.map((r: { id: string }) => r.id))
    const cog = await c.query(`select id from cog_record where "poNumber" like $1`, [`${SCENARIO_PO_PREFIX}%`])
    await purgeRows(c, "cog_record", cog.rows.map((r: { id: string }) => r.id))
    const categories = await c.query(`select id from product_category where name like 'E2E Scn %'`)
    await purgeRows(c, "product_category", categories.rows.map((r: { id: string }) => r.id))
  })
}

export async function createScenarioFixtures(scenarios: Scenario[], quarters: Quarter[]): Promise<void> {
  const facilityId = await facilityIdByName()
  const start = quarters[0]!.start
  const effective = isoDate(start)
  const expiration = isoDate(new Date(Date.UTC(start.getUTCFullYear() + 3, start.getUTCMonth(), 0)))
  await withDb(async (c) => {
    const vendorIds = new Map<string, string>()
    for (const name of scenarioVendors()) {
      const id = `e2e-scn-v-${name.slice(SCENARIO_VENDOR_PREFIX.length).toLowerCase().replace(/[^a-z0-9]+/g, "-")}`
      await c.query(`insert into vendor (id, name, status, "updatedAt") values ($1, $2, 'active', now())`, [id, name])
      vendorIds.set(name, id)
    }
    for (const s of scenarios) {
      const contractId = contractIdFor(s)
      await c.query(
        `insert into contract (id, name, "vendorId", "facilityId", "contractType", status, "effectiveDate", "expirationDate",
                               "isGrouped", "additionalVendorIds", "updatedAt")
         values ($1, $2, $3, $4, $5, 'active', $6, $7, $8, $9, now())`,
        [
          contractId,
          s.contractName,
          vendorIds.get(s.vendor),
          facilityId,
          s.contractType,
          effective,
          expiration,
          s.contractType === "grouped",
          (s.additionalVendors ?? []).map((v) => vendorIds.get(v)),
        ],
      )
      const termId = `${contractId}-term`
      await c.query(
        `insert into contract_term (id, "contractId", "termName", "termType", "evaluationPeriod", "appliesTo", "rebateMethod",
                                    "effectiveStart", "effectiveEnd", categories, "updatedAt")
         values ($1, $2, $3, $4, 'quarterly', $5, $6, $7, $8, $9, now())`,
        [
          termId,
          contractId,
          `${s.contractName} term`,
          s.term.termType,
          s.term.categories?.length ? "specific_category" : "all_products",
          s.term.method,
          effective,
          expiration,
          s.term.categories ?? [],
        ],
      )
      for (const [i, t] of s.term.tiers.entries()) {
        await c.query(
          `insert into contract_tier (id, "termId", "tierNumber", "tierName", "spendMin", "spendMax", "volumeMin", "volumeMax",
                                      "marketShareMin", "marketShareMax", "rebateType", "rebateValue")
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            `${termId}-t${i + 1}`,
            termId,
            i + 1,
            `Tier ${i + 1}`,
            t.volume ? 0 : t.min,
            t.volume ? null : t.max,
            t.volume ? t.min : null,
            t.volume ? t.max : null,
            s.term.termType === "market_share" ? t.min : null,
            s.term.termType === "market_share" ? t.max : null,
            t.rebateType,
            t.value,
          ],
        )
      }
      for (const [i, p] of (s.pricing ?? []).entries()) {
        await c.query(
          `insert into contract_pricing (id, "contractId", "vendorItemNo", description, category, "unitPrice", "carveOutPercent", "createdAt")
           values ($1, $2, $3, $4, $5, $6, $7, now() - make_interval(secs => $8))`,
          [`${contractId}-p${i + 1}`, contractId, p.sku, `${s.contractName} ${p.sku.trim()}`, SCENARIO_CATEGORY, p.unitPrice, p.carveOutPercent ?? null, 100 - i],
        )
      }
      for (const po of s.purchaseOrders ?? []) {
        const rows: { suffix: string; status: string; lineContractId: string | null }[] = [
          ...Array.from({ length: po.count }, (_, k) => ({
            suffix: String(k),
            status: "approved",
            lineContractId: contractId,
          })),
          { suffix: "cancelled", status: "cancelled", lineContractId: contractId },
          { suffix: "offcontract", status: "approved", lineContractId: null },
        ]
        for (const [k, row] of rows.entries()) {
          const day = new Date(quarters[po.quarter]!.mid)
          day.setUTCDate(day.getUTCDate() + k)
          const poId = `${contractId}-po-${po.quarter}-${row.suffix}`
          await c.query(
            `insert into purchase_order (id, "poNumber", "facilityId", "vendorId", "contractId", "orderDate", "totalCost", status, "isOffContract", "updatedAt")
             values ($1, $2, $3, $4, $5, $6, 1000, $7::"POStatus", $8, now())`,
            [poId, `${SCENARIO_PO_PREFIX}${s.key.toUpperCase()}-Q${po.quarter}-${row.suffix}`, facilityId, vendorIds.get(s.vendor), row.lineContractId, isoDate(day), row.status, row.lineContractId === null],
          )
          await c.query(
            `insert into po_line_item (id, "purchaseOrderId", "vendorItemNo", "inventoryDescription", quantity, "unitPrice", "extendedPrice", "isOffContract", "contractId")
             values ($1, $2, $3, 'SCENARIO PO LINE', 1, 1000, 1000, $4, $5)`,
            [`${poId}-l1`, poId, row.lineContractId ? "SCN-PO-ON" : "SCN-PO-OFF-CONTRACT", row.lineContractId === null, row.lineContractId],
          )
        }
      }
    }
  })
}

export interface PersistedRebate {
  start: string
  end: string
  earned: number
  collected: number
  notes: string
}

export async function rebatesFor(contractId: string): Promise<PersistedRebate[]> {
  return withDb(async (c) => {
    const { rows } = await c.query(
      `select "payPeriodStart"::date::text as start, "payPeriodEnd"::date::text as "end", "rebateEarned"::float as earned,
              "rebateCollected"::float as collected, coalesce(notes, '') as notes
         from rebate where "contractId" = $1 order by "payPeriodStart", notes`,
      [contractId],
    )
    return rows as PersistedRebate[]
  })
}

export function tierFromNotes(notes: string): number | null {
  const m = /tier (\d+)/.exec(notes)
  return m ? Number(m[1]) : null
}

export const CHUNKED_PRICING = {
  chunkSize: 2_000,
  uniqueItems: 2_400,
  crossChunkDuplicates: [
    { firstIndex: 10, sku: "px-ch-00010 ", unitPrice: 777.77 },
    { firstIndex: 1_999, sku: "PX-CH-01999", unitPrice: 555.55 },
  ],
  inChunkDuplicate: { firstIndex: 2_100, sku: "Px-Ch-02100", unitPrice: 333.33 },
}

export interface ChunkedPricingRow {
  sku: string
  description: string
  listPrice: number
  unitPrice: number
  category: string
}

export function chunkedPricingRows(): ChunkedPricingRow[] {
  const rows: ChunkedPricingRow[] = []
  for (let i = 0; i < CHUNKED_PRICING.uniqueItems; i++) {
    const list = 100 + (i % 900)
    rows.push({
      sku: `PX-CH-${String(i).padStart(5, "0")}`,
      description: `Chunked Pricing Item ${i}`,
      listPrice: list,
      unitPrice: round2(list * 0.8),
      category: SCENARIO_CATEGORY,
    })
  }
  for (const d of CHUNKED_PRICING.crossChunkDuplicates) {
    rows.push({ sku: d.sku, description: `Chunked Pricing Item ${d.firstIndex} restated`, listPrice: 1_000, unitPrice: d.unitPrice, category: SCENARIO_CATEGORY })
  }
  const dup = CHUNKED_PRICING.inChunkDuplicate
  rows.push({ sku: dup.sku, description: `Chunked Pricing Item ${dup.firstIndex} restated`, listPrice: 1_000, unitPrice: dup.unitPrice, category: SCENARIO_CATEGORY })
  return rows
}

export function chunkedPricingMatrix(rows: ChunkedPricingRow[]): Cell[][] {
  return [
    ["Vendor Item No", "Description", "List Price", "Contract Price", "Category", "UOM"],
    ...rows.map((r) => [r.sku, r.description, r.listPrice, r.unitPrice, r.category, "EA"]),
  ]
}

export function expectedChunkedPricing(): Map<string, { sku: string; unitPrice: number }> {
  const out = new Map<string, { sku: string; unitPrice: number }>()
  for (const r of chunkedPricingRows()) out.set(r.sku.trim().toUpperCase(), { sku: r.sku.trim(), unitPrice: r.unitPrice })
  return out
}
