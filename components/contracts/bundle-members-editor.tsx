"use client"

import { Trash2, Plus } from "lucide-react"
import { newRowKey } from "@/hooks/use-row-keys"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import type { BundleComplianceMode } from "@/lib/contracts/bundle-evaluate"
import {
  BUNDLE_WEIGHT_TOTAL,
  bundleWeightTotal,
  validateBundleMembers,
} from "@/lib/contracts/bundle-member-validation"

export interface BundleMemberRow {
  _uid: string
  contractId: string
  vendorId: string
  minimumSpend: string
  weightPercent: string
  rebateContribution: string
}

export interface BundleMemberPayload {
  contractId?: string
  vendorId?: string
  weightPercent: number
  minimumSpend?: number
  rebateContribution?: number
}

export function emptyBundleMember(): BundleMemberRow {
  return {
    _uid: newRowKey("member"),
    contractId: "",
    vendorId: "",
    minimumSpend: "",
    weightPercent: "0",
    rebateContribution: "",
  }
}

export function bundleMemberRowFrom(m: {
  contractId: string | null
  vendorId: string | null
  minimumSpend: number | null
  weightPercent: number
  rebateContribution: number | null
}): BundleMemberRow {
  return {
    _uid: newRowKey("member"),
    contractId: m.contractId ?? "",
    vendorId: m.vendorId ?? "",
    minimumSpend: m.minimumSpend == null ? "" : String(m.minimumSpend),
    weightPercent: String(m.weightPercent),
    rebateContribution:
      m.rebateContribution == null ? "" : String(m.rebateContribution),
  }
}

export function bundleMemberPayload(
  mode: BundleComplianceMode,
  rows: readonly BundleMemberRow[],
): BundleMemberPayload[] {
  const crossVendor = mode === "cross_vendor"
  return rows.map((m) => ({
    contractId: !crossVendor && m.contractId ? m.contractId : undefined,
    vendorId: crossVendor && m.vendorId ? m.vendorId : undefined,
    weightPercent: mode === "proportional" ? Number(m.weightPercent || "0") : 0,
    minimumSpend: m.minimumSpend ? Number(m.minimumSpend) : undefined,
    rebateContribution:
      crossVendor && m.rebateContribution !== ""
        ? Number(m.rebateContribution)
        : undefined,
  }))
}

export function bundleMembersProblem(
  mode: BundleComplianceMode,
  rows: readonly BundleMemberRow[],
): string | null {
  return validateBundleMembers(mode, bundleMemberPayload(mode, rows))
}

export function BundleMembersEditor({
  mode,
  members,
  onChange,
  contracts,
  vendors,
}: {
  mode: BundleComplianceMode
  members: BundleMemberRow[]
  onChange: (next: BundleMemberRow[]) => void
  contracts: Array<{ id: string; name: string }>
  vendors: Array<{ id: string; name: string }>
}) {
  const isCrossVendor = mode === "cross_vendor"
  const weightTotal = bundleWeightTotal(
    members.map((m) => ({ weightPercent: Number(m.weightPercent || "0") })),
  )
  const chosenContracts = new Set(members.map((m) => m.contractId).filter(Boolean))
  const chosenVendors = new Set(members.map((m) => m.vendorId).filter(Boolean))

  const update = (uid: string, patch: Partial<BundleMemberRow>) =>
    onChange(members.map((x) => (x._uid === uid ? { ...x, ...patch } : x)))

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle>Members</CardTitle>
          <CardDescription>
            {isCrossVendor
              ? "Each row: vendor, minimum spend and rebate contribution %."
              : mode === "proportional"
                ? "Each row: contract, minimum spend and weight. Weights must add up to 100%."
                : "Each row: contract and minimum spend."}
          </CardDescription>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange([...members, emptyBundleMember()])}
        >
          <Plus className="mr-1 h-3.5 w-3.5" />
          Add member
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {members.map((m) => (
          <div key={m._uid} className="grid gap-2 sm:grid-cols-6 rounded border p-3">
            {isCrossVendor ? (
              <div className="sm:col-span-2 space-y-1">
                <Label className="text-xs">Vendor</Label>
                <Select
                  value={m.vendorId}
                  onValueChange={(v) => update(m._uid, { vendorId: v })}
                >
                  <SelectTrigger className="h-8">
                    <SelectValue placeholder="Pick vendor" />
                  </SelectTrigger>
                  <SelectContent>
                    {vendors.map((v) => (
                      <SelectItem
                        key={v.id}
                        value={v.id}
                        disabled={v.id !== m.vendorId && chosenVendors.has(v.id)}
                      >
                        {v.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <div className="sm:col-span-2 space-y-1">
                <Label className="text-xs">Contract</Label>
                <Select
                  value={m.contractId}
                  onValueChange={(v) => update(m._uid, { contractId: v })}
                >
                  <SelectTrigger className="h-8">
                    <SelectValue placeholder="Pick contract" />
                  </SelectTrigger>
                  <SelectContent>
                    {contracts.map((c) => (
                      <SelectItem
                        key={c.id}
                        value={c.id}
                        disabled={c.id !== m.contractId && chosenContracts.has(c.id)}
                      >
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="sm:col-span-1 space-y-1">
              <Label className="text-xs">Min spend $</Label>
              <Input
                className="h-8"
                type="number"
                min="0"
                value={m.minimumSpend}
                onChange={(e) => update(m._uid, { minimumSpend: e.target.value })}
              />
            </div>
            {mode === "proportional" && (
              <div className="sm:col-span-1 space-y-1">
                <Label className="text-xs">Weight %</Label>
                <Input
                  className="h-8"
                  type="number"
                  step="1"
                  min="0"
                  max="100"
                  value={m.weightPercent}
                  onChange={(e) => update(m._uid, { weightPercent: e.target.value })}
                />
              </div>
            )}
            {isCrossVendor && (
              <div className="sm:col-span-1 space-y-1">
                <Label className="text-xs">Rebate %</Label>
                <Input
                  className="h-8"
                  type="number"
                  step="0.1"
                  min="0"
                  value={m.rebateContribution}
                  onChange={(e) =>
                    update(m._uid, { rebateContribution: e.target.value })
                  }
                />
              </div>
            )}
            <div className="flex items-end justify-end">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Remove member"
                disabled={members.length === 1}
                onClick={() => onChange(members.filter((x) => x._uid !== m._uid))}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          </div>
        ))}
        {mode === "proportional" && (
          <p
            className={
              Math.abs(weightTotal - BUNDLE_WEIGHT_TOTAL) > 0.01
                ? "text-sm text-destructive"
                : "text-sm text-muted-foreground"
            }
          >
            Weights total {weightTotal}% of {BUNDLE_WEIGHT_TOTAL}%.
          </p>
        )}
      </CardContent>
    </Card>
  )
}
