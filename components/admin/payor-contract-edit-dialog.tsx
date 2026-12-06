"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { warnStrandedPayorLinks } from "@/hooks/stranded-payor-links-toast"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  getPayorContractDetail,
  updatePayorContract,
  type AdminPayorContractDetail,
  type AdminPayorContractRow,
} from "@/lib/actions/admin/payor-contracts"
import type { AdminUpdatePayorContractInput } from "@/lib/validators/payor-contracts"
import { queryKeys } from "@/lib/query-keys"
import { MultiProcedureRuleFields } from "@/components/shared/payor-contracts/multi-procedure-rule-fields"
import {
  multiProcedureRuleFromForm,
  multiProcedureRuleToForm,
  sameMultiProcedureRule,
  type MultiProcedureRuleForm,
} from "@/lib/case-costing/multi-procedure-rule"

type PayorType = NonNullable<AdminUpdatePayorContractInput["payorType"]>

const PAYOR_TYPES: { value: PayorType; label: string }[] = [
  { value: "commercial", label: "Commercial" },
  { value: "medicare_advantage", label: "Medicare Advantage" },
  { value: "medicaid_managed", label: "Medicaid Managed" },
  { value: "workers_comp", label: "Workers Comp" },
]

const STATUSES = ["active", "pending", "expired", "draft"] as const

export interface PayorContractEditForm {
  payorName: string
  payorType: PayorType
  contractNumber: string
  status: string
  effectiveDate: string
  expirationDate: string
  implantPassthrough: boolean
  implantMarkup: string
  multiProcedureRule: MultiProcedureRuleForm
  notes: string
}

function isPayorType(value: string): value is PayorType {
  return PAYOR_TYPES.some((t) => t.value === value)
}

export function payorContractEditInitial(
  detail: AdminPayorContractDetail,
): PayorContractEditForm {
  return {
    payorName: detail.payorName,
    payorType: isPayorType(detail.payorType) ? detail.payorType : "commercial",
    contractNumber: detail.contractNumber,
    status: detail.storedStatus,
    effectiveDate: detail.effectiveDate.slice(0, 10),
    expirationDate: detail.expirationDate.slice(0, 10),
    implantPassthrough: detail.implantPassthrough,
    implantMarkup: String(detail.implantMarkup),
    multiProcedureRule: multiProcedureRuleToForm(detail.multiProcedureRule),
    notes: detail.notes ?? "",
  }
}

function normalizedPayorContractEdit(form: PayorContractEditForm) {
  return {
    payorName: form.payorName.trim(),
    payorType: form.payorType,
    contractNumber: form.contractNumber.trim(),
    status: form.status,
    effectiveDate: form.effectiveDate,
    expirationDate: form.expirationDate,
    implantPassthrough: form.implantPassthrough,
    implantMarkup: Number(form.implantMarkup),
    notes: form.notes,
  } satisfies AdminUpdatePayorContractInput
}

export function payorContractEditPayload(
  initial: PayorContractEditForm,
  form: PayorContractEditForm,
): AdminUpdatePayorContractInput {
  const before = normalizedPayorContractEdit(initial)
  const after = normalizedPayorContractEdit(form)
  const payload: AdminUpdatePayorContractInput = {}
  if (after.payorName !== before.payorName) payload.payorName = after.payorName
  if (after.payorType !== before.payorType) payload.payorType = after.payorType
  if (after.contractNumber !== before.contractNumber)
    payload.contractNumber = after.contractNumber
  if (after.status !== before.status) payload.status = after.status
  if (after.effectiveDate !== before.effectiveDate)
    payload.effectiveDate = after.effectiveDate
  if (after.expirationDate !== before.expirationDate)
    payload.expirationDate = after.expirationDate
  if (after.implantPassthrough !== before.implantPassthrough)
    payload.implantPassthrough = after.implantPassthrough
  if (!Object.is(after.implantMarkup, before.implantMarkup))
    payload.implantMarkup = after.implantMarkup
  if (after.notes !== before.notes) payload.notes = after.notes
  const ruleBefore = multiProcedureRuleFromForm(initial.multiProcedureRule)
  const ruleAfter = multiProcedureRuleFromForm(form.multiProcedureRule)
  if (
    ruleAfter.ok &&
    !(ruleBefore.ok && sameMultiProcedureRule(ruleBefore.rule, ruleAfter.rule))
  ) {
    payload.multiProcedureRule = ruleAfter.rule
  }
  return payload
}

