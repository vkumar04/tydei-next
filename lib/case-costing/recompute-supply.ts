import type { PrismaClient } from "@/lib/generated/prisma/client"
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"

export async function recomputeCaseSupplyContractStatus(
  db: PrismaClient,
  facilityId: string,
): Promise<{ scanned: number; flippedOn: number; flippedOff: number }> {
  const contracts = await db.contract.findMany({
    where: {
      ...engineEligibleContractWhere(),
      OR: [
        { facilityId },
        { contractFacilities: { some: { facilityId } } },
      ],
    },
    select: {
      id: true,
      effectiveDate: true,
      expirationDate: true,
      pricingItems: {
        select: { vendorItemNo: true },
      },
    },
  })

  const byItem = new Map<
    string,
    Array<{ contractId: string; start: Date; end: Date }>
  >()
  for (const c of contracts) {
    for (const p of c.pricingItems) {
      const key = normalizeSku(p.vendorItemNo)
      if (!key) continue
      const arr = byItem.get(key) ?? []
      arr.push({
        contractId: c.id,
        start: c.effectiveDate,
        end: c.expirationDate,
      })
      byItem.set(key, arr)
    }
  }

  const cases = await db.case.findMany({
    where: { facilityId },
    select: {
      id: true,
      dateOfSurgery: true,
      supplies: {
        select: {
          id: true,
          vendorItemNo: true,
          materialName: true,
          isOnContract: true,
          contractId: true,
        },
      },
    },
  })

  let scanned = 0
  let flippedOn = 0
  let flippedOff = 0
  const updates: Array<{ id: string; isOnContract: boolean; contractId: string | null }> = []

  for (const c of cases) {
    for (const s of c.supplies) {
      scanned += 1
      const supplyKeys = supplyMatchKeys(s.vendorItemNo, s.materialName)
      if (supplyKeys.length === 0) {
        if (s.isOnContract) {
          updates.push({ id: s.id, isOnContract: false, contractId: null })
          flippedOff += 1
        }
        continue
      }
      const dateMs = c.dateOfSurgery.getTime()
      const match = supplyKeys
        .flatMap((k) => byItem.get(k) ?? [])
        .find(
          (cand) =>
            cand.start.getTime() <= dateMs && cand.end.getTime() >= dateMs,
        )
      if (match) {
        if (!s.isOnContract || s.contractId !== match.contractId) {
          updates.push({
            id: s.id,
            isOnContract: true,
            contractId: match.contractId,
          })
          if (!s.isOnContract) flippedOn += 1
        }
      } else if (s.isOnContract) {
        updates.push({ id: s.id, isOnContract: false, contractId: null })
        flippedOff += 1
      }
    }
  }

  if (updates.length > 0) {
    const CHUNK = 500
    for (let i = 0; i < updates.length; i += CHUNK) {
      const chunk = updates.slice(i, i + CHUNK)
      await db.$transaction(
        chunk.map((u) =>
          db.caseSupply.update({
            where: { id: u.id },
            data: { isOnContract: u.isOnContract, contractId: u.contractId },
          }),
        ),
      )
    }
  }

  return { scanned, flippedOn, flippedOff }
}

export function supplyMatchKeys(
  vendorItemNo: string | null | undefined,
  materialName: string | null | undefined,
): string[] {
  const keys: string[] = []
  const vn = (vendorItemNo ?? "").trim()
  if (vn && vn !== "-") {
    const k = normalizeSku(vn)
    if (k && k !== "-") keys.push(k)
  }
  const name = (materialName ?? "").trim()
  if (name.includes(" - ")) {
    const tail = name.slice(name.lastIndexOf(" - ") + 3).trim()
    const k = normalizeSku(tail)
    if (k && k !== "-") keys.push(k)
  }
  return [...new Set(keys)]
}
