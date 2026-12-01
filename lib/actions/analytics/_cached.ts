import "server-only"

export function contractAnalyticsTag(contractId: string): string {
  return `analytics:contract:${contractId}`
}

export function facilityAnalyticsTag(facilityId: string): string {
  return `analytics:facility:${facilityId}`
}

export function vendorAnalyticsTag(vendorId: string): string {
  return `analytics:vendor:${vendorId}`
}
