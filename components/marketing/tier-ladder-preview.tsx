const AXIS_MAX = 1_000_000
const SPEND = 642_300

const TIERS = [
  { name: "No rebate", from: 0, to: 250_000, rate: null, height: 10 },
  { name: "Tier 1", from: 250_000, to: 500_000, rate: 2, height: 42 },
  { name: "Tier 2", from: 500_000, to: 750_000, rate: 3, height: 64 },
  { name: "Tier 3", from: 750_000, to: AXIS_MAX, rate: 4, height: 86 },
] as const

const LEDGER = [
  { label: "Spend this period", value: "$642,300" },
  { label: "Rebate earned at 3%", value: "$19,269" },
  { label: "Spend left to Tier 3", value: "$107,700" },
  { label: "Added rebate at Tier 3", value: "$10,731" },
]

const pct = (n: number) => (n / AXIS_MAX) * 100

export function TierLadderPreview() {
  return (
    <figure className="rounded-2xl border bg-card p-5 shadow-sm sm:p-8">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="font-medium">Joint replacement agreement</p>
          <p className="text-sm text-muted-foreground">
            Percent of spend, rate applies to the whole period
          </p>
        </div>
        <p className="shrink-0 text-sm text-muted-foreground">Sample data</p>
      </div>

      <p className="sr-only">
        Sample contract with three rebate tiers. Spend of $642,300 is in Tier 2
        at 3 percent, $107,700 short of Tier 3 at 4 percent.
      </p>

      <div className="relative mt-14 h-56" aria-hidden="true">
        {TIERS.map((tier) => {
          const current = SPEND >= tier.from && SPEND < tier.to
          const filled = Math.min(Math.max((SPEND - tier.from) / (tier.to - tier.from), 0), 1)
          return (
            <div
              key={tier.name}
              className="absolute bottom-0 px-0.5"
              style={{
                left: `${pct(tier.from)}%`,
                width: `${pct(tier.to - tier.from)}%`,
                height: `${tier.height}%`,
              }}
            >
              <div className="absolute inset-x-1 bottom-full pb-2">
                <p className="truncate text-xs text-muted-foreground">{tier.name}</p>
                {tier.rate !== null && (
                  <p
                    className={
                      current
                        ? "text-2xl font-semibold tabular-nums"
                        : "text-2xl font-medium tabular-nums text-muted-foreground"
                    }
                  >
                    {tier.rate}%
                  </p>
                )}
              </div>
              <div className="relative h-full overflow-hidden rounded-t-md bg-foreground/8">
                <div
                  className={
                    current
                      ? "absolute inset-y-0 left-0 bg-primary"
                      : "absolute inset-y-0 left-0 bg-(--chart-neutral)"
                  }
                  style={{ width: `${filled * 100}%` }}
                />
              </div>
            </div>
          )
        })}
      </div>

      <div className="relative h-8 border-t border-foreground/20" aria-hidden="true">
        {TIERS.slice(1).map((tier) => (
          <div
            key={tier.name}
            className="absolute top-0 flex -translate-x-1/2 flex-col items-center"
            style={{ left: `${pct(tier.from)}%` }}
          >
            <span className="h-2 w-0.5 bg-foreground" />
            <span className="mt-1 text-xs tabular-nums text-muted-foreground">
              ${tier.from / 1000}K
            </span>
          </div>
        ))}
      </div>

      <dl className="mt-6 grid gap-x-8 sm:grid-cols-2">
        {LEDGER.map((row) => (
          <div
            key={row.label}
            className="flex items-baseline justify-between gap-4 border-t py-3 text-sm"
          >
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="font-medium tabular-nums">{row.value}</dd>
          </div>
        ))}
      </dl>
    </figure>
  )
}
