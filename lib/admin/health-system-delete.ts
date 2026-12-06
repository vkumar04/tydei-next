export function healthSystemDeleteBlockedMessage(name: string, facilityCount: number): string {
  const belongs = facilityCount === 1 ? "facility still belongs" : "facilities still belong"
  const those = facilityCount === 1 ? "that facility" : "those facilities"
  return `Cannot delete the health system "${name}": ${facilityCount} ${belongs} to it. Remove ${those} from the health system first.`
}
