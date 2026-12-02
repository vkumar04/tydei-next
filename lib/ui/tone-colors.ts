export type Tone = "positive" | "negative" | "warning" | "muted"

export function toneValueClass(tone: Tone): string {
  switch (tone) {
    case "positive":
      return "text-emerald-600 dark:text-emerald-400"
    case "negative":
      return "text-red-600 dark:text-red-400"
    case "warning":
      return "text-amber-600 dark:text-amber-400"
    case "muted":
      return ""
  }
}

export function toneSublabelClass(tone: Tone): string {
  switch (tone) {
    case "positive":
      return "text-emerald-700 dark:text-emerald-400"
    case "negative":
      return "text-red-700 dark:text-red-400"
    case "warning":
      return "text-amber-700 dark:text-amber-400"
    case "muted":
      return "text-muted-foreground"
  }
}
