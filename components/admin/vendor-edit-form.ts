import type { AdminVendorRow } from "@/lib/actions/admin/vendors"
import {
  VendorStatusSchema,
  type AdminCreateVendorInput,
  type AdminUpdateVendorInput,
} from "@/lib/validators/admin"
import { VendorTierSchema } from "@/lib/validators"

export interface VendorForm {
  name: string
  code: string
  contactName: string
  contactEmail: string
  tier: string
  status: string
}

export const VENDOR_STATUS_OPTIONS = VendorStatusSchema.options

export const EMPTY_VENDOR_FORM: VendorForm = {
  name: "",
  code: "",
  contactName: "",
  contactEmail: "",
  tier: "standard",
  status: "active",
}

export function vendorEditForm(v: AdminVendorRow): VendorForm {
  return {
    name: v.name,
    code: v.code ?? "",
    contactName: v.contactName ?? "",
    contactEmail: v.contactEmail ?? "",
    tier: v.tier,
    status: v.status,
  }
}

export function vendorStatusOptions(current: string): string[] {
  const known: readonly string[] = VENDOR_STATUS_OPTIONS
  return known.includes(current) ? [...known] : [...known, current]
}

function optional(value: string): string | undefined {
  const trimmed = value.trim()
  return trimmed === "" ? undefined : trimmed
}

export function vendorCreatePayload(form: VendorForm): AdminCreateVendorInput {
  const tier = VendorTierSchema.safeParse(form.tier)
  const status = VendorStatusSchema.safeParse(form.status)
  return {
    name: form.name.trim(),
    code: optional(form.code),
    contactName: optional(form.contactName),
    contactEmail: optional(form.contactEmail),
    tier: tier.success ? tier.data : undefined,
    status: status.success ? status.data : undefined,
  }
}

export function vendorUpdatePayload(
  initial: VendorForm,
  form: VendorForm,
): AdminUpdateVendorInput {
  const payload: AdminUpdateVendorInput = {}
  if (form.name.trim() !== initial.name.trim()) payload.name = form.name.trim()
  if (form.code.trim() !== initial.code.trim()) payload.code = form.code.trim()
  if (form.contactName.trim() !== initial.contactName.trim())
    payload.contactName = form.contactName.trim()
  if (form.contactEmail.trim().toLowerCase() !== initial.contactEmail.trim().toLowerCase())
    payload.contactEmail = form.contactEmail.trim()
  if (form.tier !== initial.tier) {
    const tier = VendorTierSchema.safeParse(form.tier)
    if (tier.success) payload.tier = tier.data
  }
  if (form.status !== initial.status) {
    const status = VendorStatusSchema.safeParse(form.status)
    if (status.success) payload.status = status.data
  }
  return payload
}
