"use server"

import { z } from "zod"
import { prisma } from "@/lib/db"
import { requireAuth } from "@/lib/actions/auth"

const mappingSchema = z.record(z.string(), z.string().nullable())

const provenanceSchema = z.record(
  z.string(),
  z.enum(["exact", "contains", "fuzzy"]).nullable(),
)

const uploadHeaderEventSchema = z.object({
  surface: z.string().min(1).max(100),
  fileName: z.string().max(500).nullish(),
  headers: z.array(z.string()).max(500),
  autoMapping: mappingSchema,
  provenance: provenanceSchema.nullish(),
  finalMapping: mappingSchema.nullish(),
  missingRequired: z.array(z.string()).nullish(),
  outcome: z.enum(["auto", "manual_fix", "abandoned"]),
})

export type UploadHeaderEventInput = z.infer<typeof uploadHeaderEventSchema>

export async function logUploadHeaderEvent(
  input: UploadHeaderEventInput,
): Promise<void> {
  try {
    await requireAuth()
    const parsed = uploadHeaderEventSchema.parse(input)
    const autoMappingJson = parsed.provenance
      ? { mapping: parsed.autoMapping, provenance: parsed.provenance }
      : parsed.autoMapping
    // read-only-guard-skip: best-effort telemetry, must never block or throw on read-only users
    await prisma.uploadHeaderEvent.create({
      data: {
        surface: parsed.surface,
        fileName: parsed.fileName ?? null,
        headers: parsed.headers,
        autoMapping: autoMappingJson,
        finalMapping: parsed.finalMapping ?? undefined,
        missingRequired: parsed.missingRequired ?? undefined,
        outcome: parsed.outcome,
      },
    })
  } catch (err) {
    // redirect-swallow-skip: telemetry must never break an upload. This deliberately swallows requireAuth's NEXT_REDIRECT for unauthenticated callers — an anonymous header event is simply dropped, and bouncing a visitor to /login because a telemetry write failed would be far worse.
    console.error("[upload-telemetry] logUploadHeaderEvent failed", err)
  }
}
