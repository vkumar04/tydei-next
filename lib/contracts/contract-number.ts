export function normalizeContractNumber(
  raw: string | null | undefined,
  contractId?: string | null,
): string | null {
  const trimmed = raw?.trim()
  if (!trimmed) return null
  if (contractId && trimmed === contractId) return null
  return trimmed
}

export function displayContractNumber(contract: {
  id?: string | null
  contractNumber?: string | null
}): string | null {
  return normalizeContractNumber(contract.contractNumber, contract.id)
}
