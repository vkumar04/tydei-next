export interface LinkedCategoryOption {
  id: string
  name: string
  isGlobal: false
  mapsTo?: string
}

export function linkedCategoryOption(c: {
  id: string
  name: string
  ownName?: string | null
}): LinkedCategoryOption {
  const own = c.ownName ?? c.name
  return own !== c.name
    ? { id: c.id, name: own, isGlobal: false, mapsTo: c.name }
    : { id: c.id, name: own, isGlobal: false }
}
