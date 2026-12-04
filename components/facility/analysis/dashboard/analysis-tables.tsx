"use client"

import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  usdCompact,
  usdDelta,
  pctFromFraction,
} from "@/components/facility/analysis/dashboard/format"
import { formatCurrency } from "@/lib/formatting"
import type {
  CategoryAspRow,
  VendorShareRow,
  SupplySpendRow,
  CategoryImpactRow,
} from "@/components/facility/analysis/dashboard/model"

const NUM = "text-right tabular-nums"

const SCROLL = "h-[360px] overflow-y-auto"
const STICKY_HEAD = "sticky top-0 z-10 bg-card"

export function CategoryAspTable({ rows }: { rows: CategoryAspRow[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Category Spend &amp; ASP</CardTitle>
        <p className="text-sm text-muted-foreground">
          Average selling price and spend by category.
        </p>
      </CardHeader>
      <CardContent>
        <div className={SCROLL}>
        <Table>
          <TableHeader className={STICKY_HEAD}>
            <TableRow>
              <TableHead>Category</TableHead>
              <TableHead className="text-right">Spend</TableHead>
              <TableHead className="text-right">ASP</TableHead>
              <TableHead className="text-right">Share</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.category}>
                <TableCell className="font-medium">{row.category}</TableCell>
                <TableCell className={NUM}>{usdCompact(row.spend)}</TableCell>
                <TableCell className={NUM}>
                  {formatCurrency(row.asp)}
                </TableCell>
                <TableCell className={NUM}>
                  {pctFromFraction(row.share)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        </div>
      </CardContent>
    </Card>
  )
}

export function VendorSpendShareTable({ rows }: { rows: VendorShareRow[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Vendor share of facility spend</CardTitle>
        <p className="text-sm text-muted-foreground">
          Each vendor&apos;s share of this facility&apos;s supply spend.
        </p>
      </CardHeader>
      <CardContent>
        <div className={SCROLL}>
        <Table>
          <TableHeader className={STICKY_HEAD}>
            <TableRow>
              <TableHead>Vendor</TableHead>
              <TableHead className="text-right">Spend</TableHead>
              <TableHead className="text-right">Share of Facility Spend</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.vendor}>
                <TableCell className="font-medium">{row.vendor}</TableCell>
                <TableCell className={NUM}>{usdCompact(row.spend)}</TableCell>
                <TableCell className={NUM}>
                  {pctFromFraction(row.share)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        </div>
      </CardContent>
    </Card>
  )
}

export function SupplySpendTable({ rows }: { rows: SupplySpendRow[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Supply spend by category</CardTitle>
        <p className="text-sm text-muted-foreground">
          Annual supply spend from your COG data, by category. Per-procedure
          margin is on the Reports True Margin tab.
        </p>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Category</TableHead>
              <TableHead className="text-right">Supply Spend</TableHead>
              <TableHead className="text-right">Share of Spend</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.category}>
                <TableCell className="font-medium">{row.category}</TableCell>
                <TableCell className={NUM}>{usdCompact(row.spend)}</TableCell>
                <TableCell className={NUM}>
                  {pctFromFraction(row.share)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}

export function IndividualImpactTable({
  rows,
}: {
  rows: CategoryImpactRow[]
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Individual Impact by Category</CardTitle>
        <p className="text-sm text-muted-foreground">
          The modeled saving allocated by spend share, and its lift in points
          of facility revenue.
        </p>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Category</TableHead>
              <TableHead className="text-right">Annual Impact</TableHead>
              <TableHead className="text-right">Margin Lift</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.category}>
                <TableCell className="font-medium">{row.category}</TableCell>
                <TableCell
                  className={
                    row.annualImpact > 0
                      ? `${NUM} text-emerald-600`
                      : NUM
                  }
                >
                  {usdDelta(row.annualImpact)}
                </TableCell>
                <TableCell className={NUM}>
                  +{row.marginLiftPoints.toFixed(2)} pts
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}
