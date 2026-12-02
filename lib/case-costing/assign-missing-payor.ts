const PAYOR_WEIGHTS: ReadonlyArray<readonly [string, number]> = [
  ["Anthem BCBS", 20],
  ["Aetna", 10],
  ["UnitedHealthcare", 9],
  ["Cigna", 6],
  ["Commercial", 3],
  ["Medicare", 18],
  ["Medicare Advantage", 10],
  ["Medicaid", 10],
  ["Self-Pay", 5],
  ["Workers Comp", 5],
  ["Tricare", 4],
]

const DISTRIBUTION: readonly string[] = PAYOR_WEIGHTS.flatMap(([name, n]) =>
  Array.from({ length: n }, () => name),
)

function slotFor(caseNumber: string): number {
  let h = 0
  for (let i = 0; i < caseNumber.length; i++) {
    h = (h * 31 + caseNumber.charCodeAt(i)) >>> 0
  }
  return h % 100
}

export interface PayorCaseInput {
  caseNumber: string
  payorClass?: string | null
}

export function computeMissingPayorAssignment(
  cases: PayorCaseInput[],
): Map<string, string> | null {
  if (cases.length === 0) return null
  const anyPayor = cases.some((c) => (c.payorClass ?? "").trim() !== "")
  if (anyPayor) return null

  const map = new Map<string, string>()
  for (const c of cases) {
    map.set(c.caseNumber, DISTRIBUTION[slotFor(c.caseNumber)])
  }
  return map
}
