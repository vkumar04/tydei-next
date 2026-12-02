import ExcelJS from "exceljs"

export class XlsxLimitError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "XlsxLimitError"
  }
}

export interface ParseXlsxBoundedOptions {
  maxUncompressedBytes?: number
  maxRatio?: number
  maxRows?: number
  maxCells?: number
}

const DEFAULT_MAX_UNCOMPRESSED = 400 * 1024 * 1024
const DEFAULT_MAX_RATIO = 200
const DEFAULT_MAX_ROWS = 1_048_576
const DEFAULT_MAX_CELLS = 20_000_000
const SPARSE_RUN_STOP = 500

const EOCD_SIG = 0x06054b50
const CDH_SIG = 0x02014b50
const ZIP64_SENTINEL = 0xffffffff

function sumZipEntrySizes(
  buf: Buffer,
): { compressed: number; uncompressed: number } | null {
  const minEocd = 22
  if (buf.length < minEocd) return null
  let eocd = -1
  const scanStart = Math.max(0, buf.length - (minEocd + 0xffff))
  for (let i = buf.length - minEocd; i >= scanStart; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      eocd = i
      break
    }
  }
  if (eocd < 0) return null

  const totalEntries = buf.readUInt16LE(eocd + 10)
  const cdOffset = buf.readUInt32LE(eocd + 16)
  if (cdOffset >= buf.length) return null

  let compressed = 0
  let uncompressed = 0
  let p = cdOffset
  for (let n = 0; n < totalEntries; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CDH_SIG) return null
    const cSize = buf.readUInt32LE(p + 20)
    const uSize = buf.readUInt32LE(p + 24)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    uncompressed += uSize === ZIP64_SENTINEL ? DEFAULT_MAX_UNCOMPRESSED : uSize
    compressed += cSize === ZIP64_SENTINEL ? 0 : cSize
    p += 46 + nameLen + extraLen + commentLen
  }
  return { compressed, uncompressed }
}

export async function parseXlsxMatrixBounded(
  buffer: Buffer,
  cellToString: (value: unknown) => string,
  options: ParseXlsxBoundedOptions = {},
): Promise<string[][]> {
  const maxUncompressed = options.maxUncompressedBytes ?? DEFAULT_MAX_UNCOMPRESSED
  const maxRatio = options.maxRatio ?? DEFAULT_MAX_RATIO
  const maxRows = options.maxRows ?? DEFAULT_MAX_ROWS
  const maxCells = options.maxCells ?? DEFAULT_MAX_CELLS

  const sizes = sumZipEntrySizes(buffer)
  if (sizes) {
    if (sizes.uncompressed > maxUncompressed) {
      throw new XlsxLimitError(
        `Spreadsheet decompresses to ${Math.round(sizes.uncompressed / (1024 * 1024))} MB (max ${Math.round(maxUncompressed / (1024 * 1024))} MB). Split it into smaller files.`,
      )
    }
    const ratio = sizes.compressed > 0 ? sizes.uncompressed / sizes.compressed : 0
    if (ratio > maxRatio) {
      throw new XlsxLimitError(
        "Spreadsheet has an abnormal compression ratio and was rejected as a potential decompression bomb.",
      )
    }
  }

  const workbook = new ExcelJS.Workbook()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await workbook.xlsx.load(buffer as any)
  const sheet = workbook.worksheets[0]
  if (!sheet) return []

  const matrix: string[][] = []
  let cellCount = 0
  let tripped: XlsxLimitError | null = null
  let stopped = false
  let sparsePending: string[][] = []
  let sparseRun = 0

  const commit = (cells: string[]): void => {
    if (matrix.length >= maxRows) {
      tripped = new XlsxLimitError(
        `Spreadsheet exceeds the ${maxRows.toLocaleString()}-row limit. Split it into smaller files.`,
      )
      stopped = true
      return
    }
    cellCount += cells.length
    if (cellCount > maxCells) {
      tripped = new XlsxLimitError(
        `Spreadsheet exceeds the ${maxCells.toLocaleString()}-cell limit. Split it into smaller files.`,
      )
      stopped = true
      return
    }
    matrix.push(cells)
  }

  sheet.eachRow((row) => {
    if (stopped) return
    const values = row.values
    const raw = Array.isArray(values) ? values.slice(1) : []
    const cells = raw.map((v) => cellToString(v))
    const nonEmpty = cells.reduce((a, c) => a + (c.trim() !== "" ? 1 : 0), 0)

    if (nonEmpty <= 1) {
      sparseRun += 1
      if (sparseRun >= SPARSE_RUN_STOP) {
        stopped = true
        return
      }
      sparsePending.push(cells)
      return
    }

    sparseRun = 0
    for (const p of sparsePending) {
      commit(p)
      if (stopped) return
    }
    sparsePending = []
    commit(cells)
  })
  if (tripped) throw tripped

  return matrix
}
