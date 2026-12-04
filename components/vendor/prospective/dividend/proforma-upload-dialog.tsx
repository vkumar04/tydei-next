"use client"

import { useState } from "react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { FileUploadDialog } from "./file-upload-dialog"
import { DivisionChoiceSelect, useDivisionChoice } from "./division-choice"
import type { IngestProformaResult } from "@/lib/actions/proforma-statements"

export function ProformaUploadDialog({
  open,
  onOpenChange,
  facilities,
  onImported,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  facilities: { id: string; name: string }[]
  onImported?: (result: IngestProformaResult) => void
}) {
  const [target, setTarget] = useState<"connected" | "unconnected">(
    facilities.length > 0 ? "connected" : "unconnected",
  )
  const [connectedId, setConnectedId] = useState(facilities[0]?.id ?? "")
  const [adhocName, setAdhocName] = useState("")
  const division = useDivisionChoice(open)
  const divisionField: Record<string, string> = division.value
    ? { vendorDivisionId: division.value }
    : {}

  return (
    <FileUploadDialog<IngestProformaResult>
      open={open}
      onOpenChange={onOpenChange}
      title="Upload P&L statement"
      description="Load the facility's Steady State Proforma. One row per line item, with the label in one column and the amount in another — e.g. “Medical supplies and services | 12,316,248”. Accounting negatives in parentheses are understood."
      endpoint="/api/import-proforma"
      buildFields={(): Record<string, string> | null => {
        if (target === "connected") {
          return connectedId ? { facilityId: connectedId, ...divisionField } : null
        }
        const trimmed = adhocName.trim()
        return trimmed ? { adhocName: trimmed, ...divisionField } : null
      }}
      missingFieldsMessage={
        target === "connected"
          ? "Pick the facility this statement belongs to."
          : "Enter a name for the facility this statement belongs to."
      }
      onImported={onImported}
      successMessage={(r) =>
        `Loaded ${r.matchedCount} P&L line${r.matchedCount === 1 ? "" : "s"} for ${r.facilityLabel}`
      }
    >
      <div className="flex flex-col gap-3">
        <Label className="text-xs text-muted-foreground">
          Assign to facility
        </Label>
        <div className="flex flex-col gap-3 sm:flex-row">
          <button
            type="button"
            onClick={() => setTarget("connected")}
            aria-pressed={target === "connected"}
            className={`flex flex-1 flex-col gap-1 rounded-md border p-3 text-left ${
              target === "connected"
                ? "border-primary bg-primary/5"
                : "border-border"
            }`}
          >
            <span className="text-sm font-medium">Connected facility</span>
            <span className="text-[11px] text-muted-foreground">
              A facility already set up in the system.
            </span>
          </button>
          <button
            type="button"
            onClick={() => setTarget("unconnected")}
            aria-pressed={target === "unconnected"}
            className={`flex flex-1 flex-col gap-1 rounded-md border p-3 text-left ${
              target === "unconnected"
                ? "border-primary bg-primary/5"
                : "border-border"
            }`}
          >
            <span className="text-sm font-medium">Unconnected facility</span>
            <span className="text-[11px] text-muted-foreground">
              A prospect not yet in the system — enter a name.
            </span>
          </button>
        </div>
        {target === "connected" ? (
          <Select value={connectedId} onValueChange={setConnectedId}>
            <SelectTrigger>
              <SelectValue placeholder="Select facility…" />
            </SelectTrigger>
            <SelectContent>
              {facilities.map((f) => (
                <SelectItem key={f.id} value={f.id}>
                  {f.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <Input
            value={adhocName}
            onChange={(e) => setAdhocName(e.target.value)}
            placeholder="e.g. Coastal Surgery Center"
          />
        )}
        <DivisionChoiceSelect choice={division} />
      </div>
    </FileUploadDialog>
  )
}
