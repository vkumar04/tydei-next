import { parseMoney } from "@/lib/actions/imports/shared"
import type { ProformaLineItems } from "@/lib/financial-analysis/proforma-pnl"

function canonicalizeLabel(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, "")
}

const FIELD_ALIASES: [keyof ProformaLineItems, string[]][] = [
  [
    "contractualAdjustment",
    [
      "revenuecontractualadjustment",
      "contractualadjustment",
      "contractualallowance",
      "payerdiscount",
      "revenuedeductions",
    ],
  ],
  [
    "standardBillingRevenue",
    [
      "revenuestandardbillingrate",
      "standardbillingrevenue",
      "grosscharges",
      "grossrevenue",
      "standardbilling",
      "totalcharges",
    ],
  ],
  ["salaryBenefits", ["salaryandbenefits", "salariesandbenefits", "salarybenefits", "payroll"]],
  [
    "medicalSupplies",
    [
      "medicalsuppliesandservices",
      "medicalsupplies",
      "supplyexpense",
      "medicalsupply",
      "implantsandsupplies",
    ],
  ],
  ["smallEquipment", ["smallequipmentpurchases", "smallequipment", "minorequipment"]],
  ["officeExpenses", ["officeexpenses", "officeexpense", "officesupplies"]],
  ["legal", ["legal", "legalfees", "legalandprofessional"]],
  ["computerServices", ["computerservices", "computerservice", "itservices"]],
  ["managementFees", ["managementfees", "managementfee", "mgmtfees"]],
  ["billingCollection", ["billingandcollection", "billingcollection", "billingfees"]],
  [
    "otherOutsideServices",
    ["otheroutsideservices", "outsideservices", "otheroutsideservice"],
  ],
  ["insurance", ["insurance", "insuranceexpense"]],
  ["administrative", ["administrativeexpenses", "administrative", "adminexpenses", "gaexpenses"]],
  [
    "rentTiUtilities",
    [
      "renttiamortizationutilities",
      "renttiutilities",
      "rentandutilities",
      "rentutilities",
      "rent",
    ],
  ],
  ["otherFacility", ["otherfacilityexpenses", "otherfacility", "facilityexpenses"]],
  ["repairsMaintenance", ["repairsmaintenance", "repairsandmaintenance", "maintenance"]],
  ["propTax", ["propertytax", "proptax", "realestatetax"]],
  ["stateTaxes", ["statetaxes", "statetax"]],
  ["softwareMaintenance", ["softwaremaintenance", "software"]],
  [
    "equipRentInterestOther",
    [
      "equiprentinterestother",
      "equipmentrentinterestother",
      "equipmentrent",
      "interestexpense",
    ],
  ],
  ["caseVolume", ["casevolume", "annualcases", "totalcases", "casecount", "cases", "volume"]],
]

export interface ParsedProforma {
  lineItems: ProformaLineItems
  matchedFields: (keyof ProformaLineItems)[]
  unmatchedLabels: string[]
}

const EMPTY_LINE_ITEMS: ProformaLineItems = {
  standardBillingRevenue: 0,
  contractualAdjustment: 0,
  salaryBenefits: 0,
  medicalSupplies: 0,
  smallEquipment: 0,
  officeExpenses: 0,
  legal: 0,
  computerServices: 0,
  managementFees: 0,
  billingCollection: 0,
  otherOutsideServices: 0,
  insurance: 0,
  administrative: 0,
  rentTiUtilities: 0,
  otherFacility: 0,
  repairsMaintenance: 0,
  propTax: 0,
  stateTaxes: 0,
  softwareMaintenance: 0,
  equipRentInterestOther: 0,
  caseVolume: 0,
}

const IGNORED_LABELS = new Set([
  "totalrevenue",
  "totalrevenues",
  "totalnetrevenue",
  "totalvariableexpense",
  "totalvariableexpenses",
  "totalfixedexpense",
  "totalfixedexpenses",
  "totalexpense",
  "totalexpenses",
  "totaloperatingexpenses",
  "subtotal",
  "netoperatingincome",
  "operatingincome",
  "noi",
  "ebitda",
  "grossprofit",
  "netincome",
  "netprofit",
  "variableexpenses",
  "variableexpense",
  "fixedexpenses",
  "fixedexpense",
  "revenue",
  "revenues",
  "expenses",
  "expense",
])

function isIgnoredLabel(canonical: string): boolean {
  return canonical === "" || IGNORED_LABELS.has(canonical)
}

const STORED_POSITIVE = new Set<keyof ProformaLineItems>([
  "contractualAdjustment",
  "salaryBenefits",
  "medicalSupplies",
  "smallEquipment",
  "officeExpenses",
  "legal",
  "computerServices",
  "managementFees",
  "billingCollection",
  "otherOutsideServices",
  "insurance",
  "administrative",
  "rentTiUtilities",
  "otherFacility",
  "repairsMaintenance",
  "propTax",
  "stateTaxes",
  "softwareMaintenance",
  "equipRentInterestOther",
  "caseVolume",
])

function matchField(canonical: string): keyof ProformaLineItems | null {
  for (const [field, aliases] of FIELD_ALIASES) {
    if (aliases.includes(canonical)) return field
  }
  let best: { field: keyof ProformaLineItems; len: number } | null = null
  for (const [field, aliases] of FIELD_ALIASES) {
    for (const a of aliases) {
      if (canonical.includes(a) && (best === null || a.length > best.len)) {
        best = { field, len: a.length }
      }
    }
  }
  return best?.field ?? null
}

function amountFromRow(cells: string[], labelIndex: number): number | null {
  for (let i = labelIndex + 1; i < cells.length; i++) {
    const raw = (cells[i] ?? "").trim()
    if (raw === "") continue
    if (raw.includes("%")) continue
    if (!/\d/.test(raw)) continue
    const n = parseMoney(raw)
    if (!Number.isFinite(n)) continue
    if (n !== 0) return n
    if (/^\(?[$-]?\s*0([.,]0+)?\s*\)?$/.test(raw)) return 0
  }
  return null
}

export function parseProformaMatrix(matrix: string[][]): ParsedProforma {
  const lineItems: ProformaLineItems = { ...EMPTY_LINE_ITEMS }
  const matched = new Set<keyof ProformaLineItems>()
  const unmatchedLabels: string[] = []

  for (const row of matrix) {
    if (!row || row.length === 0) continue
    let labelIndex = -1
    for (let i = 0; i < row.length; i++) {
      const cell = (row[i] ?? "").trim()
      if (cell === "") continue
      if (/^[($]?[\d,.\s)%-]+$/.test(cell)) continue
      labelIndex = i
      break
    }
    if (labelIndex === -1) continue

    const label = (row[labelIndex] ?? "").trim()
    const canonical = canonicalizeLabel(label)
    if (isIgnoredLabel(canonical)) continue

    const field = matchField(canonical)
    if (!field) {
      if (amountFromRow(row, labelIndex) !== null) unmatchedLabels.push(label)
      continue
    }
    if (matched.has(field)) continue

    const amount = amountFromRow(row, labelIndex)
    if (amount === null) continue

    lineItems[field] = STORED_POSITIVE.has(field) ? Math.abs(amount) : amount
    matched.add(field)
  }

  return {
    lineItems,
    matchedFields: [...matched],
    unmatchedLabels,
  }
}
