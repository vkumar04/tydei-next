import type { DroppedContract } from "@/lib/rebate-optimizer/engine"

export interface ProjectionFailureNotice {
  message: string
  contractNames: string[]
}

export function projectionFailureNotice(
  dropped: readonly DroppedContract[] | null | undefined,
): ProjectionFailureNotice | null {
  const failed = (dropped ?? []).filter((d) => d.reason === "PROJECTION_FAILED")
  if (failed.length === 0) return null
  const plural = failed.length === 1 ? "" : "s"
  return {
    message: `Could not project ${failed.length} contract${plural} — try again or check the contract${plural}.`,
    contractNames: failed.map((d) => d.contractName),
  }
}
