import { afterEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { renderToStaticMarkup } from "react-dom/server"

const toast = vi.hoisted(() => ({ warning: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

import { extractContract } from "@/components/import/_mass-upload-classify"
import { MassUploadQueueList } from "@/components/import/_mass-upload-queue-list"
import type { QueuedDocument } from "@/components/import/_mass-upload-types"
import { partialExtractionWarning } from "@/lib/ai/partial-extraction-warning"

const warning = partialExtractionWarning({
  chunkCount: 3,
  failedCount: 1,
  failedSections: [{ pageStart: 11, pageEnd: 20 }],
})!

function queued(over: Partial<QueuedDocument> = {}): QueuedDocument {
  return {
    id: "doc-1",
    file: new File(["%PDF"], "agreement.pdf", { type: "application/pdf" }),
    status: "completed",
    classification: null,
    extracted: {},
    userOverrides: null,
    error: null,
    progress: 100,
    questions: null,
    answers: {},
    ...over,
  }
}

function renderList(doc: QueuedDocument): string {
  return renderToStaticMarkup(
    <MassUploadQueueList
      documents={[doc]}
      isProcessing={false}
      errorCount={0}
      onRetryFailed={() => {}}
      onAnswerDocument={() => {}}
      onRemoveDocument={() => {}}
    />,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  toast.warning.mockReset()
})

describe("mass upload — partial extraction", () => {
  it("returns the partial warning with the extraction so the queue can keep it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ extracted: { contractName: "A" }, reviewWarnings: [warning] })),
    )
    const result = await extractContract(queued(), "")
    expect(result.partialWarning).toBe(warning.message)
    expect(result.extracted).toEqual({ contractName: "A" })
  })

  it("returns no warning for a complete extraction", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ extracted: {}, reviewWarnings: [] })))
    expect((await extractContract(queued(), "")).partialWarning).toBeNull()
    expect(toast.warning).not.toHaveBeenCalled()
  })

  it("shows the warning on the document's row for as long as the document is in the queue", () => {
    const html = renderList(queued({ partialWarning: warning.message }))
    expect(html).toContain('data-testid="partial-extraction-alert"')
    expect(html).toContain("1 of 3 sections of this document could not be read (pages 11-20)")
    expect(renderList(queued())).not.toContain("partial-extraction-alert")
  })

  it("stores the warning on the queued document and clears it on retry", () => {
    const src = readFileSync(join(__dirname, "..", "mass-upload.tsx"), "utf8")
    expect(src).toMatch(/partialWarning:\s*\n?\s*typeof result\?\.partialWarning === "string"/)
    expect(src).toContain('status: "pending", error: null, partialWarning: null, progress: 0')
  })
})
