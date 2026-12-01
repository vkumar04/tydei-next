"use client"

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import type { VendorDivisionRow } from "@/lib/actions/vendor-divisions"

const ALL_DIVISIONS = "__all__"

export interface VisibilityDivisionCardProps {
  divisions: VendorDivisionRow[]
  required: boolean
  value: string
  onChange: (value: string) => void
}

export function VisibilityDivisionCard({
  divisions,
  required,
  value,
  onChange,
}: VisibilityDivisionCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Owning Division</CardTitle>
        <CardDescription>
          {required
            ? "You belong to several divisions. Choose the one this contract belongs to; only its members will see it."
            : "Optionally restrict this contract to one division. Leave it on all divisions to share it with everyone in your organization."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        <Label htmlFor="vendorDivisionId">Division{required ? " *" : ""}</Label>
        <Select
          value={value || (required ? "" : ALL_DIVISIONS)}
          onValueChange={(v) => onChange(v === ALL_DIVISIONS ? "" : v)}
        >
          <SelectTrigger id="vendorDivisionId" aria-label="Owning division">
            <SelectValue placeholder="Select a division" />
          </SelectTrigger>
          <SelectContent>
            {!required && <SelectItem value={ALL_DIVISIONS}>All divisions</SelectItem>}
            {divisions.map((d) => (
              <SelectItem key={d.id} value={d.id}>
                {d.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </CardContent>
    </Card>
  )
}
