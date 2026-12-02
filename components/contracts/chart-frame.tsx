"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"

export function ChartFrame({
  children,
  className = "h-full w-full",
}: {
  children: (size: { width: number; height: number }) => ReactNode
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ width: number; height: number } | null>(
    null,
  )

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const apply = (w: number, h: number) => {
      if (w > 0 && h > 0) {
        setSize((prev) =>
          prev && prev.width === w && prev.height === h ? prev : { width: w, height: h },
        )
      }
    }
    const ro = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect
      if (box) apply(Math.round(box.width), Math.round(box.height))
    })
    ro.observe(el)
    apply(el.clientWidth, el.clientHeight)
    return () => ro.disconnect()
  }, [])

  return (
    <div ref={ref} className={className}>
      {size ? children(size) : null}
    </div>
  )
}
