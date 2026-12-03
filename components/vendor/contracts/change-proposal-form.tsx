"use client"

import { newRowKey } from "@/hooks/use-row-keys"
import { useState, useTransition } from "react"
import { Plus, Trash2 } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Field } from "@/components/shared/forms/field"
import {
  isRealProposalChange,
  NO_REAL_CHANGE_MESSAGE,
  type CreateChangeProposalInput,
} from "@/lib/validators/change-proposals"
import { CONTRACT_EDIT_FIELD_OPTIONS } from "@/lib/contracts/proposal-display"

interface Change {
  _uid: string
  field: string
  currentValue: string
  proposedValue: string
}

interface ChangeProposalFormProps {
  contract: { id: string; name: string; vendorId: string; vendorName: string; facilityId?: string; facilityName?: string }
  onSubmit: (proposal: CreateChangeProposalInput) => Promise<void>
}

function emptyChange(): Change {
  return { _uid: newRowKey("change"), field: "", currentValue: "", proposedValue: "" }
}

export function ChangeProposalForm({ contract, onSubmit }: ChangeProposalFormProps) {
  const [proposalType, setProposalType] = useState<"term_change" | "new_term" | "remove_term" | "contract_edit">("term_change")
  const [changes, setChanges] = useState<Change[]>(() => [emptyChange()])
  const [message, setMessage] = useState("")
  const [isPending, startTransition] = useTransition()
  const [showErrors, setShowErrors] = useState(false)

  const realChanges = changes
    .map(({ _uid, ...c }) => c)
    .filter(isRealProposalChange)
  const hasRealChange = realChanges.length > 0

  const addChange = () => setChanges([...changes, emptyChange()])

  const updateChange = (index: number, key: keyof Change, value: string) => {
    setChanges(changes.map((c, i) => (i === index ? { ...c, [key]: value } : c)))
  }

  const removeChange = (index: number) => setChanges(changes.filter((_, i) => i !== index))

  const handleSubmit = () => {
    if (!hasRealChange) {
      setShowErrors(true)
      return
    }
    startTransition(async () => {
      await onSubmit({
        contractId: contract.id,
        vendorId: contract.vendorId,
        vendorName: contract.vendorName,
        facilityId: contract.facilityId,
        facilityName: contract.facilityName,
        proposalType,
        changes: realChanges,
        vendorMessage: message || undefined,
      })
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Propose Changes to {contract.name}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <Field label="Proposal Type">
          <Select value={proposalType} onValueChange={(v) => setProposalType(v as typeof proposalType)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="term_change">Term Change</SelectItem>
              <SelectItem value="new_term">New Term</SelectItem>
              <SelectItem value="remove_term">Remove Term</SelectItem>
              <SelectItem value="contract_edit">Contract Edit</SelectItem>
            </SelectContent>
          </Select>
        </Field>

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-medium">Changes (Before / After)</h4>
            <Button type="button" variant="outline" size="sm" onClick={addChange}>
              <Plus className="size-3.5" /> Add
            </Button>
          </div>
          {changes.map((change, i) => (
            <div key={change._uid} className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2">
              {proposalType === "contract_edit" ? (
                <Select
                  value={change.field}
                  onValueChange={(v) => updateChange(i, "field", v)}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Field" />
                  </SelectTrigger>
                  <SelectContent>
                    {CONTRACT_EDIT_FIELD_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input placeholder="Field" value={change.field} onChange={(e) => updateChange(i, "field", e.target.value)} />
              )}
              <Input
                placeholder="Current value"
                value={change.currentValue}
                onChange={(e) => updateChange(i, "currentValue", e.target.value)}
              />
              <Input
                placeholder="Proposed value"
                value={change.proposedValue}
                onChange={(e) => updateChange(i, "proposedValue", e.target.value)}
              />
              <Button type="button" variant="ghost" size="icon-xs" onClick={() => removeChange(i)} disabled={changes.length === 1}>
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          ))}
        </div>

        <Field label="Message (optional)">
          <Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={3} />
        </Field>

        {showErrors && !hasRealChange ? (
          <p role="alert" className="text-sm text-destructive">
            {NO_REAL_CHANGE_MESSAGE}
          </p>
        ) : null}

        <Button onClick={handleSubmit} disabled={isPending}>
          {isPending ? "Submitting..." : "Submit Proposal"}
        </Button>
      </CardContent>
    </Card>
  )
}
