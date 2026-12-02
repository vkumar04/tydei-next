import { prisma } from "@/lib/db"
import { matchVendorByAlias } from "@/lib/vendor-aliases"
import { vendorNameKey } from "@/lib/vendors/normalize"
import { insensitiveEquals } from "@/lib/db/insensitive-equals"

const UNKNOWN_VENDOR_ID = "unknown-vendor-placeholder"

type VendorRow = { id: string; name: string; displayName: string | null }

async function loadAliasMap(): Promise<Map<string, string>> {
  const rows = await prisma.vendorAlias.findMany({
    select: { normalizedAlias: true, vendorId: true },
  })
  return new Map(rows.map((r) => [r.normalizedAlias, r.vendorId]))
}

async function loadConfirmedMappings(
  facilityId: string,
): Promise<Map<string, string>> {
  const rows = await prisma.vendorNameMapping.findMany({
    where: { facilityId, isConfirmed: true, mappedVendorId: { not: null } },
    select: { cogVendorName: true, mappedVendorId: true },
  })
  const map = new Map<string, string>()
  for (const r of rows) {
    if (r.mappedVendorId) map.set(r.cogVendorName.trim().toLowerCase(), r.mappedVendorId)
  }
  return map
}

export async function resolveVendorId(
  name: string | null | undefined,
  opts: { createMissing?: boolean; facilityId?: string } = {},
): Promise<string | null> {
  const createMissing = opts.createMissing ?? true
  const trimmed = (name ?? "").trim()

  if (!trimmed) {
    if (!createMissing) return null
    return ensureUnknownVendor()
  }

  const [mappingByName, allVendors, aliasMap] = await Promise.all([
    opts.facilityId ? loadConfirmedMappings(opts.facilityId) : undefined,
    prisma.vendor.findMany({
      select: { id: true, name: true, displayName: true },
    }),
    loadAliasMap(),
  ])

  const matched = matchFromList(trimmed, allVendors, mappingByName, aliasMap)
  if (matched) return matched

  if (!createMissing) return null
  return createVendor(trimmed)
}

export async function resolveVendorIdsBulk(
  names: string[],
  opts: { createMissing?: boolean; facilityId?: string } = {},
): Promise<Map<string, string>> {
  const createMissing = opts.createMissing ?? true
  const unique = Array.from(new Set(names.map((n) => n.trim()).filter(Boolean)))
  const result = new Map<string, string>()

  if (unique.length === 0) return result

  const [mappingByName, allVendors, aliasMap] = await Promise.all([
    opts.facilityId ? loadConfirmedMappings(opts.facilityId) : undefined,
    prisma.vendor.findMany({
      select: { id: true, name: true, displayName: true },
    }),
    loadAliasMap(),
  ])

  const unmatched: string[] = []
  for (const name of unique) {
    const id = matchFromList(name, allVendors, mappingByName, aliasMap)
    if (id) {
      result.set(name.toLowerCase(), id)
    } else {
      unmatched.push(name)
    }
  }

  if (createMissing) {
    for (const name of unmatched) {
      try {
        const created = await prisma.vendor.create({
          data: { name, displayName: name },
          select: { id: true },
        })
        result.set(name.toLowerCase(), created.id)
      } catch {
        const found = await prisma.vendor.findFirst({
          where: { name: insensitiveEquals(name) },
          select: { id: true },
        })
        if (found) result.set(name.toLowerCase(), found.id)
      }
    }
  }

  return result
}

function matchFromList(
  name: string,
  vendors: VendorRow[],
  mappingByName?: Map<string, string>,
  aliasMap?: Map<string, string>,
): string | null {
  const lower = name.toLowerCase()

  if (mappingByName) {
    const mapped = mappingByName.get(name.trim().toLowerCase())
    if (mapped && vendors.some((v) => v.id === mapped)) return mapped
  }

  const exact = vendors.find(
    (v) => v.name.toLowerCase() === lower || (v.displayName ?? "").toLowerCase() === lower,
  )
  if (exact) return exact.id

  const key = vendorNameKey(name)
  if (key) {
    const aliased = aliasMap?.get(key)
    if (aliased && vendors.some((v) => v.id === aliased)) return aliased

    const keyed = vendors.filter(
      (v) =>
        vendorNameKey(v.name) === key ||
        (v.displayName ? vendorNameKey(v.displayName) === key : false),
    )
    if (keyed.length === 1) return keyed[0].id
  }

  return matchVendorByAlias(name, vendors)
}

async function createVendor(name: string): Promise<string> {
  try {
    const created = await prisma.vendor.create({
      data: { name, displayName: name },
      select: { id: true },
    })
    return created.id
  } catch {
    const found = await prisma.vendor.findFirst({
      where: { name: insensitiveEquals(name) },
      select: { id: true },
    })
    if (found) return found.id
    return ensureUnknownVendor()
  }
}

async function ensureUnknownVendor(): Promise<string> {
  const fallback = await prisma.vendor.upsert({
    where: { id: UNKNOWN_VENDOR_ID },
    update: {},
    create: { id: UNKNOWN_VENDOR_ID, name: "Unknown Vendor", status: "active" },
    select: { id: true },
  })
  return fallback.id
}
