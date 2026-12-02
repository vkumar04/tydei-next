"use client"

import { useState } from "react"
import { Loader2 } from "lucide-react"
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

interface TenantDeleteDialogProps {
  noun: "facility" | "vendor"
  target: { id: string; name: string } | null
  onOpenChange: (open: boolean) => void
  onConfirm: (input: { id: string; confirmName: string }) => Promise<void> | void
  isLoading: boolean
}

export function TenantDeleteDialog({
  noun,
  target,
  onOpenChange,
  onConfirm,
  isLoading,
}: TenantDeleteDialogProps) {
  return (
    <Dialog open={!!target} onOpenChange={onOpenChange}>
      <DialogContent>
        {target && (
          <TenantDeleteForm
            key={target.id}
            noun={noun}
            target={target}
            onCancel={() => onOpenChange(false)}
            onConfirm={onConfirm}
            isLoading={isLoading}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function TenantDeleteForm({
  noun,
  target,
  onCancel,
  onConfirm,
  isLoading,
}: {
  noun: "facility" | "vendor"
  target: { id: string; name: string }
  onCancel: () => void
  onConfirm: TenantDeleteDialogProps["onConfirm"]
  isLoading: boolean
}) {
  const [typed, setTyped] = useState("")
  const matches = typed.trim() === target.name.trim()
  const title = noun === "facility" ? "Delete Facility" : "Delete Vendor"
  const inputId = `confirm-delete-${target.id}`

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        if (matches) await onConfirm({ id: target.id, confirmName: typed })
      }}
      className="space-y-4"
    >
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {`Only a ${noun} with no business data and no users can be deleted. To take "${target.name}" out of service instead, edit it and set its status to Inactive.`}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-2">
        <Label htmlFor={inputId}>
          {`Type "${target.name}" to confirm`}
        </Label>
        <Input
          id={inputId}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          autoComplete="off"
        />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={isLoading}>
          Cancel
        </Button>
        <Button type="submit" variant="destructive" disabled={!matches || isLoading}>
          {isLoading && <Loader2 className="animate-spin" />}
          Delete
        </Button>
      </DialogFooter>
    </form>
  )
}
