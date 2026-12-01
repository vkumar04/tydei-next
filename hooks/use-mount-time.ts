import { useState } from "react"

export function useMountTime(): Date {
  const [now] = useState(() => new Date())
  return now
}
