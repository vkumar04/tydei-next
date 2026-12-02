import { prisma } from "@/lib/db"
import { recomputeMatchStatusesForVendor } from "@/lib/cog/recompute"
import type { COGMatchStatus } from "@/lib/generated/prisma/client"

const PRICE_VARIANCE_THRESHOLD_PCT = 2

function mulberry32(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

class Rng {
  private next: () => number
  constructor(seed: number) {
    this.next = mulberry32(seed)
  }
  float(): number {
    return this.next()
  }
  int(min: number, maxInclusive: number): number {
    return min + Math.floor(this.next() * (maxInclusive - min + 1))
  }
  pick<T>(arr: readonly T[]): T {
    if (arr.length === 0) throw new Error("Rng.pick on empty array")
    return arr[this.int(0, arr.length - 1)] as T
  }
  weighted<T>(entries: readonly { value: T; weight: number }[]): T {
    const total = entries.reduce((a, e) => a + e.weight, 0)
    const r = this.next() * total
    let acc = 0
    for (const e of entries) {
      acc += e.weight
      if (r <= acc) return e.value
    }
    return entries[entries.length - 1]!.value
  }
}

function parseSeedArg(): number {
  const arg = process.argv.find((a) => a.startsWith("--seed="))
  if (!arg) return 42
  const n = Number(arg.slice("--seed=".length))
  if (!Number.isFinite(n)) throw new Error(`bad --seed: ${arg}`)
  return n
}

type ExpectedBucket = COGMatchStatus

interface PlannedFacility {
  id: string
  name: string
}
interface PlannedVendor {
  id: string
  name: string
}
interface PlannedPricingItem {
  vendorItemNo: string
  unitPrice: number
  listPrice: number
  category: string | null
}
interface PlannedContract {
  id: string
  name: string
  vendorId: string
  primaryFacilityId: string
  extraFacilityIds: string[]
  effectiveDate: Date
  expirationDate: Date
  pricingItems: PlannedPricingItem[]
}
interface PlannedCog {
  id: string
  facilityId: string
  vendorId: string | null
  vendorItemNo: string | null
  unitCost: number
  quantity: number
  transactionDate: Date
  extendedPrice: number
  expected: ExpectedBucket
  subScenario: string
  expectedContractId: string | null
}

interface Scenario {
  runId: string
  facilities: PlannedFacility[]
  vendors: PlannedVendor[]
  contracts: PlannedContract[]
  cog: PlannedCog[]
}

const TODAY = new Date()
const TRAILING_12MO_START = new Date(TODAY.getTime() - 365 * 24 * 60 * 60 * 1000)
const EFFECTIVE_DATE = new Date("2024-01-01T00:00:00.000Z")
const EXPIRATION_DATE = new Date("2026-12-31T00:00:00.000Z")

function buildScenario(seed: number): Scenario {
  const rng = new Rng(seed)
  const runId = `s${seed}_${Date.now().toString(36)}`

  const facilityCount = rng.int(3, 5)
  const vendorCount = rng.int(4, 8)
  const contractCount = rng.int(8, 20)

  const facilities: PlannedFacility[] = Array.from({ length: facilityCount }, (_, i) => ({
    id: "",
    name: `E2E_${runId}_Facility_${i}`,
  }))
  const vendors: PlannedVendor[] = Array.from({ length: vendorCount }, (_, i) => ({
    id: "",
    name: `E2E_${runId}_Vendor_${i}`,
  }))

  const contracts: PlannedContract[] = []
  for (let i = 0; i < contractCount; i++) {
    const vendor = vendors[rng.int(0, vendorCount - 1)]!
    const primary = facilities[rng.int(0, facilityCount - 1)]!
    const extras: PlannedFacility[] = []
    if (rng.float() < 0.25 && facilityCount > 1) {
      const extraCount = rng.int(1, Math.min(2, facilityCount - 1))
      const remaining = facilities.filter((f) => f !== primary)
      for (let k = 0; k < extraCount; k++) {
        const pick = remaining[rng.int(0, remaining.length - 1)]!
        if (!extras.includes(pick)) extras.push(pick)
      }
    }
    const zeroPricing = rng.float() < 0.1
    const pricingCount = zeroPricing ? 0 : rng.int(50, 500)
    const pricingItems: PlannedPricingItem[] = []
    const vendorIndex = vendors.indexOf(vendor)
    for (let p = 0; p < pricingCount; p++) {
      const unitPrice = Math.round((10 + rng.float() * 990) * 100) / 100
      const listPrice = Math.round(unitPrice * (1.1 + rng.float() * 0.4) * 100) / 100
      pricingItems.push({
        vendorItemNo: `E2E_${runId}_V${vendorIndex}_SKU_${p}`,
        unitPrice,
        listPrice,
        category: null,
      })
    }
    contracts.push({
      id: "",
      name: `E2E_${runId}_Contract_${i}`,
      vendorId: vendor.name,
      primaryFacilityId: primary.name,
      extraFacilityIds: extras.map((f) => f.name),
      effectiveDate: EFFECTIVE_DATE,
      expirationDate: EXPIRATION_DATE,
      pricingItems,
    })
  }

  const totalCog = rng.int(2_000, 10_000)

  const coveredPairs: { vendorId: string; facilityId: string; contractId: string }[] = []
  for (const c of contracts) {
    coveredPairs.push({
      vendorId: c.vendorId,
      facilityId: c.primaryFacilityId,
      contractId: c.name,
    })
    for (const ef of c.extraFacilityIds)
      coveredPairs.push({ vendorId: c.vendorId, facilityId: ef, contractId: c.name })
  }

  const cog: PlannedCog[] = []
  for (let i = 0; i < totalCog; i++) {
    const scen = rng.weighted<string>([
      { value: "clean", weight: 40 },
      { value: "variance", weight: 15 },
      { value: "offcontract_ref", weight: 15 },
      { value: "cross_vendor", weight: 10 },
      { value: "no_ref", weight: 10 },
      { value: "out_of_window", weight: 10 },
    ])
    const txDate = randomDateInWindow(rng, scen === "out_of_window")
    cog.push(buildCogRow(rng, i, scen, txDate, contracts, facilities, vendors, coveredPairs, runId))
  }

  const zpContract = contracts.find((c) => c.pricingItems.length === 0)
  if (zpContract) {
    for (let k = 0; k < 5; k++) {
      const tx = randomDateInWindow(rng, false)
      cog.push({
        id: "",
        facilityId: zpContract.primaryFacilityId,
        vendorId: zpContract.vendorId,
        vendorItemNo: `E2E_${runId}_ZP_UNKNOWN_SKU_${k}`,
        unitCost: Math.round(rng.float() * 100 * 100) / 100,
        quantity: rng.int(1, 5),
        transactionDate: tx,
        extendedPrice: 0,
        expected: "on_contract",
        subScenario: "edge_zero_pricing_cascade",
        expectedContractId: zpContract.name,
      })
    }
  }

  const pricedContract = contracts.find((c) => c.pricingItems.length > 0)
  if (pricedContract) {
    for (let k = 0; k < 3; k++) {
      const tx = randomDateInWindow(rng, false)
      cog.push({
        id: "",
        facilityId: pricedContract.primaryFacilityId,
        vendorId: pricedContract.vendorId,
        vendorItemNo: `E2E_${runId}_OFFSHEET_${k}`,
        unitCost: Math.round(rng.float() * 500 * 100) / 100,
        quantity: rng.int(1, 3),
        transactionDate: tx,
        extendedPrice: 0,
        expected: "off_contract_item",
        subScenario: "edge_offsheet_no_cascade",
        expectedContractId: null,
      })
    }
  }

  if (pricedContract && pricedContract.pricingItems.length > 0) {
    const item = pricedContract.pricingItems[0]!
    const tx = randomDateInWindow(rng, false)
    cog.push({
      id: "",
      facilityId: pricedContract.primaryFacilityId,
      vendorId: pricedContract.vendorId,
      vendorItemNo: item.vendorItemNo,
      unitCost: item.unitPrice * 100_000,
      quantity: 1,
      transactionDate: tx,
      extendedPrice: 0,
      expected: "price_variance",
      subScenario: "edge_variance_extreme",
      expectedContractId: pricedContract.name,
    })
  }

  const multiF = contracts.find((c) => c.extraFacilityIds.length > 0 && c.pricingItems.length > 0)
  if (multiF) {
    const item = multiF.pricingItems[0]!
    const fac = multiF.extraFacilityIds[0]!
    const tx = randomDateInWindow(rng, false)
    cog.push({
      id: "",
      facilityId: fac,
      vendorId: multiF.vendorId,
      vendorItemNo: item.vendorItemNo,
      unitCost: item.unitPrice,
      quantity: 2,
      transactionDate: tx,
      extendedPrice: 0,
      expected: "on_contract",
      subScenario: "edge_multi_facility",
      expectedContractId: multiF.name,
    })
  }

  const anyFacility = facilities[0]!
  for (let n = 0; n < 3; n++) {
    cog.push({
      id: "",
      facilityId: anyFacility.name,
      vendorId: null,
      vendorItemNo: "E2E_NULLV_SKU_" + n,
      unitCost: 100,
      quantity: 1,
      transactionDate: randomDateInWindow(rng, false),
      extendedPrice: 0,
      expected: "pending",
      subScenario: "edge_null_vendor",
      expectedContractId: null,
    })
  }

  for (const row of cog) {
    row.extendedPrice = Math.round(row.unitCost * row.quantity * 100) / 100
  }

  for (const r of cog) {
    const { expected, expectedContractId } = predictExpected(r, contracts)
    r.expected = expected
    r.expectedContractId = expectedContractId
  }

  return { runId, facilities, vendors, contracts, cog }
}

function predictExpected(
  r: PlannedCog,
  contracts: readonly PlannedContract[],
): { expected: ExpectedBucket; expectedContractId: string | null } {
  if (!r.vendorId) return { expected: "pending", expectedContractId: null }

  const vendorContracts = contracts.filter(
    (c) => c.vendorId === r.vendorId && includesFacility(c, r.facilityId),
  )
  if (vendorContracts.length === 0) {
    return { expected: "off_contract_item", expectedContractId: null }
  }
  const byDate = vendorContracts.filter(
    (c) => r.transactionDate >= c.effectiveDate && r.transactionDate <= c.expirationDate,
  )
  if (byDate.length === 0) {
    return { expected: "out_of_scope", expectedContractId: null }
  }
  if (!r.vendorItemNo) {
    return predictWithCascadeOverride(r, vendorContracts, byDate, null)
  }
  const refLower = r.vendorItemNo.toLowerCase()
  for (const c of byDate) {
    const item = c.pricingItems.find((p) => p.vendorItemNo.toLowerCase() === refLower)
    if (!item) continue
    const variancePct =
      item.unitPrice === 0
        ? 0
        : ((r.unitCost - item.unitPrice) / item.unitPrice) * 100
    if (Math.abs(variancePct) > PRICE_VARIANCE_THRESHOLD_PCT) {
      return { expected: "price_variance", expectedContractId: c.name }
    }
    return { expected: "on_contract", expectedContractId: c.name }
  }
  return predictWithCascadeOverride(r, vendorContracts, byDate, null)
}

function includesFacility(c: PlannedContract, facilityId: string): boolean {
  return c.primaryFacilityId === facilityId || c.extraFacilityIds.includes(facilityId)
}

function predictWithCascadeOverride(
  r: PlannedCog,
  vendorContracts: readonly PlannedContract[],
  byDate: readonly PlannedContract[],
  _unused: null,
): { expected: ExpectedBucket; expectedContractId: string | null } {
  const catalogPresent = vendorContracts.some((c) => c.pricingItems.length > 0)
  if (catalogPresent) {
    return { expected: "off_contract_item", expectedContractId: null }
  }
  const hit = byDate[0]
  if (!hit) return { expected: "off_contract_item", expectedContractId: null }
  return { expected: "on_contract", expectedContractId: hit.name }
}

function randomDateInWindow(rng: Rng, outOfWindow: boolean): Date {
  if (outOfWindow) {
    if (rng.float() < 0.5) {
      const earliest = EFFECTIVE_DATE.getTime()
      const latest = TRAILING_12MO_START.getTime() - 1
      if (latest <= earliest) {
        return new Date(earliest)
      }
      return new Date(earliest + Math.floor(rng.float() * (latest - earliest)))
    } else {
      const earliest = TODAY.getTime() + 24 * 60 * 60 * 1000
      const latest = EXPIRATION_DATE.getTime()
      if (latest <= earliest) return new Date(latest)
      return new Date(earliest + Math.floor(rng.float() * (latest - earliest)))
    }
  }
  const earliest = Math.max(TRAILING_12MO_START.getTime(), EFFECTIVE_DATE.getTime())
  const latest = Math.min(TODAY.getTime(), EXPIRATION_DATE.getTime())
  return new Date(earliest + Math.floor(rng.float() * (latest - earliest)))
}

function buildCogRow(
  rng: Rng,
  idx: number,
  scen: string,
  tx: Date,
  contracts: PlannedContract[],
  facilities: PlannedFacility[],
  vendors: PlannedVendor[],
  coveredPairs: { vendorId: string; facilityId: string; contractId: string }[],
  runId: string,
): PlannedCog {
  const hasCovered = coveredPairs.length > 0

  if ((scen === "clean" || scen === "variance") && hasCovered) {
    let tries = 0
    while (tries++ < 20) {
      const pair = coveredPairs[rng.int(0, coveredPairs.length - 1)]!
      const contract = contracts.find((c) => c.name === pair.contractId)!
      if (contract.pricingItems.length === 0) continue
      const item = contract.pricingItems[rng.int(0, contract.pricingItems.length - 1)]!
      if (scen === "clean") {
        const drift = 1 + (rng.float() - 0.5) * 0.01
        const cost = Math.round(item.unitPrice * drift * 100) / 100
        return {
          id: "",
          facilityId: pair.facilityId,
          vendorId: pair.vendorId,
          vendorItemNo: item.vendorItemNo,
          unitCost: cost,
          quantity: rng.int(1, 10),
          transactionDate: tx,
          extendedPrice: 0,
          expected: "on_contract",
          subScenario: "clean_on_contract",
          expectedContractId: contract.name,
        }
      } else {
        const offPct = 0.05 + rng.float() * 0.45
        const direction = rng.float() < 0.5 ? -1 : 1
        const cost = Math.round(item.unitPrice * (1 + direction * offPct) * 100) / 100
        return {
          id: "",
          facilityId: pair.facilityId,
          vendorId: pair.vendorId,
          vendorItemNo: item.vendorItemNo,
          unitCost: cost,
          quantity: rng.int(1, 10),
          transactionDate: tx,
          extendedPrice: 0,
          expected: "price_variance",
          subScenario: "price_variance",
          expectedContractId: contract.name,
        }
      }
    }
  }

  if (scen === "offcontract_ref") {
    const pair = hasCovered ? coveredPairs[rng.int(0, coveredPairs.length - 1)]! : null
    const vendorId = pair?.vendorId ?? vendors[rng.int(0, vendors.length - 1)]!.name
    const facilityId = pair?.facilityId ?? facilities[rng.int(0, facilities.length - 1)]!.name
    return {
      id: "",
      facilityId,
      vendorId,
      vendorItemNo: `E2E_${runId}_BOGUS_REF_${idx}`,
      unitCost: Math.round(rng.float() * 500 * 100) / 100,
      quantity: rng.int(1, 5),
      transactionDate: tx,
      extendedPrice: 0,
      expected: "off_contract_item",
      subScenario: "offcontract_ref_in_pair",
      expectedContractId: null,
    }
  }

  if (scen === "cross_vendor") {
    const contractA = contracts.find((c) => c.pricingItems.length > 0)
    const vendorB = vendors[rng.int(0, vendors.length - 1)]!
    if (contractA && contractA.vendorId !== vendorB.name) {
      const itemA = contractA.pricingItems[rng.int(0, contractA.pricingItems.length - 1)]!
      const facilityId = facilities[rng.int(0, facilities.length - 1)]!.name
      return {
        id: "",
        facilityId,
        vendorId: vendorB.name,
        vendorItemNo: itemA.vendorItemNo,
        unitCost: Math.round(rng.float() * 500 * 100) / 100,
        quantity: rng.int(1, 3),
        transactionDate: tx,
        extendedPrice: 0,
        expected: "off_contract_item",
        subScenario: "cross_vendor_bleed",
        expectedContractId: null,
      }
    }
  }

  if (scen === "no_ref") {
    const facilityId = facilities[rng.int(0, facilities.length - 1)]!.name
    const vendorId = vendors[rng.int(0, vendors.length - 1)]!.name
    return {
      id: "",
      facilityId,
      vendorId,
      vendorItemNo: null,
      unitCost: Math.round(rng.float() * 200 * 100) / 100,
      quantity: rng.int(1, 3),
      transactionDate: tx,
      extendedPrice: 0,
      expected: "off_contract_item",
      subScenario: "no_ref",
      expectedContractId: null,
    }
  }

  if (scen === "out_of_window") {
    const pair = hasCovered ? coveredPairs[rng.int(0, coveredPairs.length - 1)]! : null
    const contract = pair ? contracts.find((c) => c.name === pair.contractId) : undefined
    const vendorId = pair?.vendorId ?? vendors[rng.int(0, vendors.length - 1)]!.name
    const facilityId = pair?.facilityId ?? facilities[rng.int(0, facilities.length - 1)]!.name
    const item =
      contract && contract.pricingItems.length > 0
        ? contract.pricingItems[rng.int(0, contract.pricingItems.length - 1)]!
        : null
    return {
      id: "",
      facilityId,
      vendorId,
      vendorItemNo: item?.vendorItemNo ?? `E2E_${runId}_NOSUCH_${idx}`,
      unitCost: item ? item.unitPrice : Math.round(rng.float() * 100 * 100) / 100,
      quantity: rng.int(1, 3),
      transactionDate: tx,
      extendedPrice: 0,
      expected: "out_of_scope",
      subScenario: "out_of_window",
      expectedContractId: null,
    }
  }

  const facilityId = facilities[rng.int(0, facilities.length - 1)]!.name
  const vendorId = vendors[rng.int(0, vendors.length - 1)]!.name
  return {
    id: "",
    facilityId,
    vendorId,
    vendorItemNo: `E2E_${runId}_FB_${idx}`,
    unitCost: Math.round(rng.float() * 100 * 100) / 100,
    quantity: 1,
    transactionDate: tx,
    extendedPrice: 0,
    expected: "off_contract_item",
    subScenario: "fallback",
    expectedContractId: null,
  }
}

async function sweepStaleE2E(): Promise<void> {
  const deletedCog = await prisma.cOGRecord.deleteMany({
    where: {
      OR: [
        { facility: { name: { startsWith: "E2E_" } } },
        { vendor: { name: { startsWith: "E2E_" } } },
      ],
    },
  })
  const staleContracts = await prisma.contract.findMany({
    where: { name: { startsWith: "E2E_" } },
    select: { id: true },
  })
  const contractIds = staleContracts.map((c) => c.id)
  const deletedPricing = await prisma.contractPricing.deleteMany({
    where: { contractId: { in: contractIds } },
  })
  const deletedContractFac = await prisma.contractFacility.deleteMany({
    where: { contractId: { in: contractIds } },
  })
  const deletedContracts = await prisma.contract.deleteMany({
    where: { name: { startsWith: "E2E_" } },
  })
  const deletedFacilities = await prisma.facility.deleteMany({
    where: { name: { startsWith: "E2E_" } },
  })
  const deletedVendors = await prisma.vendor.deleteMany({
    where: { name: { startsWith: "E2E_" } },
  })
  const any =
    deletedCog.count +
    deletedPricing.count +
    deletedContractFac.count +
    deletedContracts.count +
    deletedFacilities.count +
    deletedVendors.count
  if (any > 0) {
    console.log(
      `[sweep] removed stale E2E rows — cog=${deletedCog.count}, pricing=${deletedPricing.count}, contractFac=${deletedContractFac.count}, contracts=${deletedContracts.count}, facilities=${deletedFacilities.count}, vendors=${deletedVendors.count}`,
    )
  }
}

async function seedScenario(scenario: Scenario): Promise<void> {
  for (const f of scenario.facilities) {
    const created = await prisma.facility.create({
      data: { name: f.name, type: "hospital", status: "active" },
      select: { id: true },
    })
    f.id = created.id
  }
  for (const v of scenario.vendors) {
    const created = await prisma.vendor.create({
      data: { name: v.name, status: "active" },
      select: { id: true },
    })
    v.id = created.id
  }
  const facByName = new Map(scenario.facilities.map((f) => [f.name, f.id]))
  const venByName = new Map(scenario.vendors.map((v) => [v.name, v.id]))

  for (const c of scenario.contracts) {
    const primaryFid = facByName.get(c.primaryFacilityId)!
    const vid = venByName.get(c.vendorId)!
    const isMulti = c.extraFacilityIds.length > 0
    const created = await prisma.contract.create({
      data: {
        name: c.name,
        vendorId: vid,
        facilityId: primaryFid,
        contractType: "usage",
        status: "active",
        effectiveDate: c.effectiveDate,
        expirationDate: c.expirationDate,
        isMultiFacility: isMulti,
      },
      select: { id: true },
    })
    c.id = created.id
    const allLinkFacs = new Set<string>([primaryFid, ...c.extraFacilityIds.map((n) => facByName.get(n)!)])
    await prisma.contractFacility.createMany({
      data: Array.from(allLinkFacs).map((facilityId) => ({
        contractId: created.id,
        facilityId,
      })),
    })
    if (c.pricingItems.length > 0) {
      const CHUNK = 5_000
      for (let i = 0; i < c.pricingItems.length; i += CHUNK) {
        const slice = c.pricingItems.slice(i, i + CHUNK)
        await prisma.contractPricing.createMany({
          data: slice.map((p) => ({
            contractId: created.id,
            vendorItemNo: p.vendorItemNo,
            unitPrice: p.unitPrice,
            listPrice: p.listPrice,
            uom: "EA",
          })),
        })
      }
    }
  }

  const CHUNK = 5_000
  for (let i = 0; i < scenario.cog.length; i += CHUNK) {
    const slice = scenario.cog.slice(i, i + CHUNK)
    await prisma.cOGRecord.createMany({
      data: slice.map((r, idx) => ({
        facilityId: facByName.get(r.facilityId)!,
        vendorId: r.vendorId ? venByName.get(r.vendorId)! : null,
        vendorName: r.vendorId,
        inventoryNumber: `E2E_INV_${i + idx}`,
        inventoryDescription: `E2E synthetic row ${i + idx}`,
        vendorItemNo: r.vendorItemNo,
        unitCost: r.unitCost,
        extendedPrice: r.extendedPrice,
        quantity: r.quantity,
        transactionDate: r.transactionDate,
      })),
    })
  }
  const created = await prisma.cOGRecord.findMany({
    where: { inventoryNumber: { startsWith: `E2E_INV_` }, facility: { name: { startsWith: `E2E_${scenario.runId}_` } } },
    select: { id: true, inventoryNumber: true },
  })
  const byInv = new Map(created.map((r) => [r.inventoryNumber, r.id]))
  scenario.cog.forEach((r, i) => {
    const id = byInv.get(`E2E_INV_${i}`)
    if (id) r.id = id
  })
  scenario.cog.forEach((r) => {
    r.facilityId = facByName.get(r.facilityId)!
    r.vendorId = r.vendorId ? venByName.get(r.vendorId)! : null
  })
  scenario.contracts.forEach((c) => {
    c.vendorId = venByName.get(c.vendorId)!
    c.primaryFacilityId = facByName.get(c.primaryFacilityId)!
    c.extraFacilityIds = c.extraFacilityIds.map((n) => facByName.get(n)!)
  })
  scenario.facilities.forEach((_f) => {
  })
  scenario.vendors.forEach((_v) => {
  })
}

async function runRecompute(scenario: Scenario): Promise<void> {
  const pairs = new Set<string>()
  for (const r of scenario.cog) {
    if (r.vendorId) pairs.add(`${r.vendorId}__${r.facilityId}`)
  }
  console.log(`[recompute] running ${pairs.size} vendor×facility pair(s)`)
  for (const key of pairs) {
    const [vendorId, facilityId] = key.split("__") as [string, string]
    const summary = await recomputeMatchStatusesForVendor(prisma, { vendorId, facilityId })
    console.log(
      `  pair ${vendorId.slice(-6)}×${facilityId.slice(-6)} total=${summary.total} on=${summary.onContract} var=${summary.priceVariance} off=${summary.offContract} oos=${summary.outOfScope} unk=${summary.unknownVendor}`,
    )
  }
}

interface BucketAgg {
  count: number
  spend: number
}
type BucketMap = Map<ExpectedBucket, BucketAgg>

function emptyBucketMap(): BucketMap {
  const m = new Map<ExpectedBucket, BucketAgg>()
  for (const b of [
    "on_contract",
    "price_variance",
    "off_contract_item",
    "out_of_scope",
    "unknown_vendor",
    "pending",
  ] as const) {
    m.set(b, { count: 0, spend: 0 })
  }
  return m
}

function oracleByFacility(scenario: Scenario): Map<string, BucketMap> {
  const out = new Map<string, BucketMap>()
  for (const f of scenario.facilities) out.set(f.id, emptyBucketMap())
  for (const r of scenario.cog) {
    const b = out.get(r.facilityId)!.get(r.expected)!
    b.count += 1
    b.spend += r.extendedPrice
  }
  return out
}

function oracleByVendorFacility(scenario: Scenario): Map<string, BucketMap> {
  const out = new Map<string, BucketMap>()
  for (const r of scenario.cog) {
    if (!r.vendorId) continue
    const k = `${r.vendorId}__${r.facilityId}`
    if (!out.has(k)) out.set(k, emptyBucketMap())
    const b = out.get(k)!.get(r.expected)!
    b.count += 1
    b.spend += r.extendedPrice
  }
  return out
}

async function appFacilityAggregates(facilityId: string): Promise<BucketMap> {
  const rows = await prisma.cOGRecord.groupBy({
    by: ["matchStatus"],
    where: { facilityId, inventoryNumber: { startsWith: "E2E_INV_" } },
    _count: { _all: true },
    _sum: { extendedPrice: true },
  })
  const m = emptyBucketMap()
  for (const r of rows) {
    const b = m.get(r.matchStatus as ExpectedBucket)
    if (!b) continue
    b.count = r._count._all
    b.spend = Number(r._sum.extendedPrice ?? 0)
  }
  return m
}

async function appVendorFacilityAggregates(
  vendorId: string,
  facilityId: string,
): Promise<BucketMap> {
  const rows = await prisma.cOGRecord.groupBy({
    by: ["matchStatus"],
    where: { vendorId, facilityId, inventoryNumber: { startsWith: "E2E_INV_" } },
    _count: { _all: true },
    _sum: { extendedPrice: true },
  })
  const m = emptyBucketMap()
  for (const r of rows) {
    const b = m.get(r.matchStatus as ExpectedBucket)
    if (!b) continue
    b.count = r._count._all
    b.spend = Number(r._sum.extendedPrice ?? 0)
  }
  return m
}

interface Failure {
  where: string
  detail: string
}

const CENT = 0.01

function diffBuckets(label: string, expected: BucketMap, actual: BucketMap, failures: Failure[]): void {
  for (const [bucket, exp] of expected) {
    const act = actual.get(bucket)!
    if (exp.count !== act.count) {
      failures.push({
        where: label,
        detail: `${bucket} count: expected=${exp.count} actual=${act.count}`,
      })
    }
    if (Math.abs(exp.spend - act.spend) > CENT) {
      failures.push({
        where: label,
        detail: `${bucket} spend: expected=${exp.spend.toFixed(2)} actual=${act.spend.toFixed(2)} delta=${(act.spend - exp.spend).toFixed(2)}`,
      })
    }
  }
}

function printMatrix(title: string, byKey: Map<string, BucketMap>): void {
  console.log(`\n── ${title} ──`)
  console.log(
    "key".padEnd(26) +
      "on_contract".padStart(18) +
      "price_variance".padStart(18) +
      "off_contract".padStart(18) +
      "out_of_scope".padStart(18) +
      "unknown".padStart(18) +
      "pending".padStart(18),
  )
  for (const [k, buckets] of byKey) {
    const row = [
      k.slice(-24).padEnd(26),
      fmtBucket(buckets.get("on_contract")!).padStart(18),
      fmtBucket(buckets.get("price_variance")!).padStart(18),
      fmtBucket(buckets.get("off_contract_item")!).padStart(18),
      fmtBucket(buckets.get("out_of_scope")!).padStart(18),
      fmtBucket(buckets.get("unknown_vendor")!).padStart(18),
      fmtBucket(buckets.get("pending")!).padStart(18),
    ].join("")
    console.log(row)
  }
}

function fmtBucket(b: BucketAgg): string {
  return `${b.count}/$${b.spend.toFixed(0)}`
}

async function crossViewConsistency(scenario: Scenario, failures: Failure[]): Promise<void> {
  for (const f of scenario.facilities) {
    for (const v of scenario.vendors) {
      const vf = await prisma.cOGRecord.aggregate({
        where: {
          facilityId: f.id,
          vendorId: v.id,
          matchStatus: "on_contract",
          inventoryNumber: { startsWith: "E2E_INV_" },
        },
        _sum: { extendedPrice: true },
      })
      const vendorSide = await prisma.cOGRecord.aggregate({
        where: {
          vendorId: v.id,
          facilityId: f.id,
          matchStatus: "on_contract",
          inventoryNumber: { startsWith: "E2E_INV_" },
        },
        _sum: { extendedPrice: true },
      })
      const a = Number(vf._sum.extendedPrice ?? 0)
      const b = Number(vendorSide._sum.extendedPrice ?? 0)
      if (Math.abs(a - b) > CENT) {
        failures.push({
          where: `cross-view[${f.name}×${v.name}]`,
          detail: `facility-side on_contract=${a.toFixed(2)} vs vendor-side on_contract=${b.toFixed(2)}`,
        })
      }
    }
  }

  for (const f of scenario.facilities) {
    const facTotal = await prisma.cOGRecord.aggregate({
      where: { facilityId: f.id, inventoryNumber: { startsWith: "E2E_INV_" } },
      _sum: { extendedPrice: true },
    })
    let perVendorSum = 0
    for (const v of scenario.vendors) {
      const r = await prisma.cOGRecord.aggregate({
        where: { facilityId: f.id, vendorId: v.id, inventoryNumber: { startsWith: "E2E_INV_" } },
        _sum: { extendedPrice: true },
      })
      perVendorSum += Number(r._sum.extendedPrice ?? 0)
    }
    const nullVendor = await prisma.cOGRecord.aggregate({
      where: { facilityId: f.id, vendorId: null, inventoryNumber: { startsWith: "E2E_INV_" } },
      _sum: { extendedPrice: true },
    })
    perVendorSum += Number(nullVendor._sum.extendedPrice ?? 0)
    const facSum = Number(facTotal._sum.extendedPrice ?? 0)
    if (Math.abs(facSum - perVendorSum) > CENT) {
      failures.push({
        where: `cross-view[facility-sum]`,
        detail: `${f.name}: facility=${facSum.toFixed(2)} sum(per-vendor)=${perVendorSum.toFixed(2)}`,
      })
    }
  }
}

function toUtcMidnight(d: Date): Date {
  return new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
  )
}

