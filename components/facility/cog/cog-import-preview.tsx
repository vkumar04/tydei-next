"use client"

import { keyedBy } from "@/lib/utils/keyed-list"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { AlertTriangle } from "lucide-react"
import type { COGRecordInput } from "@/lib/validators/cog-records"

interface COGImportPreviewProps {
  records: COGRecordInput[]
  duplicates: number
  errors: string[]
}

export function COGImportPreview({
  records,
  duplicates,
  errors,
}: COGImportPreviewProps) {
  const preview = records.slice(0, 10)
  const missingVendorItemNo = records.filter(
    (r) => !r.vendorItemNo || r.vendorItemNo.trim() === "",
  ).length
  const missingPct =
    records.length > 0 ? (missingVendorItemNo / records.length) * 100 : 0

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Badge variant="default">{records.length} records</Badge>
        {duplicates > 0 && (
          <Badge variant="secondary">{duplicates} potential duplicates</Badge>
        )}
      </div>

      {errors.length > 0 && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertDescription>
            {errors.length} validation error(s): {errors.slice(0, 3).join(", ")}
            {errors.length > 3 && `... and ${errors.length - 3} more`}
          </AlertDescription>
        </Alert>
      )}

      {missingPct >= 50 && records.length > 0 && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertDescription>
            <strong>
              {missingVendorItemNo} of {records.length} rows ({missingPct.toFixed(0)}%) have no Vendor Item #.
            </strong>{" "}
            These rows <strong>cannot match your contract pricing</strong> —
            on-contract spend will report as $0. Check the column mapping for
            your vendor-item / catalog / ref column; the import appears to have
            missed it.
          </AlertDescription>
        </Alert>
      )}

      <div className="rounded-md border max-h-64 overflow-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Inv #</TableHead>
              <TableHead>Vendor Item #</TableHead>
              <TableHead>Description</TableHead>
              <TableHead>Vendor</TableHead>
              <TableHead className="text-right">Unit Cost</TableHead>
              <TableHead>Date</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {keyedBy(preview, (r) => JSON.stringify(r)).map(({ key, item: r }) => (
              <TableRow key={key}>
                <TableCell className="tabular-nums text-xs">
                  {r.inventoryNumber}
                </TableCell>
                <TableCell className="tabular-nums text-xs">
                  {r.vendorItemNo ?? <span className="text-destructive">—</span>}
                </TableCell>
                <TableCell className="max-w-[200px] truncate">
                  {r.inventoryDescription}
                </TableCell>
                <TableCell>{r.vendorName ?? "—"}</TableCell>
                <TableCell className="text-right">
                  ${r.unitCost.toFixed(2)}
                </TableCell>
                <TableCell>{r.transactionDate}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {records.length > 10 && (
        <p className="text-xs text-muted-foreground">
          Showing first 10 of {records.length} records
        </p>
      )}
    </div>
  )
}
