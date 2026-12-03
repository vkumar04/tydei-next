import { JEV_MODEL } from "@/lib/ai/jev-model"

export const CHUNK_GATE_MODEL = JEV_MODEL

export const CHUNK_GATE_QUESTIONS = {
  terms: {
    type: "noul",
    instructions:
      "Does `chunk` contain commercial contract terms: rebate or incentive terms, tier thresholds or rates, rebate payment timing, prices or a price list, discounts off list, capital equipment value, financing, or purchase commitments?",
    criteria: {
      true: "At least one such term is stated with its specifics somewhere in the pages, even if the rest of the pages are boilerplate.",
      false: "Only general legal terms, definitions, specifications, signatures, or a bare reference to terms that are stated elsewhere.",
    },
  },
  facts: {
    type: "noul",
    instructions:
      "Does `chunk` state this contract's agreement or contract number, its effective, start, end or expiration date, its term length, or its total contract value?",
  },
  scope: {
    type: "noul",
    instructions:
      "Does `chunk` say which products, product categories, item or catalog numbers, or procedure (CPT) codes the contract or one of its rebates covers?",
    criteria: {
      true: "A list, table or sentence naming covered products, categories, item numbers or procedure codes, even a bare list with no prices.",
      false: "No covered products, categories, item numbers or procedure codes are named.",
    },
  },
} as const

export type ChunkGateQuestion = keyof typeof CHUNK_GATE_QUESTIONS
