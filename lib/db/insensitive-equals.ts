export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

export function insensitiveEquals(value: string): { equals: string; mode: "insensitive" } {
  return { equals: escapeLike(value), mode: "insensitive" }
}

export function insensitiveContains(value: string): { contains: string; mode: "insensitive" } {
  return { contains: escapeLike(value), mode: "insensitive" }
}

export function insensitiveStartsWith(value: string): { startsWith: string; mode: "insensitive" } {
  return { startsWith: escapeLike(value), mode: "insensitive" }
}

export function insensitiveEndsWith(value: string): { endsWith: string; mode: "insensitive" } {
  return { endsWith: escapeLike(value), mode: "insensitive" }
}

export function escapedContains(value: string): { contains: string } {
  return { contains: escapeLike(value) }
}

export function escapedStartsWith(value: string): { startsWith: string } {
  return { startsWith: escapeLike(value) }
}

export function escapedEndsWith(value: string): { endsWith: string } {
  return { endsWith: escapeLike(value) }
}
