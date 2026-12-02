export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

export function insensitiveEquals(value: string): { equals: string; mode: "insensitive" } {
  return { equals: escapeLike(value), mode: "insensitive" }
}

export function insensitiveContains(value: string): { contains: string; mode: "insensitive" } {
  return { contains: escapeLike(value), mode: "insensitive" }
}
