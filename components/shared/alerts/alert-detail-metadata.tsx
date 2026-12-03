"use client"

import {
  Building2,
  Calendar,
  Clock,
  DollarSign,
  FileText,
  Hash,
  Layers,
  Percent,
  type LucideIcon,
} from "lucide-react"

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { formatCalendarDate } from "@/lib/formatting"
import {
  alertDetailFields,
  type AlertFieldIcon,
} from "@/lib/alerts/alert-detail-fields"
import type { AlertType } from "@/lib/alerts/alert-types"

interface AlertDetailMetadataProps {
  alertType: AlertType
  metadata: Record<string, unknown>
  vendorName: string | null
  facilityName: string | null
  contractName: string | null
  contractExpirationDate: string | Date | null
}

interface Field {
  key: string
  label: string
  value: string
  Icon: LucideIcon
}

const FIELD_ICONS: Record<AlertFieldIcon, LucideIcon> = {
  money: DollarSign,
  calendar: Calendar,
  clock: Clock,
  items: Hash,
  percent: Percent,
  bundle: Layers,
  document: FileText,
}

function readString(
  metadata: Record<string, unknown>,
  key: string,
): string | null {
  const v = metadata[key]
  return typeof v === "string" && v.length > 0 ? v : null
}

export function AlertDetailMetadata({
  alertType,
  metadata,
  vendorName,
  facilityName,
  contractName,
  contractExpirationDate,
}: AlertDetailMetadataProps) {
  const fields: Field[] = []

  const vendor = vendorName ?? readString(metadata, "vendor_name")
  if (vendor) {
    fields.push({ key: "vendor", label: "Vendor", value: vendor, Icon: Building2 })
  }

  if (facilityName) {
    fields.push({ key: "facility", label: "Facility", value: facilityName, Icon: Building2 })
  }

  const contract = contractName ?? readString(metadata, "contract_name")
  if (contract) {
    fields.push({ key: "contract", label: "Contract", value: contract, Icon: FileText })
  }

  const expiration = formatCalendarDate(
    contractExpirationDate ?? readString(metadata, "expiration_date"),
  )
  if (expiration !== "—") {
    fields.push({
      key: "expiration_date",
      label: "Contract Expires",
      value: expiration,
      Icon: Calendar,
    })
  }

  for (const f of alertDetailFields(alertType, metadata)) {
    fields.push({ key: f.key, label: f.label, value: f.value, Icon: FIELD_ICONS[f.icon] })
  }

  if (fields.length === 0) {
    return null
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Details</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid gap-4 sm:grid-cols-2">
          {fields.map(({ key, label, value, Icon }) => (
            <div key={key} className="flex items-center gap-3">
              <Icon className="h-5 w-5 text-muted-foreground" />
              <div>
                <p className="text-sm text-muted-foreground">{label}</p>
                <p className="font-medium">{value}</p>
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}
