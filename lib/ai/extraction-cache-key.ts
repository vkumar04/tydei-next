import { createHash } from "node:crypto"

export const EXTRACTION_CACHE_VERSION = "v4-complete-only"

export function contractExtractionCacheKey(fileData: Uint8Array): string {
  return createHash("sha256").update(fileData).update(EXTRACTION_CACHE_VERSION).digest("hex")
}
