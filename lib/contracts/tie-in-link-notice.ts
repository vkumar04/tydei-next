export function tieInLinksUnlinkedNotice(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null
  const subject =
    count === 1 ? "1 linked tie-in contract was unlinked" : `${count} linked tie-in contracts were unlinked`
  const tail =
    count === 1
      ? "Its rebates no longer pay down this capital contract."
      : "Their rebates no longer pay down this capital contract."
  return `${subject} because this contract's vendor or type changed. ${tail}`
}
