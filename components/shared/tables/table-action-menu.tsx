"use client"

import { Fragment } from "react"
import { MoreHorizontal, type LucideIcon } from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Button } from "@/components/ui/button"

interface TableAction {
  label: string
  icon?: LucideIcon
  onClick: () => void
  variant?: "default" | "destructive"
  separatorBefore?: boolean
}

interface TableActionMenuProps {
  actions: TableAction[]
  label?: string
  stopPropagation?: boolean
  triggerSize?: "icon-xs" | "icon" | "sm"
  triggerClassName?: string
}

export function TableActionMenu({
  actions,
  label,
  stopPropagation = false,
  triggerSize = "icon-xs",
  triggerClassName,
}: TableActionMenuProps) {
  const stop = stopPropagation
    ? (e: { stopPropagation: () => void }) => e.stopPropagation()
    : undefined
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild onClick={stop}>
        <Button variant="ghost" size={triggerSize} className={triggerClassName}>
          <MoreHorizontal className="size-4" />
          <span className="sr-only">Actions</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={stop}>
        {label && (
          <>
            <DropdownMenuLabel>{label}</DropdownMenuLabel>
            <DropdownMenuSeparator />
          </>
        )}
        {actions.map((action) => (
          <Fragment key={action.label}>
            {action.separatorBefore && <DropdownMenuSeparator />}
            <DropdownMenuItem
              onClick={(e) => {
                if (stop) e.stopPropagation()
                action.onClick()
              }}
              variant={action.variant}
            >
              {action.icon && <action.icon className="size-4" />}
              {action.label}
            </DropdownMenuItem>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
