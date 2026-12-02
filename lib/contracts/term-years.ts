import { EVERGREEN_MS } from "@/lib/contracts/evergreen"
export function computeContractYears(
  effectiveDate: Date | string | null | undefined,
  expirationDate: Date | string | null | undefined,
): number {
  if (!effectiveDate || !expirationDate) return 1
  const eff = effectiveDate instanceof Date ? effectiveDate : new Date(effectiveDate)
  const exp = expirationDate instanceof Date ? expirationDate : new Date(expirationDate)
  if (isNaN(eff.getTime()) || isNaN(exp.getTime())) return 1
  if (exp.getTime() <= eff.getTime()) return 1
  if (exp.getTime() === EVERGREEN_MS) return 1

  const months =
    (exp.getUTCFullYear() - eff.getUTCFullYear()) * 12 +
    (exp.getUTCMonth() - eff.getUTCMonth() + 1)

  return Math.max(1, months / 12)
}
