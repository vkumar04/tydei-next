import {
  isContractInForce,
  type ContractLifecycleInput,
} from "@/lib/contracts/lifecycle-status"

export function headlineProjection(
  contract: ContractLifecycleInput,
  openPeriodProjected: number | string | null | undefined,
  asOf: Date = new Date(),
): number | null {
  if (!isContractInForce(contract, asOf)) return null
  const projected = Number(openPeriodProjected ?? 0)
  if (!Number.isFinite(projected) || projected <= 0) return null
  return projected
}
