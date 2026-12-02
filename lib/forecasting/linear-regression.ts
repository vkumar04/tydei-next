export interface RegressionPoint {
  x: number
  y: number
}

export interface RegressionResult {
  slope: number
  intercept: number
  r2: number
}

export function linearRegression(
  data: readonly RegressionPoint[],
): RegressionResult {
  const n = data.length
  if (n < 2) {
    return { slope: 0, intercept: data[0]?.y ?? 0, r2: 0 }
  }

  let sumX = 0
  let sumY = 0
  let sumXY = 0
  let sumX2 = 0

  for (const point of data) {
    sumX += point.x
    sumY += point.y
    sumXY += point.x * point.y
    sumX2 += point.x * point.x
  }

  const denom = n * sumX2 - sumX * sumX
  if (denom === 0) {
    return { slope: 0, intercept: sumY / n, r2: 0 }
  }
  const slope = (n * sumXY - sumX * sumY) / denom
  const intercept = (sumY - slope * sumX) / n

  const yMean = sumY / n
  let ssRes = 0
  let ssTot = 0
  for (const point of data) {
    const predicted = slope * point.x + intercept
    ssRes += (point.y - predicted) ** 2
    ssTot += (point.y - yMean) ** 2
  }
  const r2 = ssTot === 0 ? 1 : 1 - ssRes / ssTot

  return {
    slope,
    intercept,
    r2: Math.max(0, Math.min(1, r2)),
  }
}