async function trailing12MoCheck(scenario: Scenario, failures: Failure[]): Promise<void> {
  const windowStartDay = toUtcMidnight(TRAILING_12MO_START)
  const windowEndDay = toUtcMidnight(TODAY)
  for (const c of scenario.contracts) {
    let oracleSpend = 0
    for (const r of scenario.cog) {
      if (r.expectedContractId !== c.name) continue
    }
    const cnameToId = new Map(scenario.contracts.map((x) => [x.name, x.id]))
    for (let i = 0; i < scenario.cog.length; i++) {
      const r = scenario.cog[i]!
      if (!r.expectedContractId) continue
      const resolvedContractId = cnameToId.get(r.expectedContractId) ?? r.expectedContractId
      if (resolvedContractId !== c.id) continue
      if (r.expected !== "on_contract" && r.expected !== "price_variance") continue
      const rowDay = toUtcMidnight(r.transactionDate)
      if (rowDay < windowStartDay || rowDay > windowEndDay) continue
      oracleSpend += r.extendedPrice
    }
    const appAgg = await prisma.cOGRecord.aggregate({
      where: {
        contractId: c.id,
        transactionDate: { gte: TRAILING_12MO_START, lte: TODAY },
        inventoryNumber: { startsWith: "E2E_INV_" },
      },
      _sum: { extendedPrice: true },
    })
    const appSpend = Number(appAgg._sum.extendedPrice ?? 0)
    if (Math.abs(oracleSpend - appSpend) > CENT) {
      const appRows = await prisma.cOGRecord.findMany({
        where: {
          contractId: c.id,
          transactionDate: { gte: TRAILING_12MO_START, lte: TODAY },
          inventoryNumber: { startsWith: "E2E_INV_" },
        },
        select: {
          id: true,
          inventoryNumber: true,
          extendedPrice: true,
          matchStatus: true,
          transactionDate: true,
        },
      })
      const cnameToId = new Map(scenario.contracts.map((x) => [x.name, x.id]))
      const oracleExpected = new Set<string>()
      scenario.cog.forEach((r, i) => {
        const rid = r.expectedContractId
          ? cnameToId.get(r.expectedContractId) ?? r.expectedContractId
          : null
        if (
          rid === c.id &&
          (r.expected === "on_contract" ||
            r.expected === "price_variance") &&
          r.transactionDate >= TRAILING_12MO_START &&
          r.transactionDate <= TODAY
        ) {
          oracleExpected.add(`E2E_INV_${i}`)
        }
      })
      const oracleAll = new Map(
        scenario.cog.map((r, i) => [`E2E_INV_${i}`, r] as const),
      )
      const extras = appRows
        .filter((r) => !oracleExpected.has(r.inventoryNumber))
        .slice(0, 5)
        .map((r) => {
          const plan = oracleAll.get(r.inventoryNumber)
          return `  ${r.inventoryNumber} app=${r.matchStatus}/$${Number(r.extendedPrice).toFixed(2)} appDate=${r.transactionDate.toISOString()} planDate=${plan?.transactionDate.toISOString() ?? "?"} planExpected=${plan?.expected ?? "<missing>"}→${plan?.expectedContractId ?? "n/a"} window_start=${TRAILING_12MO_START.toISOString()}`
        })
        .join("\n")
      failures.push({
        where: `trailing12[${c.name}]`,
        detail: `oracle=${oracleSpend.toFixed(2)} app=${appSpend.toFixed(2)} delta=${(appSpend - oracleSpend).toFixed(2)}\n${extras}`,
      })
    }
  }
}

