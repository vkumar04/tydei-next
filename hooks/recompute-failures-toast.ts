import { toast } from "sonner"

export interface RecomputeFailureLike {
  step: string
  reason: string
}

export function recomputeFailuresMessage(
  action: string,
  failures: readonly RecomputeFailureLike[],
): string {
  const shown = failures.slice(0, 3).map((f) => f.step).join("; ")
  const more = failures.length > 3 ? `; …+${failures.length - 3} more` : ""
  const steps = `${failures.length} recompute step${failures.length === 1 ? "" : "s"}`
  return `${action} succeeded, but rebates may be stale: ${steps} failed (${shown}${more}). Open each affected contract and click Recompute Earned Rebates.`
}

export function warnRecomputeFailures(
  action: string,
  result: { recomputeFailures?: readonly RecomputeFailureLike[] | null } | null | undefined,
): void {
  const failures = result?.recomputeFailures ?? []
  if (failures.length === 0) return
  toast.warning(recomputeFailuresMessage(action, failures), { duration: 12_000 })
}
