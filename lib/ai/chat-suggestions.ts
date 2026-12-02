export interface SuggestedQuestion {
  category:
    | "Contract Performance"
    | "Rebate Analysis"
    | "Alerts Summary"
    | "Cost Savings"
    | "Market Share"
    | "Surgeon Metrics"
  question: string
}

export const FACILITY_SUGGESTED_QUESTIONS: readonly SuggestedQuestion[] = [
  {
    category: "Contract Performance",
    question: "How are our top contracts performing this quarter?",
  },
  {
    category: "Rebate Analysis",
    question:
      "What is our total earned rebate this year and how close are we to hitting the next tier?",
  },
  {
    category: "Alerts Summary",
    question: "What are the critical alerts I should address today?",
  },
  {
    category: "Cost Savings",
    question: "Where are our biggest opportunities to save money on contracts?",
  },
  {
    category: "Market Share",
    question: "What does our market share look like across product categories?",
  },
  {
    category: "Surgeon Metrics",
    question: "Which surgeons have the best spend efficiency scores?",
  },
] as const

export const VENDOR_SUGGESTED_QUESTIONS: readonly SuggestedQuestion[] = [
  {
    category: "Contract Performance",
    question: "Which of my active contracts have the highest spend this quarter?",
  },
  {
    category: "Rebate Analysis",
    question: "How much rebate have I paid out this year and to which facilities?",
  },
  {
    category: "Alerts Summary",
    question: "What vendor alerts should I review today?",
  },
  {
    category: "Cost Savings",
    question: "Which of my contracts are close to tier advancement?",
  },
  {
    category: "Market Share",
    question: "What's my market share across my top 3 product categories?",
  },
  {
    category: "Surgeon Metrics",
    question: "Which facilities are increasing volume on my products?",
  },
] as const

export function getSuggestedQuestions(
  audience: "facility" | "vendor",
): readonly SuggestedQuestion[] {
  return audience === "vendor"
    ? VENDOR_SUGGESTED_QUESTIONS
    : FACILITY_SUGGESTED_QUESTIONS
}
