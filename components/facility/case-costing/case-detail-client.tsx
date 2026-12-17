"use client"

import Link from "next/link"
import { useState } from "react"
import { ArrowLeft, Link2, Unlink } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ReadOnlyGuard } from "@/components/shared/auth/can"
import { useCaseDetail, useSetCasePayorContract } from "@/hooks/use-case-costing"
import { calculateMargin } from "@/lib/case-costing/score-calc"
import { formatCalendarDate, formatCurrency, formatPercent } from "@/lib/formatting"
import { cn } from "@/lib/utils"
import type { CaseDetail, CasePayorContractOption } from "@/lib/actions/cases"
import { ReimbursementBasisBadge } from "./reimbursement-basis"
import { payorClassDisplayLabel } from "@/lib/case-costing/case-costing-labels"

const LINK_SOURCE_LABELS: Record<string, string> = {
  manual: "linked by hand",
  import: "linked on import",
  backfill: "linked by backfill",
}

function contractLabel(c: CasePayorContractOption): string {
  return `${c.payorName} — ${c.contractNumber} (${c.effectiveDate} to ${c.expirationDate})`
}

export function CaseDetailClient({ caseId }: { caseId: string }) {
  const { data } = useCaseDetail(caseId)
  if (!data) return null
  return <CaseDetailView detail={data} />
}

