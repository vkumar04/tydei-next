export function categoryAlreadyExistsMessage(requested: string, existing: string): string {
  const asked = requested.trim()
  if (asked.toLowerCase() === existing.trim().toLowerCase()) {
    return `"${existing}" already exists`
  }
  return `"${asked}" matches the existing category "${existing}" (same words, different order or punctuation), so no new category was created.`
}
