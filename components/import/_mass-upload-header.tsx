"use client"

import Link from "next/link"
import { FileStackIcon, UploadIcon } from "lucide-react"
import {
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

interface MassUploadHeaderProps {
  title: string
  description: string
}

export function MassUploadHeader({ title, description }: MassUploadHeaderProps) {
  return (
    <DialogHeader>
      <DialogTitle className="flex items-center gap-2">
        <FileStackIcon className="h-5 w-5" /> {title}
      </DialogTitle>
      <DialogDescription>{description}</DialogDescription>
      <Link
        href="/dashboard/case-costing?tab=payor-contracts"
        className="inline-flex items-center gap-1.5 text-xs text-primary hover:underline"
      >
        <UploadIcon className="h-3.5 w-3.5" />
        Uploading a payor contract? Add & manage them under Case Costing →
        Payor Contracts
      </Link>
    </DialogHeader>
  )
}
