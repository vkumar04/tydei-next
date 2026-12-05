import { Badge } from "@/components/ui/badge"
import type { VendorCogRecordRow } from "@/lib/actions/vendor-cog"

export function VendorCogMatchBadge({
  row,
}: {
  row: Pick<VendorCogRecordRow, "isOnContract" | "matchStatus">
}) {
  if (row.matchStatus === "price_variance") {
    return <Badge variant="outline">Price variance</Badge>
  }
  if (row.isOnContract) return <Badge>On contract</Badge>
  return <Badge variant="secondary">Off contract</Badge>
}
