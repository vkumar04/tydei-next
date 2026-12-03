import { Badge } from "@/components/ui/badge"
import { isPriceVariance } from "@/lib/contracts/compliance"
import { formatCurrency } from "@/lib/formatting"

export function ContractPriceFlag({
  unitPrice,
  contractPrice,
}: {
  unitPrice: number
  contractPrice: number | null | undefined
}) {
  if (!isPriceVariance(unitPrice, contractPrice)) return null
  return (
    <Badge
      variant="outline"
      className="ml-1 border-red-300 text-red-700 dark:border-red-800 dark:text-red-300"
      title="More than 5% above the contract price; counts as a price variance in contract compliance"
    >
      Above contract {formatCurrency(contractPrice ?? 0, true)}
    </Badge>
  )
}
