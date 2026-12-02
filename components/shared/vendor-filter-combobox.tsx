"use client"

import { useState } from "react"
import { Check, ChevronDown } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"

export function VendorFilterCombobox({
  vendors,
  value,
  onChange,
  placeholder = "All vendors",
  width = 200,
}: {
  vendors: Array<{ id: string; name: string }>
  value: string
  onChange: (next: string) => void
  placeholder?: string
  width?: number
}) {
  const [open, setOpen] = useState(false)
  const selected = value
    ? vendors.find((v) => v.id === value)?.name ?? "Selected vendor"
    : null
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role, jsx-a11y/role-has-required-aria-props -- shadcn combobox pattern: Radix Popover trigger keeps role="combobox"; Radix wires aria-controls to the popover content at runtime.
          role="combobox"
          aria-expanded={open}
          className="justify-between font-normal"
          style={{ width }}
        >
          <span className="truncate text-left">{selected ?? placeholder}</span>
          <ChevronDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[260px] p-0"
        align="start"
        sideOffset={4}
      >
        <Command>
          <CommandInput placeholder="Search vendors…" />
          <CommandList className="!max-h-[60vh]">
            <CommandEmpty>No vendor matches.</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value="__all__"
                onSelect={() => {
                  onChange("")
                  setOpen(false)
                }}
              >
                <span>{placeholder}</span>
                {!value && <Check className="ml-auto h-4 w-4" />}
              </CommandItem>
              {vendors.map((v) => (
                <CommandItem
                  key={v.id}
                  value={v.name}
                  onSelect={() => {
                    onChange(v.id)
                    setOpen(false)
                  }}
                >
                  <span className="truncate">{v.name}</span>
                  {value === v.id && <Check className="ml-auto h-4 w-4" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
