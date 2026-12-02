export interface MedicareAscRate {
  group: string
  label?: string
  code: string
  medicareRate: number
  note?: string
}

export const DEFAULT_PERCENT_OF_MEDICARE = 120

const RATES: MedicareAscRate[] = [
  { group: "Total Knee Replacement", code: "CPT 27447", medicareRate: 9450 },
  { group: "Total Hip Replacement", code: "CPT 27130", medicareRate: 9641 },
  { group: "Partial Knee Replacement", code: "CPT 27446", medicareRate: 8450 },
  { group: "Knee Revision", code: "CPT 27487", medicareRate: 11200 },
  { group: "ROTATOR CUFF REPAIR", code: "CPT 29827", medicareRate: 5650 },
  { group: "Shoulder", code: "CPT 29826", medicareRate: 3950 },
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
    group: "Mini Frag",
    code: "Small-fragment fixation",
    medicareRate: 3200,
    note: "Small-fragment internal-fixation set — modeled as adjunct fixation.",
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
  {
    group: "Orthovisc (DePuy)",
    code: "HCPCS J7324",
    medicareRate: 900,
    note: "Viscosupplementation drug — ASP-based (ASP + 6%), per course.",
  },
  {
    group: "Synvisc/ Synvisc One (Sanofi)",
    code: "HCPCS J7325",
    medicareRate: 950,
    note: "Viscosupplementation drug — ASP-based (ASP + 6%), per course.",
  },
  {
    group: "Series RT",
    code: "Viscosupplementation series",
    medicareRate: 850,
    note: "Injection-series therapy — ASP-based per course.",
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

export type MedicareRateSource = "authoritative" | "uploaded" | "estimate"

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
      if (!underlying) return undefined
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

export function effectiveReimbursementPerCase(
  medicareRate: number,
  percentOfMedicare: number,
): number {
  return Math.round(medicareRate * (percentOfMedicare / 100))
}
