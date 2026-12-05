export type CapitalItemsLoadState = "loading" | "loaded" | "failed"

export const CAPITAL_ITEMS_LOAD_FAILED_MESSAGE =
  "The capital items could not be loaded. Reload the page before saving so the stored items are not changed."

export function capitalLoadSaveBlock(
  contractType: string,
  load: CapitalItemsLoadState,
): string | null {
  if (contractType !== "tie_in" && contractType !== "capital") return null
  if (load === "loaded") return null
  return load === "failed"
    ? CAPITAL_ITEMS_LOAD_FAILED_MESSAGE
    : "The capital items are still loading. Wait a moment, then save again."
}
