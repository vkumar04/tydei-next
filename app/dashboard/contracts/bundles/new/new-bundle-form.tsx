"use client"

// read-only-guard-skip: rendered only by the new bundle page, which redirects read-only users (redirectUnlessCanMutate)

import { useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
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
import {
  BundleMembersEditor,
  bundleMemberPayload,
  bundleMembersProblem,
  emptyBundleMember,
  type BundleMemberRow,
} from "@/components/contracts/bundle-members-editor"
import { createBundle } from "@/lib/actions/bundles"

type Mode = "all_or_nothing" | "proportional" | "cross_vendor"

export function NewBundleForm({
  contracts,
  vendors,
}: {
  contracts: Array<{ id: string; name: string; vendor: { id: string; name: string } }>
  vendors: Array<{ id: string; name: string }>
}) {
  const router = useRouter()
  const [primaryContractId, setPrimaryContractId] = useState("")
  const [mode, setMode] = useState<Mode>("all_or_nothing")
  const [baseRate, setBaseRate] = useState("")
  const [bonusRate, setBonusRate] = useState("")
  const [acceleratorMultiplier, setAcceleratorMultiplier] = useState("")
  const [facilityBonusRate, setFacilityBonusRate] = useState("")
  const [effectiveStart, setEffectiveStart] = useState("")
  const [effectiveEnd, setEffectiveEnd] = useState("")
  const [members, setMembers] = useState<BundleMemberRow[]>(() => [emptyBundleMember()])
  const [submitting, setSubmitting] = useState(false)

  const isCrossVendor = mode === "cross_vendor"

  async function handleSubmit() {
    if (!primaryContractId) {
      toast.error("Select a primary contract")
      return
    }
    const problem = bundleMembersProblem(mode, members)
    if (problem) {
      toast.error(problem)
      return
    }
    setSubmitting(true)
    try {
      const result = await createBundle({
        primaryContractId,
        complianceMode: mode,
        baseRate: baseRate ? Number(baseRate) : undefined,
        bonusRate: bonusRate ? Number(bonusRate) : undefined,
        acceleratorMultiplier: acceleratorMultiplier
          ? Number(acceleratorMultiplier)
          : undefined,
        facilityBonusRate: facilityBonusRate
          ? Number(facilityBonusRate)
          : undefined,
        effectiveStart: effectiveStart || undefined,
        effectiveEnd: effectiveEnd || undefined,
        members: bundleMemberPayload(mode, members),
      })
      if (!result.ok) {
        toast.error(`Couldn't create the bundle: ${result.error}`)
        setSubmitting(false)
        return
      }
      toast.success("Bundle created")
      router.push(`/dashboard/contracts/bundles/${result.data.id}`)
    } catch {
      toast.error("Couldn't create the bundle. Please try again.")
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Bundle details</CardTitle>
          <CardDescription>
            Compliance mode determines which member fields apply.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Primary contract *</Label>
            <Select
              value={primaryContractId}
              onValueChange={setPrimaryContractId}
            >
              <SelectTrigger>
                <SelectValue placeholder="Select primary contract" />
              </SelectTrigger>
              <SelectContent>
                {contracts.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name} ({c.vendor.name})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Compliance mode</Label>
            <Select value={mode} onValueChange={(v) => setMode(v as Mode)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all_or_nothing">
                  All-or-nothing (base + bonus + accelerator)
                </SelectItem>
                <SelectItem value="proportional">
                  Proportional (weighted compliance × base rate)
                </SelectItem>
                <SelectItem value="cross_vendor">
                  Cross-vendor (per-vendor rebate + facility bonus)
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Base rebate rate (%)</Label>
            <Input
              type="number"
              step="0.1"
              placeholder="e.g. 2"
              value={baseRate}
              onChange={(e) => setBaseRate(e.target.value)}
            />
          </div>
          {mode === "all_or_nothing" && (
            <>
              <div className="space-y-1.5">
                <Label>Bonus rate (%) — applies at 120% of all minimums</Label>
                <Input
                  type="number"
                  step="0.1"
                  placeholder="e.g. 1"
                  value={bonusRate}
                  onChange={(e) => setBonusRate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Accelerator multiplier — applies at 150%</Label>
                <Input
                  type="number"
                  step="0.1"
                  placeholder="e.g. 1.5"
                  value={acceleratorMultiplier}
                  onChange={(e) => setAcceleratorMultiplier(e.target.value)}
                />
              </div>
            </>
          )}
          {isCrossVendor && (
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Facility bonus rate (%) — applies when all compliant</Label>
              <Input
                type="number"
                step="0.1"
                placeholder="e.g. 1"
                value={facilityBonusRate}
                onChange={(e) => setFacilityBonusRate(e.target.value)}
              />
            </div>
          )}
          <div className="space-y-1.5">
            <Label>Effective start</Label>
            <Input
              type="date"
              value={effectiveStart}
              onChange={(e) => setEffectiveStart(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Effective end</Label>
            <Input
              type="date"
              value={effectiveEnd}
              onChange={(e) => setEffectiveEnd(e.target.value)}
            />
          </div>
        </CardContent>
      </Card>

      <BundleMembersEditor
        mode={mode}
        members={members}
        onChange={setMembers}
        contracts={contracts}
        vendors={vendors}
      />

      <div className="flex justify-end">
        <Button onClick={handleSubmit} disabled={submitting}>
          {submitting ? "Creating…" : "Create bundle"}
        </Button>
      </div>
    </div>
  )
}
