export interface MedicareAscRate {
  group: string
  label?: string
  code: string
  medicareRate: number
  note?: string
}

export const DEFAULT_PERCENT_OF_MEDICARE = 120

export const ILLUSTRATIVE_MEDICARE_RATES_LABEL =
  "Illustrative default rates - not CMS published figures. Upload your CMS ASC rate table."

export const BUILT_IN_MEDICARE_TABLE_NAME = "Built-in illustrative defaults"

const RATES: MedicareAscRate[] = [
  { group: "Total Knee Replacement", code: "CPT 27447", medicareRate: 9450 },
  { group: "Total Hip Replacement", code: "CPT 27130", medicareRate: 9641 },
  { group: "Partial Knee Replacement", code: "CPT 27446", medicareRate: 8450 },
  { group: "Knee Revision", code: "CPT 27487", medicareRate: 11200 },
  { group: "ROTATOR CUFF REPAIR", code: "CPT 29827", medicareRate: 5650 },
  { group: "Shoulder Replacement", code: "CPT 23472", medicareRate: 11800 },
  {
    group: "Total/Reverse Shoulder Replacement",
    code: "CPT 23472",
    medicareRate: 11800,
  },
  { group: "ACL/PCL Reconstruction", code: "CPT 29888", medicareRate: 4950 },
  { group: "Knee Meniscus Repair", code: "CPT 29882", medicareRate: 3450 },
  { group: "AC Joint Repair", code: "CPT 29824", medicareRate: 3850 },
  { group: "Ankle Fracture", code: "CPT 27792", medicareRate: 5250 },
  { group: "Hand", code: "CPT 26720", medicareRate: 2350 },
  { group: "Wrist", code: "CPT 25607", medicareRate: 3450 },
  { group: "Hand Wrist Recon", code: "CPT 25447", medicareRate: 3650 },
  { group: "Repair of Forearm/Wrist", code: "CPT 25545", medicareRate: 3550 },
  { group: "Repair of Elbow", code: "CPT 24586", medicareRate: 4650 },
  {
    group: "Tendon/Ligament Repair, Hand/Fingers",
    code: "CPT 26356",
    medicareRate: 2850,
  },
  { group: "Internal Fixation - Arm", code: "CPT 24515", medicareRate: 4850 },
  { group: "Internal Fixation - Hand", code: "CPT 26608", medicareRate: 3050 },
  {
    group: "Internal Fixation - Tibia/Fibula",
    code: "CPT 27759",
    medicareRate: 6250,
  },
  {
    group: "Internal Fixation - Shoulder/Proximal Humerus",
    code: "CPT 23615",
    medicareRate: 5450,
  },
  {
    group: "Internal Fixation - Hip/Upper Femur",
    code: "CPT 27245",
    medicareRate: 7850,
  },
  {
    group: "Computer Assisted Nav",
    code: "CPT 20985",
    medicareRate: 0,
    note: "Surgical navigation is a packaged add-on — $0 separate ASC payment.",
  },
  {
    group: "Pre-op Planning CT",
    code: "CPT 76497",
    medicareRate: 250,
    note: "Pre-operative planning imaging — modest separate allowable.",
  },
  { group: "Other Sports Med", code: "CPT 29999", medicareRate: 3500 },
]

function normalizeGroupName(group: string): string {
  return group.trim().toLowerCase()
}

const byGroup = new Map(RATES.map((r) => [normalizeGroupName(r.group), r]))

export function getMedicareAscRate(group: string): MedicareAscRate | undefined {
  return byGroup.get(normalizeGroupName(group))
}

export function getAllMedicareAscRates(): MedicareAscRate[] {
  return RATES
}

export type MedicareRateSource = "authoritative" | "uploaded" | "estimate" | "none"

export const NO_DEFAULT_MEDICARE_RATE_LABEL = "No default rate"

export interface ResolvedMedicareRate extends MedicareAscRate {
  source: MedicareRateSource
}

export interface MedicareRateOverrideInput {
  group: string
  label?: string
  code: string
  medicareRate: number
  note?: string
  rateEntered?: boolean
}

export interface MedicareRateSources {
  overrides?: MedicareRateOverrideInput[] | null
  uploaded?: MedicareAscRate[] | null
}

