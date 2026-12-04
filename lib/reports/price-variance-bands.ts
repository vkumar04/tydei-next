import type { Prisma } from "@/lib/generated/prisma/client"
import {
  PRICE_VARIANCE_REVIEW_PCT,
  PRICE_VARIANCE_VIOLATION_PCT,
} from "@/lib/contracts/price-variance"

export const PRICE_VARIANCE_SEVERITY_BAND_WHERE = {
  minor: {
    variancePercent: { gte: -PRICE_VARIANCE_REVIEW_PCT, lte: PRICE_VARIANCE_REVIEW_PCT },
  },
  moderate: {
    OR: [
      { variancePercent: { gt: PRICE_VARIANCE_REVIEW_PCT, lte: PRICE_VARIANCE_VIOLATION_PCT } },
      { variancePercent: { gte: -PRICE_VARIANCE_VIOLATION_PCT, lt: -PRICE_VARIANCE_REVIEW_PCT } },
    ],
  },
  major: {
    OR: [
      { variancePercent: { gt: PRICE_VARIANCE_VIOLATION_PCT } },
      { variancePercent: { lt: -PRICE_VARIANCE_VIOLATION_PCT } },
    ],
  },
} satisfies Record<string, Prisma.COGRecordWhereInput>

export type PriceVarianceSeverityBand = keyof typeof PRICE_VARIANCE_SEVERITY_BAND_WHERE
