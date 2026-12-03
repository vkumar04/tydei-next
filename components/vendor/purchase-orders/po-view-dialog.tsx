import { useQuery } from "@tanstack/react-query"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { getVendorPurchaseOrder } from "@/lib/actions/vendor-purchase-orders"
import { formatCurrency, formatCalendarDate } from "@/lib/formatting"
import { queryKeys } from "@/lib/query-keys"
import { itemCountLabel, poContractLabel } from "@/lib/purchase-orders/labels"
import { ContractPriceFlag } from "@/components/shared/purchase-orders/contract-price-flag"
import { poStatusConfig } from "./types"
import type { VendorPORow } from "./types"

export interface POViewDialogProps {
  vendorId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  selectedPO: VendorPORow | null
}

export function POViewDialog({
  vendorId,
  open,
  onOpenChange,
  selectedPO,
}: POViewDialogProps) {
  const poId = selectedPO?.id ?? ""
  const { data: detail, isLoading, isError } = useQuery({
    queryKey: queryKeys.vendorPurchaseOrders.detail(vendorId, poId),
    queryFn: () => getVendorPurchaseOrder(poId),
    enabled: open && poId.length > 0,
  })
  const lines = detail?.lineItems ?? []
  const hasLotSerial = lines.some((li) => li.lotNumber || li.serialNumber)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Purchase Order Details</DialogTitle>
          <DialogDescription>
            {selectedPO?.poNumber} - {selectedPO?.facilityName}
          </DialogDescription>
        </DialogHeader>
        {selectedPO && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Status</p>
                <Badge
                  className={
                    poStatusConfig[selectedPO.status]?.color ?? "bg-muted text-muted-foreground"
                  }
                >
                  {poStatusConfig[selectedPO.status]?.label ?? selectedPO.status}
                </Badge>
              </div>
              <div className="text-right">
                <p className="text-sm text-muted-foreground">Total Amount</p>
                <p className="text-lg font-bold">
                  {selectedPO.totalCost === null
                    ? "Restricted"
                    : formatCurrency(selectedPO.totalCost, true)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
              <div>
                <p className="text-muted-foreground">Facility</p>
                <p className="font-medium">{selectedPO.facilityName}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Order Date</p>
                <p className="font-medium">{formatCalendarDate(selectedPO.orderDate)}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Type</p>
                <p className="font-medium">{selectedPO.poType}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Contract</p>
                <p className="font-medium">
                  {poContractLabel(
                    {
                      isOffContract: selectedPO.isOffContract,
                      contract: detail?.contractName
                        ? { name: detail.contractName }
                        : null,
                    },
                    lines.map((li) => li.contractName),
                  )}
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium">
                Line Items
                {detail ? ` (${itemCountLabel(lines.length)})` : ""}
              </p>
              {isLoading ? (
                <div className="space-y-2">
                  <Skeleton className="h-9 w-full" />
                  <Skeleton className="h-9 w-full" />
                </div>
              ) : isError ? (
                <p className="text-sm text-destructive">
                  Could not load the line items for this purchase order.
                </p>
              ) : detail === null ? (
                <p className="text-sm text-muted-foreground">
                  Items on this purchase order are priced on a contract managed
                  by the primary vendor, so its line detail is shown to that
                  vendor only.
                </p>
              ) : lines.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No line items on this purchase order.
                </p>
              ) : (
                <div className="rounded-lg border overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Item #</TableHead>
                        <TableHead>Description</TableHead>
                        {hasLotSerial && <TableHead>Lot #</TableHead>}
                        {hasLotSerial && <TableHead>Serial #</TableHead>}
                        <TableHead className="text-right">Qty</TableHead>
                        <TableHead>UOM</TableHead>
                        <TableHead className="text-right">Unit Price</TableHead>
                        <TableHead className="text-right">Extended</TableHead>
                        <TableHead>Contract</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {lines.map((li) => (
                        <TableRow key={li.id}>
                          <TableCell className="font-mono text-sm">
                            {li.itemNumber ?? "-"}
                          </TableCell>
                          <TableCell>{li.description}</TableCell>
                          {hasLotSerial && (
                            <TableCell className="font-mono text-sm">
                              {li.lotNumber ?? "-"}
                            </TableCell>
                          )}
                          {hasLotSerial && (
                            <TableCell className="font-mono text-sm">
                              {li.serialNumber ?? "-"}
                            </TableCell>
                          )}
                          <TableCell className="text-right tabular-nums">
                            {li.quantity}
                          </TableCell>
                          <TableCell>{li.uom}</TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatCurrency(li.unitPrice, true)}
                            <ContractPriceFlag
                              unitPrice={li.unitPrice}
                              contractPrice={li.contractPrice}
                            />
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatCurrency(li.extendedPrice, true)}
                          </TableCell>
                          <TableCell>
                            {li.isOffContract ? (
                              <Badge className="border-0 bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300">
                                Off-contract
                              </Badge>
                            ) : (
                              <Badge className="border-0 bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300">
                                {li.contractName ?? "On-contract"}
                              </Badge>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
