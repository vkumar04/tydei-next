export const normalizeCategoryKey = (s: string): string =>
  s.trim().toLowerCase().replace(/\s+/g, " ")
