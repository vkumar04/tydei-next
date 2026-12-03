"use client"

import { useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Button } from "@/components/ui/button"
import { INVOICE_FLAG_LABEL, type InvoiceFlag } from "@/lib/invoices/validation"

export type InvoiceReasonAction = "approve" | "pay" | "void"

const COPY: Record<InvoiceReasonAction, { title: string; confirm: string; label: string }> = {
  approve: {
    title: "Approve with open findings",
    confirm: "Acknowledge and approve",
    label: "Why is it right to approve despite these findings?",
  },
  pay: {
    title: "Mark paid with open findings",
    confirm: "Acknowledge and mark paid",
    label: "Why is it right to pay despite these findings?",
  },
  void: {
    title: "Void invoice",
    confirm: "Void invoice",
    label: "Why is this invoice being voided?",
  },
}

export interface InvoiceReasonRequest {
  action: InvoiceReasonAction
  invoiceId: string
  invoiceNumber: string
  flags: InvoiceFlag[]
}

interface InvoiceReasonDialogProps {
  request: InvoiceReasonRequest | null
  pending: boolean
  onCancel: () => void
  onConfirm: (request: InvoiceReasonRequest, reason: string) => void
}

export function InvoiceReasonDialog({
  request,
  pending,
  onCancel,
  onConfirm,
}: InvoiceReasonDialogProps) {
  const [reason, setReason] = useState("")
  const copy = request ? COPY[request.action] : COPY.approve
  const trimmed = reason.trim()

  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) {
          setReason("")
          onCancel()
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>
            {request?.action === "void"
              ? `A voided invoice stops counting against its purchase order and drops out of the invoice totals. Invoice ${request.invoiceNumber} cannot be un-voided.`
              : `Invoice ${request?.invoiceNumber ?? ""} still has findings. Your reason is recorded in the audit log.`}
          </DialogDescription>
        </DialogHeader>
        {request && request.flags.length > 0 && (
          <ul className="list-disc pl-5 text-sm" data-testid="acknowledge-findings">
            {request.flags.map((f) => (
              <li key={f}>{INVOICE_FLAG_LABEL[f]}</li>
            ))}
          </ul>
        )}
        <div className="space-y-2">
          <Label htmlFor="invoice-reason">{copy.label}</Label>
          <Textarea
            id="invoice-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
          />
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              setReason("")
              onCancel()
            }}
          >
            Cancel
          </Button>
          <Button
            variant={request?.action === "void" ? "destructive" : "default"}
            disabled={trimmed.length === 0 || pending || request === null}
            onClick={() => {
              if (!request) return
              onConfirm(request, trimmed)
              setReason("")
            }}
          >
            {copy.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
