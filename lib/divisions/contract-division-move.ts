export const DIVISION_CLEAR_REFUSAL =
  "Only users with access to every division can make a contract visible to all divisions"
export const UNDIVISIONED_MOVE_REFUSAL =
  "Only users with access to every division can move a contract that every division can see"
export const FOREIGN_SOURCE_REFUSAL =
  "You can only move a contract that is in one of your own divisions"
export const FOREIGN_TARGET_REFUSAL = "You can only assign a contract to one of your own divisions"

export function contractDivisionMoveRefusal(input: {
  callerDivisionIds: string[] | undefined
  currentDivisionId: string | null
  targetDivisionId: string | null
}): string | null {
  const { callerDivisionIds, currentDivisionId, targetDivisionId } = input
  if (callerDivisionIds === undefined) return null
  if (targetDivisionId === null) return DIVISION_CLEAR_REFUSAL
  if (currentDivisionId === null) return UNDIVISIONED_MOVE_REFUSAL
  if (!callerDivisionIds.includes(currentDivisionId)) return FOREIGN_SOURCE_REFUSAL
  if (!callerDivisionIds.includes(targetDivisionId)) return FOREIGN_TARGET_REFUSAL
  return null
}

export function restrictedCallerCanMoveContract(
  callerDivisionIds: string[],
  currentDivisionId: string | null,
): boolean {
  return (
    callerDivisionIds.length >= 2 &&
    currentDivisionId !== null &&
    callerDivisionIds.includes(currentDivisionId)
  )
}

export interface DivisionOption {
  id: string
  name: string
}

export type ContractDivisionControlState =
  | { mode: "hidden" }
  | { mode: "badge"; division: DivisionOption }
  | { mode: "select"; options: DivisionOption[]; canClear: boolean }

export function contractDivisionControlState(input: {
  canMutate: boolean
  canManageAll: boolean
  isPrimaryVendor: boolean
  assignable: { divisions: DivisionOption[]; restricted: boolean } | undefined
  division: DivisionOption | null
}): ContractDivisionControlState {
  const { canMutate, canManageAll, isPrimaryVendor, assignable, division } = input
  const fallback: ContractDivisionControlState = division
    ? { mode: "badge", division }
    : { mode: "hidden" }
  if (!canMutate || !isPrimaryVendor || !assignable || assignable.divisions.length === 0) {
    return fallback
  }
  const options = assignable.divisions.map((d) => ({ id: d.id, name: d.name }))
  if (!assignable.restricted) {
    return canManageAll ? { mode: "select", options, canClear: true } : fallback
  }
  const allowed = restrictedCallerCanMoveContract(
    options.map((d) => d.id),
    division?.id ?? null,
  )
  return allowed ? { mode: "select", options, canClear: false } : fallback
}