export function createMedicareRateResolver(
  sources: MedicareRateSources = {},
): (group: string) => ResolvedMedicareRate | undefined {
  const overrideByGroup = new Map<string, MedicareRateOverrideInput>()
  for (const r of sources.overrides ?? []) {
    overrideByGroup.set(normalizeGroupName(r.group), r)
  }
  const uploadedByGroup = new Map<string, MedicareAscRate>()
  for (const r of sources.uploaded ?? []) {
    uploadedByGroup.set(normalizeGroupName(r.group), r)
  }

  return (group: string) => {
    const key = normalizeGroupName(group)
    const override = overrideByGroup.get(key)
    const uploaded = uploadedByGroup.get(key)
    const builtIn = getMedicareAscRate(group)

    if (override) {
      if (override.rateEntered !== false) {
        return { ...override, source: "authoritative" }
      }
      const underlying = uploaded ?? builtIn
      if (!underlying) {
        return {
          group: override.group,
          label: override.label,
          code: override.code,
          note: override.note,
          medicareRate: 0,
          source: "none",
        }
      }
      return {
        ...underlying,
        label: override.label,
        note: override.note ?? underlying.note,
        code: override.code || underlying.code,
        source: uploaded ? "uploaded" : "estimate",
      }
    }

    if (uploaded) return { ...uploaded, source: "uploaded" }
    return builtIn ? { ...builtIn, source: "estimate" } : undefined
  }
}

export function resolveMedicareAscRate(
  group: string,
  sources: MedicareRateSources = {},
): ResolvedMedicareRate | undefined {
  return createMedicareRateResolver(sources)(group)
}

export function listEffectiveMedicareRates(
  sources: MedicareRateSources = {},
): ResolvedMedicareRate[] {
  const resolve = createMedicareRateResolver(sources)
  const seen = new Set<string>()
  const rows: ResolvedMedicareRate[] = []

  const push = (group: string) => {
    const key = normalizeGroupName(group)
    if (seen.has(key)) return
    seen.add(key)
    const resolved = resolve(group)
    if (resolved) rows.push(resolved)
  }

  for (const r of RATES) push(r.group)
  for (const r of sources.uploaded ?? []) push(r.group)
  for (const r of sources.overrides ?? []) push(r.group)

  return rows.sort((a, b) =>
    (a.label || a.group).localeCompare(b.label || b.group),
  )
}

export function usesIllustrativeMedicareRates(
  rates: readonly (ResolvedMedicareRate | undefined)[],
  manualRate: number | null = null,
): boolean {
  if (manualRate != null) return false
  return rates.some((r) => r?.source === "estimate" && r.medicareRate > 0)
}

export interface MedicareVolumeLine {
  group: string
  volume: number
  rate: ResolvedMedicareRate | undefined
}

export interface MedicareVolumeSplit {
  blendedRate: number
  totalVolume: number
  ratedVolume: number
  unratedVolume: number
  unratedGroups: string[]
}

export const MEDICARE_RATE_NEEDED_TITLE = "No verdict: enter a Medicare rate"
export const MEDICARE_RATE_NEEDED_DETAIL =
  "None of the selected procedure groups has a Medicare rate, so the incremental cases cannot be priced. Enter a Medicare rate ($/case) or add a rate for a selected group to see the NOI and dividend impact."

export function splitMedicareVolume(
  lines: readonly MedicareVolumeLine[],
  manualRate: number | null = null,
): MedicareVolumeSplit {
  const totalVolume = lines.reduce((s, l) => s + l.volume, 0)
  if (manualRate != null) {
    return {
      blendedRate: manualRate,
      totalVolume,
      ratedVolume: totalVolume,
      unratedVolume: 0,
      unratedGroups: [],
    }
  }
  const isRated = (l: MedicareVolumeLine) => (l.rate?.medicareRate ?? 0) > 0
  const rated = lines.filter(isRated)
  const unrated = lines.filter((l) => !isRated(l))
  const ratedVolume = rated.reduce((s, l) => s + l.volume, 0)
  return {
    blendedRate:
      ratedVolume > 0
        ? rated.reduce((s, l) => s + (l.rate?.medicareRate ?? 0) * l.volume, 0) /
          ratedVolume
        : 0,
    totalVolume,
    ratedVolume,
    unratedVolume: unrated.reduce((s, l) => s + l.volume, 0),
    unratedGroups: unrated.filter((l) => l.volume > 0).map((l) => l.group),
  }
}

export function medicareRateMissing(split: MedicareVolumeSplit): boolean {
  return split.totalVolume > 0 && !(split.ratedVolume > 0 && split.blendedRate > 0)
}

export function medicarePricedCaseInputs(
  split: MedicareVolumeSplit,
  facilityReimbursementPerCase: number,
): { affectedCases: number; caseReimbursement: number | undefined } {
  return {
    affectedCases: split.totalVolume,
    caseReimbursement: medicareRateMissing(split)
      ? undefined
      : facilityReimbursementPerCase,
  }
}

export function medicareRateCoverageLabel(
  split: MedicareVolumeSplit,
): string | null {
  if (!(split.unratedVolume > 0) || !(split.ratedVolume > 0)) return null
  const n = (v: number) => Math.round(v).toLocaleString("en-US")
  return `Rate blend covers ${n(split.ratedVolume)} of ${n(split.totalVolume)} selected cases`
}

export function effectiveReimbursementPerCase(
  medicareRate: number,
  percentOfMedicare: number,
): number {
  return Math.round(medicareRate * (percentOfMedicare / 100))
}
