const SHARES = [
  { category: "Joint replacement", share: 38, sales: "$642,300" },
  { category: "Sports medicine", share: 21, sales: "$212,400" },
  { category: "Trauma", share: 11, sales: "$96,500" },
]

const FEATURES = [
  {
    title: "Submits contracts for approval",
    text: "Enter terms, tiers and price files once. The facility approves them or asks for changes.",
  },
  {
    title: "Scores a proposal",
    text: "Build an offer for a facility and see its deal score before you offer it.",
  },
  {
    title: "Shows sales lost off contract",
    text: "Reports list purchases of your products made off contract, out of period or off price.",
  },
  {
    title: "Warns before renewals",
    text: "Contracts ending in the next 30, 60 and 90 days are listed across all your facilities.",
  },
]

export function VendorSection() {
  return (
    <section
      id="vendors"
      className="dark scroll-mt-16 bg-[oklch(0.2_0.014_248)] text-foreground"
    >
      <div className="mx-auto w-full max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
        <div className="grid gap-5 lg:grid-cols-12 lg:items-end">
          <h2 className="text-4xl font-normal leading-[1.05] tracking-[-0.03em] text-balance md:text-5xl lg:col-span-6">
            Vendors see sales, share and renewals by facility
          </h2>
          <p className="max-w-md text-lg leading-7 text-muted-foreground lg:col-span-6">
            Your share of what each facility buys in your categories, next to
            the contracts behind it.
          </p>
        </div>

        <dl className="mt-14 lg:mt-20">
          {SHARES.map((row, index) => (
            <div
              key={row.category}
              className="grid grid-cols-[1fr_auto] items-end gap-x-6 gap-y-3 border-t py-5 lg:grid-cols-[14rem_1fr_7rem] lg:items-center"
            >
              <dt>
                <span className="block text-lg">{row.category}</span>
                <span className="text-sm tabular-nums text-muted-foreground">
                  {row.sales} in sales
                </span>
              </dt>
              <dd className="text-4xl tracking-[-0.02em] tabular-nums lg:order-last lg:text-right lg:text-5xl">
                {row.share}%
              </dd>
              <dd
                className="col-span-2 h-6 bg-foreground/10 lg:col-span-1 lg:h-10"
                aria-hidden="true"
              >
                <span
                  className={
                    index === 0
                      ? "block h-full bg-primary"
                      : "block h-full bg-(--chart-neutral)"
                  }
                  style={{ width: `${row.share}%` }}
                />
              </dd>
            </div>
          ))}
        </dl>

        <dl className="mt-10 grid gap-8 sm:grid-cols-2 lg:mt-14 lg:grid-cols-4 lg:gap-6">
          {FEATURES.map((feature) => (
            <div key={feature.title}>
              <dt className="text-lg font-medium">{feature.title}</dt>
              <dd className="mt-2 text-muted-foreground">{feature.text}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
}
