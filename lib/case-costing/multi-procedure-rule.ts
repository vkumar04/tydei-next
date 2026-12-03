export interface MultiProcedureRule {
  primaryPercent: number
  secondaryPercent: number
  additionalPercent: number | null
}

export interface MultiProcedureRuleForm {
  primaryPercent: string
  secondaryPercent: string
  additionalPercent: string
}

export const EMPTY_MULTI_PROCEDURE_RULE_FORM: MultiProcedureRuleForm = {
  primaryPercent: "",
  secondaryPercent: "",
  additionalPercent: "",
}

function percent(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null
  if (raw < 0 || raw > 100) return null
  return raw
}

function record(raw: unknown): Record<string, unknown> | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null
  return raw as Record<string, unknown>
}

function has(r: Record<string, unknown>, key: string): boolean {
  return r[key] !== undefined && r[key] !== null
}

function ruleFrom(
  primaryRaw: unknown,
  secondaryRaw: unknown,
  additionalRaw: unknown,
): MultiProcedureRule | null {
  const primaryPercent =
    primaryRaw === undefined || primaryRaw === null ? 100 : percent(primaryRaw)
  const secondaryPercent = percent(secondaryRaw)
  if (primaryPercent === null || secondaryPercent === null) return null
  if (primaryPercent <= 0) return null
  const additionalPercent =
    additionalRaw === undefined || additionalRaw === null ? null : percent(additionalRaw)
  if (additionalRaw !== undefined && additionalRaw !== null && additionalPercent === null) {
    return null
  }
  return { primaryPercent, secondaryPercent, additionalPercent }
}

export function parseMultiProcedureRule(raw: unknown): MultiProcedureRule | null {
  const r = record(raw)
  if (!r) return null
  if (has(r, "secondaryPercent")) {
    return ruleFrom(r.primaryPercent, r.secondaryPercent, r.additionalPercent)
  }
  if (has(r, "secondary")) {
    return ruleFrom(r.primary, r.secondary, r.additional)
  }
  if (has(r, "reductionPercent")) {
    if (has(r, "appliesTo") && r.appliesTo !== "secondary") return null
    const reduction = percent(r.reductionPercent)
    if (reduction === null) return null
    return { primaryPercent: 100, secondaryPercent: 100 - reduction, additionalPercent: null }
  }
  return null
}

export function multiProcedureRuleFromExtraction(raw: unknown): MultiProcedureRule | null {
  const r = record(raw)
  if (!r) return null
  const values = [r.primaryPercent, r.secondaryPercent, r.additionalPercent]
  const primary = r.primaryPercent
  if (typeof primary === "number" && primary > 0 && primary <= 1) {
    const scaled: Array<number | null> = []
    for (const v of values) {
      if (v === undefined || v === null) {
        scaled.push(null)
        continue
      }
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1) return null
      scaled.push(Math.round(v * 10000) / 100)
    }
    return ruleFrom(scaled[0], scaled[1], scaled[2])
  }
  return ruleFrom(r.primaryPercent, r.secondaryPercent, r.additionalPercent)
}

export function multiProcedurePayable(
  rates: readonly number[],
  rule: MultiProcedureRule | null,
): number {
  const ranked = rates.filter((r) => Number.isFinite(r) && r > 0).sort((a, b) => b - a)
  if (ranked.length === 0) return 0
  if (!rule) return ranked[0]!
  const additionalPercent = rule.additionalPercent ?? rule.secondaryPercent
  let cents = 0
  ranked.forEach((rate, i) => {
    const pct =
      i === 0 ? rule.primaryPercent : i === 1 ? rule.secondaryPercent : additionalPercent
    cents += Math.round(rate * pct)
  })
  return cents / 100
}

export function formatMultiProcedureRule(rule: MultiProcedureRule | null): string {
  if (!rule) return "Not set"
  const parts = [rule.primaryPercent, rule.secondaryPercent]
  if (rule.additionalPercent !== null) parts.push(rule.additionalPercent)
  return parts.map((p) => `${p}%`).join(" / ")
}

export function multiProcedureRuleCaption(
  rule: MultiProcedureRule | null | undefined,
): string {
  if (rule === undefined) return "Loading"
  if (rule === null) return "Each case is paid its single highest-rate procedure"
  return rule.additionalPercent === null
    ? "Primary / Secondary procedure rates, ranked by rate"
    : "Primary / Secondary / Additional procedure rates, ranked by rate"
}

export function multiProcedureRuleToForm(
  rule: MultiProcedureRule | null,
): MultiProcedureRuleForm {
  if (!rule) return { ...EMPTY_MULTI_PROCEDURE_RULE_FORM }
  return {
    primaryPercent: String(rule.primaryPercent),
    secondaryPercent: String(rule.secondaryPercent),
    additionalPercent: rule.additionalPercent === null ? "" : String(rule.additionalPercent),
  }
}

export type MultiProcedureRuleFormResult =
  | { ok: true; rule: MultiProcedureRule | null }
  | { ok: false; error: string }

function formPercent(raw: string): number | null {
  const text = raw.trim()
  if (text === "") return null
  return percent(Number(text))
}

export function multiProcedureRuleFromForm(
  form: MultiProcedureRuleForm,
): MultiProcedureRuleFormResult {
  const blank = (v: string) => v.trim() === ""
  if (blank(form.primaryPercent) && blank(form.secondaryPercent) && blank(form.additionalPercent)) {
    return { ok: true, rule: null }
  }
  if (blank(form.primaryPercent) || blank(form.secondaryPercent)) {
    return {
      ok: false,
      error: "Enter both the primary and secondary percent, or leave the rule blank",
    }
  }
  const primaryPercent = formPercent(form.primaryPercent)
  const secondaryPercent = formPercent(form.secondaryPercent)
  const additionalPercent = formPercent(form.additionalPercent)
  if (
    primaryPercent === null ||
    secondaryPercent === null ||
    (!blank(form.additionalPercent) && additionalPercent === null)
  ) {
    return { ok: false, error: "Multiple procedure percents must be between 0 and 100" }
  }
  if (primaryPercent <= 0) {
    return {
      ok: false,
      error: "Primary percent must be above 0. Leave the rule blank if the contract has none",
    }
  }
  return { ok: true, rule: { primaryPercent, secondaryPercent, additionalPercent } }
}

export function sameMultiProcedureRule(
  a: MultiProcedureRule | null,
  b: MultiProcedureRule | null,
): boolean {
  if (a === null || b === null) return a === b
  return (
    a.primaryPercent === b.primaryPercent &&
    a.secondaryPercent === b.secondaryPercent &&
    a.additionalPercent === b.additionalPercent
  )
}

export function multiProcedureRuleToJson(
  rule: MultiProcedureRule | null,
): Record<string, number | null> {
  if (!rule) return {}
  return {
    primaryPercent: rule.primaryPercent,
    secondaryPercent: rule.secondaryPercent,
    additionalPercent: rule.additionalPercent,
  }
}