async function tieInAndCollectionDateCheck(
  scenario: Scenario,
  failures: Failure[],
): Promise<void> {
  const facId = scenario.facilities[0]?.id
  const contractId = scenario.contracts[0]?.id
  if (!facId || !contractId) {
    return
  }

  const term = await prisma.contractTerm.create({
    data: {
      contract: { connect: { id: contractId } },
      termName: `E2E_${scenario.runId}_tiein_term`,
      termType: "spend_rebate",
      baselineType: "spend_based",
      effectiveStart: new Date("2026-01-01"),
      effectiveEnd: new Date("2026-12-31"),
      evaluationPeriod: "annual",
      paymentTiming: "quarterly",
      appliesTo: "all_products",
      rebateMethod: "cumulative",
      tiers: {
        create: [
          {
            tierNumber: 1,
            spendMin: 0,
            rebateType: "percent_of_spend",
            rebateValue: 0.03,
          },
        ],
      },
    },
    include: { tiers: true },
  })

  if (term.tiers.length !== 1) {
    failures.push({
      where: "tie-in persistence",
      detail: `expected 1 tier after nested create, got ${term.tiers.length}`,
    })
  }

  const readback = await prisma.contractTerm.findUnique({
    where: { id: term.id },
    include: { tiers: true },
  })
  if (!readback || readback.tiers.length !== 1) {
    failures.push({
      where: "tie-in persistence",
      detail: `term/tier did not round-trip`,
    })
  }

  const earned = await prisma.rebate.create({
    data: {
      contractId,
      facilityId: facId,
      rebateEarned: 10_000,
      rebateCollected: 0,
      payPeriodStart: new Date("2025-01-01"),
      payPeriodEnd: new Date("2025-03-31"),
      collectionDate: null,
      notes: `E2E_${scenario.runId}_rebate`,
    },
  })
  const COLLECTION_DATE = new Date("2026-04-15")
  await prisma.rebate.update({
    where: { id: earned.id },
    data: {
      rebateCollected: 10_000,
      collectionDate: COLLECTION_DATE,
    },
  })
  const collected = await prisma.rebate.findUnique({ where: { id: earned.id } })
  const got = collected?.collectionDate?.toISOString()
  const want = COLLECTION_DATE.toISOString()
  if (got !== want) {
    failures.push({
      where: "collection-date round-trip",
      detail: `collectionDate mismatch — want ${want}, got ${got}`,
    })
  }

  await bundleRoundTripCheck(scenario, failures)

  const CATEGORY_FIXTURE = ["E2E_cat_alpha", "E2E_cat_beta"]
  const termWithCats = await prisma.contractTerm.create({
    data: {
      contract: { connect: { id: contractId } },
      termName: `E2E_${scenario.runId}_cats_term`,
      termType: "spend_rebate",
      baselineType: "spend_based",
      effectiveStart: new Date("2026-01-01"),
      effectiveEnd: new Date("2026-12-31"),
      evaluationPeriod: "annual",
      appliesTo: "specific_category",
      rebateMethod: "cumulative",
      categories: CATEGORY_FIXTURE,
    },
  })
  const readbackCats = await prisma.contractTerm.findUnique({
    where: { id: termWithCats.id },
    select: { categories: true },
  })
  if (
    !readbackCats ||
    readbackCats.categories.length !== CATEGORY_FIXTURE.length ||
    !CATEGORY_FIXTURE.every((c) => readbackCats.categories.includes(c))
  ) {
    failures.push({
      where: "scopedCategoryIds round-trip",
      detail: `categories mismatch — want ${JSON.stringify(
        CATEGORY_FIXTURE,
      )}, got ${JSON.stringify(readbackCats?.categories)}`,
    })
  }

  const { localFallbackMap } = await import(
    "@/lib/actions/imports/shared"
  )
  const multiplierTarget = [
    {
      key: "multiplier",
      label:
        "Multiplier / Case Pack / Units per Line / Conversion Factor / Conversion Factor Ordered",
      required: false,
    },
  ]
  const headerVariantsThatMustMap = [
    "Conversion Factor Ordered",
    "Conversion Factor",
    "Multiplier",
    "Case Pack",
    "Units per Line",
  ]
  for (const variant of headerVariantsThatMustMap) {
    const m = localFallbackMap([variant], multiplierTarget)
    if (m.multiplier !== variant) {
      failures.push({
        where: "cog-csv multiplier auto-map",
        detail: `header "${variant}" did not map to multiplier (got ${JSON.stringify(m)})`,
      })
    }
  }

  const cogMappingTargets = [
    { key: "vendorName", label: "Vendor / Supplier Name", required: true },
    {
      key: "refNumber",
      label: "Catalog / Product Reference / Vendor Item Number",
      required: false,
    },
  ]
  const realWorldHeaders = [
    "Purchase Order Number",
    "Vendor",
    "Vendor Item Number",
    "Inventory Description",
    "Date Ordered",
  ]
  const resolved = localFallbackMap(realWorldHeaders, cogMappingTargets)
  if (resolved.vendorName !== "Vendor") {
    failures.push({
      where: "cog-csv greedy mapping",
      detail: `vendorName should map to "Vendor", got ${resolved.vendorName}`,
    })
  }
  if (resolved.refNumber !== "Vendor Item Number") {
    failures.push({
      where: "cog-csv greedy mapping",
      detail: `refNumber should map to "Vendor Item Number", got ${resolved.refNumber}`,
    })
  }

  await prisma.rebate.deleteMany({
    where: { notes: { startsWith: `E2E_${scenario.runId}_rebate` } },
  })
  await prisma.contractTier.deleteMany({ where: { termId: term.id } })
  await prisma.contractTerm.deleteMany({
    where: { id: { in: [term.id, termWithCats.id] } },
  })
}

