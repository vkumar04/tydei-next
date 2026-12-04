import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import {
  REIMBURSEMENT_BASIS_LABELS,
  reimbursementBasisDescription,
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
  if (!Number.isFinite(amount) || amount <= 0 || basis === "none") return null
  return (
    <Badge
      variant="outline"
      title={reimbursementBasisDescription(basis, contractName)}
      data-testid="reimbursement-basis-badge"
      data-basis={basis}
      className={cn("font-normal text-muted-foreground", className)}
    >
      {REIMBURSEMENT_BASIS_LABELS[basis]}
    </Badge>
  )
}