function CaseDetailView({ detail }: { detail: CaseDetail }) {
  const priced = detail.totalReimbursement > 0
  const margin = calculateMargin({
    totalSpend: detail.totalSpend,
    totalReimbursement: detail.totalReimbursement,
  })

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" asChild>
          <Link href="/dashboard/case-costing" aria-label="Back to case costing">
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <div>
          <h1 className="text-xl font-semibold">Case {detail.caseNumber}</h1>
          <p className="text-sm text-muted-foreground">
            {detail.surgeonName ?? "Unknown surgeon"} · {formatCalendarDate(detail.dateOfSurgery)}
            {detail.primaryCptCode ? ` · CPT ${detail.primaryCptCode}` : ""}
            {payorClassDisplayLabel(detail.payorClass)
              ? ` · ${payorClassDisplayLabel(detail.payorClass)}`
              : ""}
          </p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Supply spend</p>
            <p className="text-2xl font-bold tabular-nums" data-testid="case-detail-spend">
              {formatCurrency(detail.totalSpend)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="space-y-1 pt-6">
            <p className="text-sm text-muted-foreground">Reimbursement</p>
            <p className="text-2xl font-bold tabular-nums" data-testid="case-detail-reimbursement">
              {priced ? formatCurrency(detail.totalReimbursement) : "—"}
            </p>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <ReimbursementBasisBadge
                amount={detail.totalReimbursement}
                basis={detail.reimbursementBasis}
                contractName={detail.reimbursementContractName}
              />
              {priced && detail.reimbursementContractName ? (
                <span>{detail.reimbursementContractName}</span>
              ) : null}
              {!priced ? <span>Unpriced: no stored amount and no contract rate</span> : null}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Margin</p>
            <p
              className={cn(
                "text-2xl font-bold tabular-nums",
                !priced
                  ? "text-muted-foreground"
                  : margin.grossMargin >= 0
                    ? "text-green-600 dark:text-green-400"
                    : "text-red-600 dark:text-red-400",
              )}
              data-testid="case-detail-margin"
            >
              {priced
                ? `${formatCurrency(margin.grossMargin)} · ${formatPercent(margin.marginPct)}`
                : "—"}
            </p>
            <p className="text-xs text-muted-foreground">
              Compliance: {detail.complianceStatus.replace(/_/g, " ")}
            </p>
          </CardContent>
        </Card>
      </div>

      <PayorContractLinkCard key={detail.payorLink.payorContractId ?? "none"} detail={detail} />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Procedures</CardTitle>
        </CardHeader>
        <CardContent>
          {detail.procedures.length === 0 ? (
            <p className="text-sm text-muted-foreground">No procedures recorded.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>CPT</TableHead>
                  <TableHead>Description</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {detail.procedures.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="tabular-nums">{p.cptCode}</TableCell>
                    <TableCell>{p.description ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Supplies</CardTitle>
        </CardHeader>
        <CardContent>
          {detail.supplies.length === 0 ? (
            <p className="text-sm text-muted-foreground">No supplies recorded.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead>Vendor item #</TableHead>
                  <TableHead className="text-right">Unit cost</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="text-right">Extended</TableHead>
                  <TableHead>Contract</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {detail.supplies.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell>{s.materialName}</TableCell>
                    <TableCell className="tabular-nums">{s.vendorItemNo ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatCurrency(s.usedCost)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{s.quantity}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatCurrency(s.extendedCost)}
                    </TableCell>
                    <TableCell>
                      <Badge variant={s.isOnContract ? "default" : "secondary"}>
                        {s.isOnContract ? "On contract" : "Off contract"}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function PayorContractLinkCard({ detail }: { detail: CaseDetail }) {
  const setLink = useSetCasePayorContract()
  const link = detail.payorLink
  const [selected, setSelected] = useState<string>(link.payorContractId ?? "")
  const options = detail.payorContractOptions
  const changed = selected !== "" && selected !== link.payorContractId

  return (
    <Card data-testid="case-payor-link-card">
      <CardHeader>
        <CardTitle className="text-base">Payor contract</CardTitle>
        <CardDescription>
          A stored reimbursement always wins. Otherwise a linked case is priced from that
          contract alone, and an unlinked case from every active or expired payor contract
          whose term covers the surgery date.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="text-sm" data-testid="case-payor-link-current">
          {link.contract ? (
            <div className="space-y-1">
              <p>
                <Link2 className="mr-1 inline h-4 w-4" />
                Linked to <strong>{contractLabel(link.contract)}</strong>
                {link.source && LINK_SOURCE_LABELS[link.source]
                  ? `, ${LINK_SOURCE_LABELS[link.source]}`
                  : ""}
              </p>
              {!link.honored ? (
                <p className="text-amber-700 dark:text-amber-400" data-testid="case-payor-link-warning">
                  This link is ignored: only active and expired contracts price cases. The case
                  is priced as if it had no link.
                </p>
              ) : !link.inTerm ? (
                <p className="text-amber-700 dark:text-amber-400" data-testid="case-payor-link-warning">
                  The surgery date is outside this contract&apos;s term, so the link prices the
                  case at $0 unless it has a stored reimbursement. Link an in-term contract or
                  clear the link.
                </p>
              ) : null}
            </div>
          ) : link.payorContractId ? (
            <p className="text-amber-700 dark:text-amber-400" data-testid="case-payor-link-warning">
              Linked to a payor contract that no longer exists; the case is priced as if it had
              no link.
            </p>
          ) : (
            <p className="text-muted-foreground">Not linked to a payor contract.</p>
          )}
        </div>

        <ReadOnlyGuard title="Read-only access can't change the payor contract">
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[280px] flex-1">
              <Select value={selected} onValueChange={setSelected} disabled={options.length === 0}>
                <SelectTrigger aria-label="Payor contract for this case">
                  <SelectValue
                    placeholder={
                      options.length === 0
                        ? "No active or expired contract covers the surgery date"
                        : "Choose a payor contract"
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  {options.map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      {contractLabel(o)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              disabled={!changed || setLink.isPending}
              onClick={() =>
                setLink.mutate({ caseId: detail.id, payorContractId: selected })
              }
            >
              <Link2 className="mr-2 h-4 w-4" />
              Link contract
            </Button>
            <Button
              variant="outline"
              disabled={!link.payorContractId || setLink.isPending}
              onClick={() => setLink.mutate({ caseId: detail.id, payorContractId: null })}
            >
              <Unlink className="mr-2 h-4 w-4" />
              Clear link
            </Button>
          </div>
        </ReadOnlyGuard>
      </CardContent>
    </Card>
  )
}