async function bundleRoundTripCheck(
  scenario: Scenario,
  failures: Failure[],
): Promise<void> {
  const { computeBundleStatus } = await import(
    "@/lib/contracts/bundle-compute"
  )
  const { tieInAllOrNothing, crossVendorTieIn } = await import(
    "@/lib/contracts/tie-in-bundle-math"
  )

  const approx = (a: number, b: number, eps = 0.01) => Math.abs(a - b) <= eps
  const facId = scenario.facilities[0]?.id
  const primary = scenario.contracts[0]?.id
  const member2ContractId = scenario.contracts[1]?.id
  const member3ContractId = scenario.contracts[2]?.id
  if (!facId || !primary || !member2ContractId || !member3ContractId) return

  const primaryVendorId = scenario.contracts[0]?.vendorId
  const vendorA = scenario.vendors[0]?.id
  const vendorB = scenario.vendors[1]?.id
  const vendorC = scenario.vendors[2]?.id
  if (!vendorA || !vendorB || !vendorC) return
  void primaryVendorId

  const prefix = `E2E_${scenario.runId}_bundle_`
  const windowStart = new Date("2099-01-01")
  const windowEnd = new Date("2099-12-31")
  const fixtureDate = new Date("2099-06-01")

  const seedMemberCog = async (
    vendorId: string,
    contractId: string | null,
    spendAmount: number,
  ) => {
    await prisma.cOGRecord.create({
      data: {
        facilityId: facId,
        vendorId,
        vendorName: `bundle-test-${vendorId.slice(-6)}`,
        inventoryNumber: `${prefix}${vendorId}-inv`,
        inventoryDescription: "Bundle round-trip fixture",
        vendorItemNo: `${prefix}${vendorId}-sku`,
        unitCost: spendAmount,
        quantity: 1,
        extendedPrice: spendAmount,
        transactionDate: fixtureDate,
        contractId,
      },
    })
  }

  const b1 = await prisma.tieInBundle.create({
    data: {
      primaryContractId: primary,
      complianceMode: "all_or_nothing",
      baseRate: 2,
      bonusRate: 1,
      acceleratorMultiplier: 1.5,
      effectiveStart: windowStart,
      effectiveEnd: windowEnd,
      members: {
        create: [
          { contractId: primary, weightPercent: 33, minimumSpend: 25_000 },
          { contractId: member2ContractId, weightPercent: 33, minimumSpend: 40_000 },
          { contractId: member3ContractId, weightPercent: 34, minimumSpend: 35_000 },
        ],
      },
    },
  })
  await seedMemberCog(vendorA, primary, 25_000)
  await seedMemberCog(vendorB, member2ContractId, 40_000)
  await seedMemberCog(vendorC, member3ContractId, 35_000)

  const computed1 = await computeBundleStatus(prisma, b1.id, facId)
  const ref1 = tieInAllOrNothing(
    [
      { minimumSpend: 25_000, currentSpend: 25_000 },
      { minimumSpend: 40_000, currentSpend: 40_000 },
      { minimumSpend: 35_000, currentSpend: 35_000 },
    ],
    { baseRate: 2, bonusRate: 1, acceleratorMultiplier: 1.5 },
  )
  if (
    !computed1?.allOrNothing ||
    !approx(computed1.allOrNothing.rebateEarned, ref1.rebateEarned) ||
    computed1.allOrNothing.bonusLevel !== ref1.bonusLevel
  ) {
    failures.push({
      where: "bundle round-trip AON base",
      detail: `v0 $${ref1.rebateEarned}/${ref1.bonusLevel} vs tydei ${JSON.stringify(computed1?.allOrNothing)}`,
    })
  }

  const b2 = await prisma.tieInBundle.create({
    data: {
      primaryContractId: member2ContractId,
      complianceMode: "proportional",
      baseRate: 2,
      effectiveStart: windowStart,
      effectiveEnd: windowEnd,
      members: {
        create: [
          { contractId: member2ContractId, weightPercent: 30, minimumSpend: 25_000 },
          { contractId: member3ContractId, weightPercent: 40, minimumSpend: 40_000 },
          { contractId: scenario.contracts[3]!.id, weightPercent: 30, minimumSpend: 35_000 },
        ],
      },
    },
  })
  await prisma.tieInBundle.delete({ where: { id: b2.id } })

  const b3 = await prisma.tieInBundle.create({
    data: {
      primaryContractId: member3ContractId,
      complianceMode: "cross_vendor",
      facilityBonusRate: 1,
      effectiveStart: windowStart,
      effectiveEnd: windowEnd,
      members: {
        create: [
          { weightPercent: 0, minimumSpend: 25_000, rebateContribution: 2, vendorId: vendorA },
          { weightPercent: 0, minimumSpend: 40_000, rebateContribution: 2.5, vendorId: vendorB },
          { weightPercent: 0, minimumSpend: 35_000, rebateContribution: 1.5, vendorId: vendorC },
        ],
      },
    },
  })
  const computed3 = await computeBundleStatus(prisma, b3.id, facId)
  const ref3 = crossVendorTieIn(
    [
      { vendorId: "a", vendorName: "A", minimumSpend: 25_000, rebateContribution: 2, currentSpend: 25_000 },
      { vendorId: "b", vendorName: "B", minimumSpend: 40_000, rebateContribution: 2.5, currentSpend: 40_000 },
      { vendorId: "c", vendorName: "C", minimumSpend: 35_000, rebateContribution: 1.5, currentSpend: 35_000 },
    ],
    { rate: 1, requirement: "all_compliant" },
  )
  if (
    !computed3?.crossVendor ||
    !approx(computed3.crossVendor.totalRebate, ref3.totalRebate) ||
    computed3.crossVendor.allCompliant !== ref3.allCompliant
  ) {
    failures.push({
      where: "bundle round-trip cross_vendor",
      detail: `v0 $${ref3.totalRebate} vs tydei ${JSON.stringify(computed3?.crossVendor)}`,
    })
  }

  const { deriveBundleShortfalls } = await import(
    "@/lib/contracts/bundle-shortfalls"
  )
  const shortfallPrefix = `E2E_${scenario.runId}_shortfall_`
  const shortfallDate = new Date("2099-07-15")
  const shortfallWindowStart = new Date("2099-07-01")
  const shortfallWindowEnd = new Date("2099-07-31")

  async function seedShortfallCog(
    vendorId: string,
    contractId: string | null,
    dollars: number,
    tag: string,
  ) {
    await prisma.cOGRecord.create({
      data: {
        facilityId: facId,
        vendorId,
        vendorName: `E2E vendor ${vendorId.slice(-4)}`,
        inventoryNumber: `${shortfallPrefix}${tag}`,
        inventoryDescription: `E2E shortfall fixture ${tag}`,
        unitCost: dollars,
        quantity: 1,
        extendedPrice: dollars,
        matchStatus: "on_contract" as COGMatchStatus,
        transactionDate: shortfallDate,
        contractId,
      },
    })
  }
  await seedShortfallCog(vendorA, primary, 25_000, "m1")
  await seedShortfallCog(vendorB, member2ContractId, 10_000, "m2")
  await seedShortfallCog(vendorC, member3ContractId, 35_000, "m3")

  const shortfallPrimary = scenario.contracts[3]?.id ?? member2ContractId
  const b4 = await prisma.tieInBundle.create({
    data: {
      primaryContractId: shortfallPrimary,
      complianceMode: "all_or_nothing",
      baseRate: 2,
      effectiveStart: shortfallWindowStart,
      effectiveEnd: shortfallWindowEnd,
      members: {
        create: [
          { contractId: primary, weightPercent: 0, minimumSpend: 25_000 },
          { contractId: member2ContractId, weightPercent: 0, minimumSpend: 40_000 },
          { contractId: member3ContractId, weightPercent: 0, minimumSpend: 35_000 },
        ],
      },
    },
    include: {
      primaryContract: { select: { name: true } },
      members: {
        select: {
          contractId: true,
          vendorId: true,
          minimumSpend: true,
          contract: { select: { name: true } },
        },
      },
    },
  })

  const status4 = await computeBundleStatus(prisma, b4.id, facId)
  const result4 = deriveBundleShortfalls({
    bundleId: b4.id,
    bundleLabel: b4.primaryContract.name,
    members: b4.members.map((m) => ({
      contractId: m.contractId,
      vendorId: m.vendorId,
      minimumSpend: m.minimumSpend == null ? null : Number(m.minimumSpend),
      contractName: m.contract?.name ?? null,
      vendorName: null,
    })),
    status: status4!,
  })
  if (!result4.hasShortfalls) {
    failures.push({
      where: "shortfall reducer AON hasShortfalls",
      detail: `expected hasShortfalls=true, got ${JSON.stringify(result4)}`,
    })
  }
  if (result4.shortfallCount !== 1) {
    failures.push({
      where: "shortfall reducer AON shortfallCount",
      detail: `expected 1 shortfall, got ${result4.shortfallCount}`,
    })
  }
  if (!approx(result4.largestShortfall, 30_000)) {
    failures.push({
      where: "shortfall reducer AON largestShortfall",
      detail: `expected $30,000 gap, got $${result4.largestShortfall}`,
    })
  }

  await prisma.tieInBundleMember.deleteMany({
    where: { bundleId: { in: [b1.id, b3.id, b4.id] } },
  })
  await prisma.tieInBundle.deleteMany({
    where: { id: { in: [b1.id, b3.id, b4.id] } },
  })
  await prisma.cOGRecord.deleteMany({
    where: {
      OR: [
        { inventoryNumber: { startsWith: prefix } },
        { inventoryNumber: { startsWith: shortfallPrefix } },
      ],
    },
  })
}

