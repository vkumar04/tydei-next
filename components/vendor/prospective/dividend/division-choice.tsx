"use client"

import { useState } from "react"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useMyVendorDivisions } from "@/hooks/use-divisions"

export interface DivisionChoice {
  options: { id: string; name: string }[]
  value: string | null
  locked: boolean
  setValue: (id: string) => void
}

export function useDivisionChoice(
  enabled: boolean,
  preferredId?: string | null,
  lockedId?: string | null,
): DivisionChoice {
  const { data } = useMyVendorDivisions({ enabled })
  const options =
    data?.restricted && data.divisions.length >= 2 ? data.divisions : []
  const [chosen, setChosen] = useState("")
  const preferred = options.find((d) => d.id === preferredId)?.id
  const locked = options.find((d) => d.id === lockedId)?.id
  const value =
    options.length === 0
      ? null
      : (locked ??
        (options.some((d) => d.id === chosen) ? chosen : (preferred ?? options[0].id)))
  return { options, value, locked: locked !== undefined, setValue: setChosen }
}

export function DivisionChoiceSelect({
  choice,
  label = "Division",
}: {
  choice: DivisionChoice
  label?: string
}) {
  if (choice.options.length === 0 || choice.value === null) return null
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="artifact-division" className="text-xs text-muted-foreground">
        {label}
      </Label>
      <Select value={choice.value} onValueChange={choice.setValue} disabled={choice.locked}>
        <SelectTrigger id="artifact-division" aria-label={label}>
          <SelectValue placeholder="Select division…" />
        </SelectTrigger>
        <SelectContent>
          {choice.options.map((d) => (
            <SelectItem key={d.id} value={d.id}>
              {d.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-[11px] text-muted-foreground">
        {choice.locked
          ? "A copy stays in the division of the proposal you opened."
          : "Only members of this division (and users with access to every division) will see it."}
      </p>
    </div>
  )
}
