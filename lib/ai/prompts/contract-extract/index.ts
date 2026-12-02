import { PROMPT_V1 } from "./v1"

const VERSIONS: Record<string, string> = {
  v1: PROMPT_V1,
}

export function getActiveContractExtractPrompt(): {
  version: string
  prompt: string
} {
  const requested = process.env.ACTIVE_CONTRACT_EXTRACT_PROMPT ?? "v1"
  const prompt = VERSIONS[requested] ?? VERSIONS.v1
  return {
    version: VERSIONS[requested] ? requested : "v1",
    prompt,
  }
}