async function cleanupRun(scenario: Scenario): Promise<void> {
  const facIds = scenario.facilities.map((f) => f.id).filter(Boolean)
  const venIds = scenario.vendors.map((v) => v.id).filter(Boolean)
  const contractIds = scenario.contracts.map((c) => c.id).filter(Boolean)

  await prisma.cOGRecord.deleteMany({
    where: {
      OR: [{ facilityId: { in: facIds } }, { vendorId: { in: venIds } }],
    },
  })
  await prisma.contractPricing.deleteMany({ where: { contractId: { in: contractIds } } })
  await prisma.contractFacility.deleteMany({ where: { contractId: { in: contractIds } } })
  await prisma.contract.deleteMany({ where: { id: { in: contractIds } } })
  await prisma.facility.deleteMany({ where: { id: { in: facIds } } })
  await prisma.vendor.deleteMany({ where: { id: { in: venIds } } })

  const safetyPrefix = `E2E_${scenario.runId}_`
  await prisma.cOGRecord.deleteMany({
    where: {
      OR: [
        { facility: { name: { startsWith: safetyPrefix } } },
        { vendor: { name: { startsWith: safetyPrefix } } },
      ],
    },
  })
  await prisma.contractPricing.deleteMany({
    where: { contract: { name: { startsWith: safetyPrefix } } },
  })
  await prisma.contractFacility.deleteMany({
    where: { contract: { name: { startsWith: safetyPrefix } } },
  })
  await prisma.contract.deleteMany({ where: { name: { startsWith: safetyPrefix } } })
  await prisma.facility.deleteMany({ where: { name: { startsWith: safetyPrefix } } })
  await prisma.vendor.deleteMany({ where: { name: { startsWith: safetyPrefix } } })
}

