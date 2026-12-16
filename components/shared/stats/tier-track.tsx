import { Progress } from "@/components/ui/progress"

interface TierTrackProps {
  percent: number
  label: string
}

export function TierTrack({ percent, label }: TierTrackProps) {
  return (
    <div className="relative py-1">
      <Progress value={Math.min(Math.max(percent, 0), 100)} aria-label={label} />
      <span
        aria-hidden="true"
        className="absolute inset-y-0 right-0 w-0.5 rounded-full bg-foreground"
      />
    </div>
  )
}
