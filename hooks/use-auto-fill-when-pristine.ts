"use client"

import { useEffect } from "react"
import type {
  FieldValues,
  Path,
  PathValue,
  UseFormReturn,
} from "react-hook-form"

export function useAutoFillWhenPristine<TFormValues extends FieldValues>(
  form: UseFormReturn<TFormValues>,
  derive: () => Promise<Partial<TFormValues>>,
  deps: ReadonlyArray<unknown>,
  enabled: boolean = true,
): void {
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    ;(async () => {
      let patch: Partial<TFormValues>
      try {
        patch = await derive()
      } catch {
        return
      }
      if (cancelled) return
      const dirty = form.formState.dirtyFields as Record<string, unknown>
      for (const key of Object.keys(patch) as Array<Path<TFormValues>>) {
        const value = patch[key as keyof typeof patch]
        if (dirty[key as string]) continue
        if (value === undefined || value === null) continue
        if (typeof value === "number" && value === 0) continue
        form.setValue(key, value as PathValue<TFormValues, Path<TFormValues>>)
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, ...deps])
}
