import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import {
  REIMBURSEMENT_BASIS_LABELS,
  estimatedFromLabel,
  reimbursementBasisDescription,
  reimbursementBasisKind,
  type ReimbursementBasis,
} from "@/lib/case-costing/reimbursement-basis"

export function ReimbursementBasisBadge({
  amount,
  basis,
  contractName,
  className,
}: {
  amount: number
  basis: ReimbursementBasis
  contractName?: string | null
  className?: string
}) {
  const kind = reimbursementBasisKind(amount, basis)
  if (kind === "unpriced") return null
  const description = reimbursementBasisDescription(basis, contractName)
  if (kind === "estimated") {
    return (
      <Badge
        variant="secondary"
        title={description}
        data-testid="reimbursement-basis-badge"
        data-basis={basis}
        className={cn(
          "max-w-[16rem] truncate bg-amber-100 font-normal text-amber-900 dark:bg-amber-900/40 dark:text-amber-100",
          className,
        )}
      >
        {estimatedFromLabel(contractName)}
      </Badge>
    )
  }
  return (
    <Badge
      variant="outline"
      title={description}
      data-testid="reimbursement-basis-badge"
      data-basis={basis}
      className={cn("font-normal text-muted-foreground", className)}
    >
      {REIMBURSEMENT_BASIS_LABELS[basis]}
    </Badge>
  )
}
