export function showArtifactDelete(
  canMutate: boolean,
  row: { canDelete?: boolean } | null | undefined,
): boolean {
  return canMutate && row?.canDelete === true
}
