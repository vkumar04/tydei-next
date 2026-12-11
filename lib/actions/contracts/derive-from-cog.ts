"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { roundToCents } from "@/lib/money/round"

export interface DeriveFromCOGResult {
  totalValue: number
  annualValue: number
  monthsObserved: number
  windowMonthsObserved: number | null
}

export interface DeriveFromCOGOptions {
  effectiveDate?: string | Date | null
  expirationDate?: string | Date | null
  annualWindowMonths?: number
}

function toDate(d: string | Date | null | undefined): Date | null {
  if (!d) return null
  if (d instanceof Date) return d
  const parsed = new Date(d)
  return Number.isFinite(parsed.getTime()) ? parsed : null
}

function monthsBetween(start: Date, end: Date): number {
  const MS_PER_MONTH = 30.4375 * 24 * 60 * 60 * 1000
  return Math.max(0, (end.getTime() - start.getTime()) / MS_PER_MONTH)
}

export async function deriveContractTotalFromCOG(
  vendorId: string,
  optsOrMonths: number | DeriveFromCOGOptions = 12,
): Promise<DeriveFromCOGResult> {
  const opts: DeriveFromCOGOptions =
    typeof optsOrMonths === "number"
      ? { annualWindowMonths: optsOrMonths }
      : optsOrMonths
  const annualWindowMonths = opts.annualWindowMonths ?? 12

  const { facility } = await requireFacility()

  const now = new Date()
  const annualSince = new Date(now)
  annualSince.setMonth(annualSince.getMonth() - annualWindowMonths)

  const annualAgg = await prisma.cOGRecord.aggregate({
    where: {
      facilityId: facility.id,
      vendorId,
      transactionDate: { gte: annualSince, lte: now },
    },
    _sum: { extendedPrice: true },
  })
  const annualValue = Number(annualAgg._sum.extendedPrice ?? 0)

  const effective = toDate(opts.effectiveDate)
  const expiration = toDate(opts.expirationDate)

  let totalValue = annualValue
  let windowMonthsObserved: number | null = null

  if (effective && expiration && expiration.getTime() > effective.getTime()) {
    const historicalEnd = expiration.getTime() < now.getTime() ? expiration : now
    windowMonthsObserved = monthsBetween(effective, expiration)

    if (historicalEnd.getTime() > effective.getTime()) {
      const windowAgg = await prisma.cOGRecord.aggregate({
        where: {
          facilityId: facility.id,
          vendorId,
          transactionDate: { gte: effective, lte: historicalEnd },
        },
        _sum: { extendedPrice: true },
      })
      const historicalSpend = Number(windowAgg._sum.extendedPrice ?? 0)
      const historicalMonths = monthsBetween(effective, historicalEnd)
      const windowMonths = monthsBetween(effective, expiration)

      if (
        historicalSpend > 0 &&
        historicalMonths > 0 &&
        windowMonths > historicalMonths
      ) {
        totalValue = (historicalSpend / historicalMonths) * windowMonths
      } else {
        totalValue = historicalSpend
      }
    } else if (annualValue > 0) {
      const windowMonths = monthsBetween(effective, expiration)
      totalValue = (annualValue / annualWindowMonths) * windowMonths
    }
  }

  return {
    totalValue: roundToCents(totalValue),
    annualValue: roundToCents(annualValue),
    monthsObserved: annualWindowMonths,
    windowMonthsObserved,
  }
}
