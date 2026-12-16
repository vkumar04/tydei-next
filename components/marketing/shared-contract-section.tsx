const AXIS_MAX = 1_000_000
const SPEND = 642_300

const TIERS = [
  { name: "No rebate", from: 0, to: 250_000, rate: "0%", height: 12 },
  { name: "Tier 1", from: 250_000, to: 500_000, rate: "2%", height: 40 },
  { name: "Tier 2", from: 500_000, to: 750_000, rate: "3%", height: 62 },
  { name: "Tier 3", from: 750_000, to: AXIS_MAX, rate: "4%", height: 84 },
] as const

const READINGS = [
  {
    side: "The facility reads",
    figure: "$19,269",
    text: "earned at 3%. Another $107,700 in purchases reaches Tier 3 and adds $10,731.",
  },
  {
    side: "The vendor reads",
    figure: "$642,300",
    text: "sold under this contract, which is 38% of the facility's joint replacement spend.",
  },
]

const pct = (n: number) => (n / AXIS_MAX) * 100

export function SharedContractSection() {
  return (
    <section className="bg-card">
      <div className="mx-auto w-full max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
        <div className="grid gap-5 lg:grid-cols-12 lg:items-end">
          <h2 className="text-4xl font-normal leading-[1.05] tracking-[-0.03em] text-balance md:text-5xl lg:col-span-6">
            Both sides read the same rebate tiers
          </h2>
          <p className="max-w-md text-lg leading-7 text-muted-foreground lg:col-span-6">
            Take an example joint replacement contract with three tiers. The
            rate applies to all spend in the period.
          </p>
        </div>

        <p className="sr-only">
          Example contract: spend of $642,300 sits in Tier 2 at 3 percent. Tier
          3 starts at $750,000 and pays 4 percent.
        </p>
        <div className="relative mt-20 h-64 lg:h-80" aria-hidden="true">
          {TIERS.map((tier) => {
            const current = SPEND >= tier.from && SPEND < tier.to
            const filled = Math.min(
              Math.max((SPEND - tier.from) / (tier.to - tier.from), 0),
              1,
            )
            return (
              <div
                key={tier.name}
                className="absolute bottom-0 pr-1 last:pr-0"
                style={{
                  left: `${pct(tier.from)}%`,
                  width: `${pct(tier.to - tier.from)}%`,
                  height: `${tier.height}%`,
                }}
              >
                <div className="absolute bottom-full left-0 pb-3">
                  <p className="text-sm text-muted-foreground">{tier.name}</p>
                  <p
                    className={
                      current
                        ? "text-3xl tabular-nums sm:text-5xl"
                        : "text-3xl tabular-nums text-muted-foreground sm:text-5xl"
                    }
                  >
                    {tier.rate}
                  </p>
                </div>
                <div className="relative h-full bg-foreground/8">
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
        <div className="relative h-10" aria-hidden="true">
          {TIERS.slice(1).map((tier) => (
            <div
              key={tier.name}
              className="absolute top-0"
              style={{ left: `${pct(tier.from)}%` }}
            >
              <span className="block h-3 w-0.5 bg-foreground" />
              <span className="mt-1 block text-sm tabular-nums text-muted-foreground">
                ${tier.from / 1000}K
              </span>
            </div>
          ))}
        </div>

        <div className="mt-12 grid gap-10 sm:grid-cols-2 sm:gap-6">
          {READINGS.map((reading) => (
            <div key={reading.side}>
              <h3 className="text-muted-foreground">{reading.side}</h3>
              <p className="mt-2 text-4xl tracking-[-0.02em] tabular-nums">
                {reading.figure}
              </p>
              <p className="mt-2 max-w-sm text-lg leading-7">{reading.text}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
