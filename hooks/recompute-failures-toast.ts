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
  const cogRematch = (f: RecomputeFailureLike) => /^(?:vendor|facility)-cog-rematch\b/.test(f.step)
  const remedies: string[] = []
  if (failures.some((f) => !cogRematch(f))) {
    remedies.push("Open each affected contract and click Recompute Earned Rebates.")
  }
  if (failures.some((f) => f.step.startsWith("facility-cog-rematch"))) {
    remedies.push('Run "Re-run match" on COG Data to refresh the facility\'s contract matches.')
  }
  if (failures.some((f) => f.step.startsWith("vendor-cog-rematch"))) {
    remedies.push(
      "Recompute Earned Rebates does not redo the vendor's COG match: ask an admin to run Re-match vendor COG under Admin → Vendors.",
    )
  }
  const stale = failures.every(cogRematch) ? "COG matches may be stale" : "rebates may be stale"
  return `${action} succeeded, but ${stale}: ${steps} failed (${shown}${more}). ${remedies.join(" ")}`
}

export function warnRecomputeFailures(
  action: string,
  result: { recomputeFailures?: readonly RecomputeFailureLike[] | null } | null | undefined,
): void {
  const failures = result?.recomputeFailures ?? []
  if (failures.length === 0) return
  toast.warning(recomputeFailuresMessage(action, failures), { duration: 12_000 })
}
