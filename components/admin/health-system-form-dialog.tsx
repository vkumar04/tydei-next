"use client"

import { useState } from "react"
import { FormDialog } from "@/components/shared/forms/form-dialog"
import { Field } from "@/components/shared/forms/field"
import { Input } from "@/components/ui/input"
import type { AdminHealthSystemInput } from "@/lib/validators/admin"
import type { AdminHealthSystemRow } from "@/lib/actions/admin/health-systems"

interface HealthSystemFormDialogProps {
  healthSystem?: AdminHealthSystemRow
  open: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: (data: AdminHealthSystemInput) => Promise<void>
  isSubmitting: boolean
}

export function HealthSystemFormDialog({
  healthSystem,
  open,
  onOpenChange,
  onSubmit,
  isSubmitting,
}: HealthSystemFormDialogProps) {
  const [name, setName] = useState(healthSystem?.name ?? "")
  const [code, setCode] = useState(healthSystem?.code ?? "")
  const [headquarters, setHeadquarters] = useState(healthSystem?.headquarters ?? "")
  const [email, setEmail] = useState(healthSystem?.primaryContactEmail ?? "")
  const [phone, setPhone] = useState(healthSystem?.phone ?? "")
  const [website, setWebsite] = useState(healthSystem?.website ?? "")

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={healthSystem ? "Edit Health System" : "Create Health System"}
      description="Facilities in the same health system can share contracts. Super users can link any facility in their health system."
      onSubmit={() =>
        onSubmit({
          name,
          code,
          headquarters,
          primaryContactEmail: email,
          phone,
          website,
        })
      }
      isSubmitting={isSubmitting}
    >
      <Field label="Name" required>
        <Input value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Code">
          <Input value={code} onChange={(e) => setCode(e.target.value)} />
        </Field>
        <Field label="Headquarters">
          <Input value={headquarters} onChange={(e) => setHeadquarters(e.target.value)} />
        </Field>
      </div>
      <Field label="Primary contact email">
        <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Phone">
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <Field label="Website">
          <Input value={website} onChange={(e) => setWebsite(e.target.value)} />
        </Field>
      </div>
    </FormDialog>
  )
}
