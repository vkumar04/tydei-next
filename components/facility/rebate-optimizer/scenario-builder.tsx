"use client"

import { useMemo, useState } from "react"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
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
import { Badge } from "@/components/ui/badge"
import { Plus, Lightbulb } from "lucide-react"
import { formatCurrency } from "@/lib/formatting"
import { nextTierRebateLabel } from "@/lib/rebate-optimizer/what-if"
import type { RebateOpportunity } from "@/lib/actions/rebate-optimizer-engine"

export const REBATE_TYPE_OPTIONS = [
  { value: "SPEND_REBATE", label: "Spend Rebate" },
  { value: "CARVE_OUT", label: "Carve Out (display only)" },
  { value: "TIE_IN_CAPITAL", label: "Tie-In Capital (display only)" },
] as const

export type RebateTypeOption = (typeof REBATE_TYPE_OPTIONS)[number]["value"]

export interface RebateScenarioInput {
  label: string
  contractId: string
  contractName: string
  vendorName: string
  rebateType: RebateTypeOption
  projectedSpend: number
  marketSharePercent: number | null
  tierOverride: number | null
  opportunity: RebateOpportunity
}

interface ScenarioBuilderProps {
  opportunities: RebateOpportunity[]
  onAddScenario: (scenario: RebateScenarioInput) => void
}

export function ScenarioBuilder({
  opportunities,
  onAddScenario,
}: ScenarioBuilderProps) {
  const [contractId, setContractId] = useState<string>("")
  const [rebateType, setRebateType] = useState<RebateTypeOption>("SPEND_REBATE")
  const [projectedSpend, setProjectedSpend] = useState<string>("")
  const [marketShare, setMarketShare] = useState<string>("")
  const [tierOverride, setTierOverride] = useState<string>("")

  if (!contractId && opportunities.length > 0) {
    const first = opportunities[0]
    if (first && first.contractId) {
      setContractId(first.contractId)
      setProjectedSpend((first.currentSpend + first.spendNeeded).toFixed(0))
    }
  }

  const selected = useMemo<RebateOpportunity | null>(() => {
    return (
      opportunities.find((o) => o.contractId === contractId) ?? null
    )
  }, [opportunities, contractId])

  const parsedSpend = Number(projectedSpend)
  const parsedShare = marketShare === "" ? null : Number(marketShare)
  const parsedTier = tierOverride === "" ? null : Number(tierOverride)

  const canSubmit =
    selected !== null &&
    Number.isFinite(parsedSpend) &&
    parsedSpend > 0 &&
    (parsedShare === null ||
      (Number.isFinite(parsedShare) && parsedShare >= 0 && parsedShare <= 100)) &&
    (parsedTier === null || (Number.isFinite(parsedTier) && parsedTier >= 1))

  function handleAdd() {
    if (!selected || !canSubmit) return
    const label = `${selected.vendorName} — ${formatCurrency(parsedSpend)}`
    onAddScenario({
      label,
      contractId: selected.contractId,
      contractName: selected.contractName,
      vendorName: selected.vendorName,
      rebateType,
      projectedSpend: parsedSpend,
      marketSharePercent: parsedShare,
      tierOverride: parsedTier,
      opportunity: selected,
    })
  }

  if (opportunities.length === 0) {
    return null
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Lightbulb className="h-5 w-5 text-primary" />
          Scenario Builder
        </CardTitle>
        <CardDescription>
          Model a what-if rebate scenario. Pick a contract, choose the rebate
          type, and enter projected spend.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5">
          <div className="space-y-2 lg:col-span-2">
            <Label htmlFor="scenario-contract">Contract</Label>
            <Select value={contractId} onValueChange={setContractId}>
              <SelectTrigger id="scenario-contract">
                <SelectValue placeholder="Select contract" />
              </SelectTrigger>
              <SelectContent>
                {opportunities.map((o) => (
                  <SelectItem key={o.contractId} value={o.contractId}>
                    {o.vendorName} — {o.contractName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="scenario-rebate-type">Rebate Type</Label>
            <Select
              value={rebateType}
              onValueChange={(v) => setRebateType(v as RebateTypeOption)}
            >
              <SelectTrigger id="scenario-rebate-type">
                <SelectValue placeholder="Select type" />
              </SelectTrigger>
              <SelectContent>
                {REBATE_TYPE_OPTIONS.map((t) => (
                  <SelectItem key={t.value} value={t.value}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="scenario-spend">Projected Spend ($)</Label>
            <Input
              id="scenario-spend"
              type="number"
              inputMode="decimal"
              min={0}
              placeholder="0"
              value={projectedSpend}
              onChange={(e) => setProjectedSpend(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="scenario-tier">
              Target Tier
              <span className="ml-1 text-xs text-muted-foreground">
                (optional)
              </span>
            </Label>
            <Input
              id="scenario-tier"
              type="number"
              inputMode="numeric"
              min={1}
              placeholder={selected ? String(selected.nextTierNumber) : "—"}
              value={tierOverride}
              onChange={(e) => setTierOverride(e.target.value)}
            />
          </div>
        </div>

        {/* oxlint-disable-next-line no-constant-binary-expression -- market-share input stays hidden until the optimizer models market-share rebate types */}
        {false && (
          <div className="mt-4 max-w-sm space-y-2">
            <Label htmlFor="scenario-share">Market Share (%)</Label>
            <Input
              id="scenario-share"
              type="number"
              inputMode="decimal"
              min={0}
              max={100}
              step="0.1"
              placeholder="0–100"
              value={marketShare}
              onChange={(e) => setMarketShare(e.target.value)}
            />
          </div>
        )}

        {selected && (
          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Badge variant="outline">
              Current spend {formatCurrency(selected.currentSpend)}
            </Badge>
            <Badge variant="outline">
              Next tier at {formatCurrency(selected.nextTierThreshold)}
            </Badge>
            <Badge variant="outline">
              {nextTierRebateLabel(selected)}
            </Badge>
          </div>
        )}

        <div className="mt-6 flex justify-end">
          <Button onClick={handleAdd} disabled={!canSubmit}>
            <Plus className="mr-2 h-4 w-4" />
            Add Scenario
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
