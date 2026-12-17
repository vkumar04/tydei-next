"use client"

import { Trash2 } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import { formatCurrency } from "@/lib/formatting"
import { ContractPriceFlag } from "@/components/shared/purchase-orders/contract-price-flag"
import type { UILineItem } from "../po-create-form"

export interface LineItemsTableProps {
  lineItems: UILineItem[]
  onRemoveLineItem: (id: string) => void
  onUpdateQuantity: (id: string, quantity: number) => void
  onUpdatePrice: (id: string, price: number) => void
  onUpdateField: (id: string, field: "lotNumber" | "serialNumber", value: string) => void
}

export function LineItemsTable({
  lineItems,
  onRemoveLineItem,
  onUpdateQuantity,
  onUpdatePrice,
  onUpdateField,
}: LineItemsTableProps) {
  if (lineItems.length === 0) return null

  return (
    <div className="border rounded-lg overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Product Code</TableHead>
            <TableHead>Description</TableHead>
            <TableHead>Contract</TableHead>
            <TableHead className="w-28">Lot #</TableHead>
            <TableHead className="w-28">Serial #</TableHead>
            <TableHead className="w-20">Qty</TableHead>
            <TableHead className="w-28">Unit Price</TableHead>
            <TableHead className="text-right">Extended</TableHead>
            <TableHead className="w-10"></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {lineItems.map((item) => (
            <TableRow key={item._id}>
              <TableCell className="tabular-nums text-sm">
                {item.vendorItemNo ?? ""}
              </TableCell>
              <TableCell
                className="max-w-[200px] truncate"
                title={item.inventoryDescription}
              >
                {item.inventoryDescription}
              </TableCell>
              <TableCell>
                {item.isOffContract ? (
                  <Badge className="border-0 bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300">
                    Off-contract
                  </Badge>
                ) : (
                  <Badge
                    className="max-w-[180px] border-0 bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300"
                    title={item.contractName ?? "On contract"}
                  >
                    <span className="truncate">
                      {item.contractName ?? "On contract"}
                    </span>
                  </Badge>
                )}
              </TableCell>
              <TableCell>
                <Input
                  value={item.lotNumber || ""}
                  onChange={(e) =>
                    onUpdateField(item._id, "lotNumber", e.target.value)
                  }
                  className="h-8 min-w-20 text-sm"
                  aria-label={`Lot number for ${item.vendorItemNo ?? item.inventoryDescription}`}
                  placeholder="Lot"
                />
              </TableCell>
              <TableCell>
                <Input
                  value={item.serialNumber || ""}
                  onChange={(e) =>
                    onUpdateField(item._id, "serialNumber", e.target.value)
                  }
                  className="h-8 min-w-20 text-sm"
                  aria-label={`Serial number for ${item.vendorItemNo ?? item.inventoryDescription}`}
                  placeholder="S/N"
                />
              </TableCell>
              <TableCell>
                <Input
                  type="number"
                  value={item.quantity}
                  onChange={(e) =>
                    onUpdateQuantity(
                      item._id,
                      parseInt(e.target.value) || 1,
                    )
                  }
                  className="w-16 h-8"
                  aria-label={`Quantity for ${item.vendorItemNo ?? item.inventoryDescription}`}
                  min={1}
                />
              </TableCell>
              <TableCell>
                <Input
                  type="number"
                  value={item.unitPrice}
                  onChange={(e) =>
                    onUpdatePrice(
                      item._id,
                      parseFloat(e.target.value) || 0,
                    )
                  }
                  className="w-24 h-8 text-right"
                  aria-label={`Unit price for ${item.vendorItemNo ?? item.inventoryDescription}`}
                  step="0.01"
                  min={0}
                />
                <ContractPriceFlag
                  unitPrice={item.unitPrice}
                  contractPrice={item.isOffContract ? null : item.contractPrice}
                />
              </TableCell>
              <TableCell className="text-right font-medium">
                {formatCurrency(item.quantity * item.unitPrice, true)}
              </TableCell>
              <TableCell>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => onRemoveLineItem(item._id)}
                  aria-label={`Remove ${item.vendorItemNo ?? item.inventoryDescription}`}
                  className="h-8 w-8"
                >
                  <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
