import { cn } from "@/lib/utils"

interface BrandMarkProps {
  className?: string
  wordmarkClassName?: string
}

export function BrandMark({ className, wordmarkClassName }: BrandMarkProps) {
  return (
    <span className={cn("flex items-center gap-2.5", className)}>
      <span
        aria-hidden="true"
        className="flex size-8 items-center justify-center rounded-lg bg-primary text-base font-semibold text-primary-foreground"
      >
        T
      </span>
      <span className={cn("text-lg font-semibold leading-none", wordmarkClassName)}>
        TYDEi
      </span>
    </span>
  )
}
