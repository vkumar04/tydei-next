import { readlinkSync, rmSync, symlinkSync, existsSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

try {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
  const shim = join(root, "node_modules", ".bin", "tsc")
  const want = join("..", "typescript", "bin", "tsc")
  const target = join(root, "node_modules", "typescript", "bin", "tsc")
  if (!existsSync(target)) process.exit(0)
  let current = null
  try {
    current = readlinkSync(shim)
  } catch {
  }
  if (current !== want) {
    rmSync(shim, { force: true })
    symlinkSync(want, shim)
    console.log(`[fix-tsc-bin] relinked .bin/tsc → ${want} (was ${current ?? "absent"})`)
  }
} catch (err) {
  console.warn("[fix-tsc-bin] skipped:", err instanceof Error ? err.message : err)
}
