import type { Prisma } from "@/lib/generated/prisma/client"

export const REPORT_SEVERITY_MODERATE_PCT = 2

export const REPORT_SEVERITY_MAJOR_PCT = 10

export const PRICE_VARIANCE_SEVERITY_BAND_WHERE = {
  minor: {
    variancePercent: { gt: -REPORT_SEVERITY_MODERATE_PCT, lt: REPORT_SEVERITY_MODERATE_PCT },
  },
  moderate: {
    OR: [
      {
        variancePercent: {
          gte: REPORT_SEVERITY_MODERATE_PCT,
          lt: REPORT_SEVERITY_MAJOR_PCT,
        },
      },
      {
        variancePercent: {
          gt: -REPORT_SEVERITY_MAJOR_PCT,
          lte: -REPORT_SEVERITY_MODERATE_PCT,
        },
      },
    ],
  },
  major: {
    OR: [
      { variancePercent: { gte: REPORT_SEVERITY_MAJOR_PCT } },
      { variancePercent: { lte: -REPORT_SEVERITY_MAJOR_PCT } },
    ],
  },
} satisfies Record<string, Prisma.COGRecordWhereInput>

export type PriceVarianceSeverityBand = keyof typeof PRICE_VARIANCE_SEVERITY_BAND_WHERE

export function reportSeverityBandFor(absVariancePercent: number): PriceVarianceSeverityBand {
  if (absVariancePercent < REPORT_SEVERITY_MODERATE_PCT) return "minor"
  if (absVariancePercent < REPORT_SEVERITY_MAJOR_PCT) return "moderate"
  return "major"
}