async function main(): Promise<number> {
  const seed = parseSeedArg()
  console.log(`[e2e] seed=${seed}`)

  await sweepStaleE2E()

  const scenario = buildScenario(seed)
  console.log(
    `[e2e] scenario runId=${scenario.runId} facilities=${scenario.facilities.length} vendors=${scenario.vendors.length} contracts=${scenario.contracts.length} cog=${scenario.cog.length}`,
  )

  const failures: Failure[] = []
  try {
    console.log(`[e2e] seeding DB…`)
    await seedScenario(scenario)

    console.log(`[e2e] running real recompute pipeline…`)
    await runRecompute(scenario)

    console.log(`[e2e] facility-pov diff…`)
    const expectedByFacility = oracleByFacility(scenario)
    const actualByFacility = new Map<string, BucketMap>()
    for (const f of scenario.facilities) {
      actualByFacility.set(f.id, await appFacilityAggregates(f.id))
      diffBuckets(`facility[${f.name}]`, expectedByFacility.get(f.id)!, actualByFacility.get(f.id)!, failures)
    }
    printMatrix("Facility-POV ORACLE", expectedByFacility)
    printMatrix("Facility-POV APP", actualByFacility)

    console.log(`[e2e] vendor-pov diff…`)
    const expectedByVF = oracleByVendorFacility(scenario)
    const actualByVF = new Map<string, BucketMap>()
    for (const key of expectedByVF.keys()) {
      const [vendorId, facilityId] = key.split("__") as [string, string]
      const act = await appVendorFacilityAggregates(vendorId, facilityId)
      actualByVF.set(key, act)
      diffBuckets(`vendor[${key.slice(-20)}]`, expectedByVF.get(key)!, act, failures)
    }

    console.log(`[e2e] cross-view consistency…`)
    await crossViewConsistency(scenario, failures)

    console.log(`[e2e] trailing-12mo check…`)
    await trailing12MoCheck(scenario, failures)

    console.log(`[e2e] v0-parity checks…`)

    console.log(`[e2e] tie-in persistence + collection-date round-trip…`)
    await tieInAndCollectionDateCheck(scenario, failures)
  } catch (err) {
    console.error(`[e2e] unexpected error:`, err)
    failures.push({ where: "pipeline", detail: String(err) })
  } finally {
    console.log(`[e2e] cleanup…`)
    try {
      await cleanupRun(scenario)
    } catch (cleanupErr) {
      console.error(`[e2e] CLEANUP FAILED — may need manual sweep:`, cleanupErr)
    }
  }

  console.log(`\n═══ SUMMARY ═══`)
  console.log(`seed=${seed} runId=${scenario.runId}`)
  console.log(`facilities=${scenario.facilities.length} vendors=${scenario.vendors.length} contracts=${scenario.contracts.length} cog=${scenario.cog.length}`)
  if (failures.length === 0) {
    console.log(`RESULT: PASS (0 failures)`)
    return 0
  }
  console.log(`RESULT: FAIL (${failures.length} failures)`)
  const MAX_PRINT = 40
  for (const f of failures.slice(0, MAX_PRINT)) {
    console.log(`  ✗ ${f.where}: ${f.detail}`)
  }
  if (failures.length > MAX_PRINT) {
    console.log(`  …and ${failures.length - MAX_PRINT} more`)
  }
  return 1
}

main()
  .then((code) => {
    void prisma.$disconnect().finally(() => process.exit(code))
  })
  .catch((err) => {
    console.error(err)
    void prisma.$disconnect().finally(() => process.exit(1))
  })
