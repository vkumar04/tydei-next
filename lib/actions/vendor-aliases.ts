"use server"

import { prisma } from "@/lib/db"
import { requireVendor } from "@/lib/actions/auth"
import { requireCan } from "@/lib/actions/auth-permissions"
import { vendorNameKey } from "@/lib/vendors/normalize"
import { VENDOR_ALIASES } from "@/lib/vendor-aliases"
import { similarityRatio } from "@/lib/vendors/similarity"
import { revalidatePath } from "next/cache"
import { z } from "zod"

const aliasInputSchema = z.object({
  alias: z.string().trim().min(2, "Alias must be at least 2 characters").max(200),
})

export interface VendorAliasRow {
  id: string
  alias: string
  normalizedAlias: string
  source: string
  createdAt: string
}

export async function listVendorAliases(): Promise<VendorAliasRow[]> {
  const { vendor } = await requireVendor()
  const rows = await prisma.vendorAlias.findMany({
    where: { vendorId: vendor.id },
    orderBy: { createdAt: "desc" },
  })
  return rows.map((r) => ({
    id: r.id,
    alias: r.alias,
    normalizedAlias: r.normalizedAlias,
    source: r.source,
    createdAt: r.createdAt.toISOString(),
  }))
}

export interface AddVendorAliasResult {
  ok: boolean
  error?: string
  alias?: VendorAliasRow
}

export async function addVendorAlias(
  input: unknown,
): Promise<AddVendorAliasResult> {
  const { vendor } = await requireVendor()
  await requireCan("settings.manage")

  const parsed = aliasInputSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid alias" }
  }
  const alias = parsed.data.alias
  const normalizedAlias = vendorNameKey(alias)

  if (!normalizedAlias) {
    return {
      ok: false,
      error:
        "That alias normalizes to nothing — it is only punctuation or corporate suffixes.",
    }
  }

  const selfKeys = [vendor.name, vendor.displayName ?? ""]
    .filter(Boolean)
    .map(vendorNameKey)
    .filter(Boolean)
  if (selfKeys.includes(normalizedAlias)) {
    return {
      ok: false,
      error: `"${alias}" already resolves to ${vendor.name} on its own — case, punctuation and corporate suffixes are ignored, so no alias is needed. Add a spelling that genuinely differs, like a sales entity or an acquired brand.`,
    }
  }

  const existing = await prisma.vendorAlias.findUnique({
    where: { normalizedAlias },
    select: { id: true, vendorId: true, alias: true },
  })
  if (existing) {
    if (existing.vendorId === vendor.id) {
      return {
        ok: false,
        error:
          existing.alias.trim().toLowerCase() === alias.trim().toLowerCase()
            ? `"${alias}" is already on your list.`
            : `"${alias}" is already covered by "${existing.alias}" — both match as "${normalizedAlias}" once case, punctuation and corporate suffixes are ignored.`,
      }
    }
    return {
      ok: false,
      error: `"${alias}" is already claimed by another vendor. Contact support if that is wrong — an alias can only belong to one company.`,
    }
  }

  const created = await prisma.vendorAlias.create({
    data: { vendorId: vendor.id, alias, normalizedAlias, source: "vendor" },
  })

  revalidatePath("/vendor/settings")
  return {
    ok: true,
    alias: {
      id: created.id,
      alias: created.alias,
      normalizedAlias: created.normalizedAlias,
      source: created.source,
      createdAt: created.createdAt.toISOString(),
    },
  }
}

export async function removeVendorAlias(
  aliasId: string,
): Promise<{ ok: boolean; error?: string }> {
  const { vendor } = await requireVendor()
  await requireCan("settings.manage")

  const res = await prisma.vendorAlias.deleteMany({
    where: { id: aliasId, vendorId: vendor.id },
  })
  if (res.count === 0) return { ok: false, error: "Alias not found." }

  revalidatePath("/vendor/settings")
  return { ok: true }
}

export interface VendorAliasSuggestion {
  alias: string
  reason: string
}

export async function suggestVendorAliases(): Promise<VendorAliasSuggestion[]> {
  const { vendor } = await requireVendor()

  const [mine, allVendors, claimed] = await Promise.all([
    prisma.vendorAlias.findMany({
      where: { vendorId: vendor.id },
      select: { normalizedAlias: true },
    }),
    prisma.vendor.findMany({ select: { id: true, name: true } }),
    prisma.vendorAlias.findMany({
      where: { vendorId: { not: vendor.id } },
      select: { normalizedAlias: true },
    }),
  ])

  const selfKey = vendorNameKey(vendor.name)
  const covered = new Set<string>([
    selfKey,
    vendorNameKey(vendor.displayName ?? ""),
    ...mine.map((a) => a.normalizedAlias),
    ...claimed.map((a) => a.normalizedAlias),
  ])
  covered.delete("")

  const out: VendorAliasSuggestion[] = []
  const seen = new Set<string>()
  const push = (alias: string, reason: string) => {
    const key = vendorNameKey(alias)
    if (!key || covered.has(key) || seen.has(key)) return
    seen.add(key)
    out.push({ alias, reason })
  }

  for (const [canonical, aliases] of Object.entries(VENDOR_ALIASES)) {
    if (vendorNameKey(canonical) !== selfKey) continue
    for (const a of aliases) push(a, "Known alias for this company")
  }

  const selfWords = new Set(selfKey.split(" ").filter((w) => w.length > 2))
  for (const v of allVendors) {
    if (v.id === vendor.id) continue
    const key = vendorNameKey(v.name)
    if (!key) continue
    const sharesWord = key.split(" ").some((w) => selfWords.has(w))
    if (!sharesWord && similarityRatio(key, selfKey) < 0.8) continue
    push(v.name, "A separate vendor record with a similar name — likely the same company split in two")
  }

  return out.slice(0, 8)
}
