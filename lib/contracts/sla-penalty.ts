export interface SlaPenaltyInput {
  actualResponseHours: number
  slaResponseHours: number
  hourlyPenaltyRate: number
  actualUptimePct: number
  slaUptimePct: number
  annualFee: number
}

export interface SlaPenaltyResult {
  responsePenalty: number
  uptimePenalty: number
  totalPenalty: number
}

export function serviceSlaPenalty(input: SlaPenaltyInput): SlaPenaltyResult {
  const responsePenalty =
    input.actualResponseHours > input.slaResponseHours
      ? (input.actualResponseHours - input.slaResponseHours) *
        input.hourlyPenaltyRate
      : 0
  const uptimePenalty =
    input.actualUptimePct < input.slaUptimePct
      ? input.annualFee * ((input.slaUptimePct - input.actualUptimePct) / 100)
      : 0
  return {
    responsePenalty,
    uptimePenalty,
    totalPenalty: responsePenalty + uptimePenalty,
  }
}