export function PayorContractEditDialog({
  contract,
  onClose,
}: {
  contract: AdminPayorContractRow
  onClose: () => void
}) {
  const { data: detail, isError, isFetchedAfterMount } = useQuery({
    queryKey: queryKeys.admin.payorContractDetail(contract.id),
    queryFn: () => getPayorContractDetail(contract.id),
    refetchOnMount: "always",
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-full max-w-[calc(100vw-2rem)] sm:max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit Payor Contract</DialogTitle>
          <DialogDescription>
            {`${contract.payorName} at ${contract.facilityName}. To add or replace CPT rates, close this dialog and use Import rates on the contract's row.`}
          </DialogDescription>
        </DialogHeader>
        {detail && isFetchedAfterMount ? (
          <PayorContractEditFormBody
            key={contract.id}
            contract={contract}
            initial={payorContractEditInitial(detail)}
            onClose={onClose}
          />
        ) : (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {isError ? "Could not load this contract." : "Loading contract..."}
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}

function PayorContractEditFormBody({
  contract,
  initial,
  onClose,
}: {
  contract: AdminPayorContractRow
  initial: PayorContractEditForm
  onClose: () => void
}) {
  const qc = useQueryClient()
  const [baseline] = useState(initial)
  const [form, setForm] = useState(initial)
  const payload = payorContractEditPayload(baseline, form)
  const hasChanges = Object.keys(payload).length > 0
  const set = <K extends keyof PayorContractEditForm>(
    key: K,
    value: PayorContractEditForm[K],
  ) => setForm((prev) => ({ ...prev, [key]: value }))

  const statusOptions = STATUSES.includes(
    baseline.status as (typeof STATUSES)[number],
  )
    ? [...STATUSES]
    : [...STATUSES, baseline.status]

  const saveMut = useMutation({
    mutationFn: async () => {
      const result = await updatePayorContract(contract.id, payload)
      if (!result.ok) throw new Error(result.error)
      return result.data
    },
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: queryKeys.admin.payorContracts() })
      toast.success("Payor contract updated")
      warnStrandedPayorLinks("Payor contract update", data)
      onClose()
    },
    onError: (err: Error) => {
      toast.error(`Could not update payor contract: ${clientErrorMessage(err, "unexpected error")}`)
    },
  })

  const ruleResult = multiProcedureRuleFromForm(form.multiProcedureRule)
  const canSave =
    ruleResult.ok &&
    form.payorName.trim() !== "" &&
    form.effectiveDate !== "" &&
    form.expirationDate !== "" &&
    hasChanges &&
    !saveMut.isPending

  return (
    <>
      <div className="space-y-4 py-2">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="edit-payorName">Payor Name *</Label>
            <Input
              id="edit-payorName"
              value={form.payorName}
              onChange={(e) => set("payorName", e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-payorType">Contract Type</Label>
            <Select
              value={form.payorType}
              onValueChange={(v) => {
                if (isPayorType(v)) set("payorType", v)
              }}
            >
              <SelectTrigger id="edit-payorType">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAYOR_TYPES.map((t) => (
                  <SelectItem key={t.value} value={t.value}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-contractNumber">Contract Number</Label>
            <Input
              id="edit-contractNumber"
              value={form.contractNumber}
              onChange={(e) => set("contractNumber", e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-status">Stored Status</Label>
            <Select value={form.status} onValueChange={(v) => set("status", v)}>
              <SelectTrigger id="edit-status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {statusOptions.map((s) => (
                  <SelectItem key={s} value={s}>
                    {s}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-effectiveDate">Effective Date *</Label>
            <Input
              id="edit-effectiveDate"
              type="date"
              value={form.effectiveDate}
              onChange={(e) => set("effectiveDate", e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-expirationDate">Expiration Date *</Label>
            <Input
              id="edit-expirationDate"
              type="date"
              value={form.expirationDate}
              onChange={(e) => set("expirationDate", e.target.value)}
            />
          </div>
          <div className="flex items-center justify-between gap-2 rounded-md border p-3">
            <Label htmlFor="edit-implantPassthrough">Implant Passthrough</Label>
            <Switch
              id="edit-implantPassthrough"
              checked={form.implantPassthrough}
              onCheckedChange={(v) => set("implantPassthrough", v)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-implantMarkup">Implant Markup (%)</Label>
            <Input
              id="edit-implantMarkup"
              type="number"
              min={0}
              max={999.99}
              step="0.01"
              value={form.implantMarkup}
              onChange={(e) => set("implantMarkup", e.target.value)}
            />
          </div>
        </div>
        <div className="space-y-1">
          <MultiProcedureRuleFields
            idPrefix="edit-multiProcedureRule"
            value={form.multiProcedureRule}
            onChange={(v) => set("multiProcedureRule", v)}
          />
          {!ruleResult.ok && (
            <p className="text-xs text-destructive" role="alert">
              {ruleResult.error}
            </p>
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="edit-notes">Notes</Label>
          <Textarea
            id="edit-notes"
            rows={3}
            value={form.notes}
            onChange={(e) => set("notes", e.target.value)}
          />
        </div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={() => saveMut.mutate()} disabled={!canSave}>
          {saveMut.isPending ? "Saving..." : "Save Changes"}
        </Button>
      </DialogFooter>
    </>
  )
}
