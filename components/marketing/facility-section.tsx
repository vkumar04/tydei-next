const CASE_LINES = [
  { label: "Payor reimbursement", value: "$14,200" },
  { label: "Implants and supplies", value: "−$6,380" },
  { label: "Rebate share at 3%", value: "+$191" },
]

const FEATURES = [
  {
    title: "Finds prices above contract",
    text: "Purchases and invoice lines are compared with the contract price, and off-contract buying is flagged.",
  },
  {
    title: "Tracks rebates to collection",
    text: "Earned, collected and outstanding amounts are kept for every contract, with the calculation behind each one.",
  },
  {
    title: "Costs every case",
    text: "Supply cost, payor rate and rebate share meet on the case, then roll up by surgeon.",
  },
  {
    title: "Tests a deal before signing",
    text: "Upload a proposal and compare its prices and tiers with what you bought before.",
  },
]

export function FacilitySection() {
  return (
    <section id="facilities" className="scroll-mt-16">
      <div className="mx-auto w-full max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
        <h2 className="max-w-3xl text-4xl font-normal leading-[1.05] tracking-[-0.03em] text-balance md:text-5xl">
          Facilities see rebates owed and case margins
        </h2>

        <div className="mt-12 grid gap-12 lg:mt-16 lg:grid-cols-2 lg:gap-6">
          <dl className="grid content-between gap-8 lg:max-w-md">
            {FEATURES.map((feature) => (
              <div key={feature.title}>
                <dt className="text-xl font-medium">{feature.title}</dt>
                <dd className="mt-1.5 leading-7 text-muted-foreground">
                  {feature.text}
                </dd>
              </div>
            ))}
          </dl>

          <div className="grid gap-4">
            <div className="rounded-2xl border bg-card p-5 sm:p-8">
              <div className="flex items-baseline justify-between gap-4">
                <h3 className="text-lg font-medium">Total knee replacement</h3>
                <p className="text-sm text-muted-foreground">CPT 27447</p>
              </div>
              <dl className="mt-5">
                {CASE_LINES.map((line) => (
                  <div
                    key={line.label}
                    className="flex justify-between gap-4 border-t py-3"
                  >
                    <dt className="text-muted-foreground">{line.label}</dt>
                    <dd className="tabular-nums">{line.value}</dd>
                  </div>
                ))}
                <div className="flex items-baseline justify-between gap-4 border-t border-foreground/40 pt-4">
                  <dt className="font-medium">Case margin</dt>
                  <dd className="text-4xl tracking-[-0.02em] tabular-nums">
                    $8,011
                  </dd>
                </div>
              </dl>
              <p className="mt-2 text-right text-sm text-muted-foreground">
                56.4% of reimbursement, before staff and overhead
              </p>
            </div>

            <div className="rounded-2xl border bg-card p-5 sm:p-8">
              <div className="flex items-baseline justify-between gap-4">
                <h3 className="text-lg font-medium">Femoral component</h3>
                <p className="text-sm text-destructive dark:text-red-400">Above contract</p>
              </div>
              <dl className="mt-5 grid grid-cols-3 gap-4">
                <div>
                  <dt className="text-sm text-muted-foreground">Contract</dt>
                  <dd className="mt-1 text-xl tabular-nums">$4,150</dd>
                </div>
                <div>
                  <dt className="text-sm text-muted-foreground">Invoiced</dt>
                  <dd className="mt-1 text-xl tabular-nums">$4,390</dd>
                </div>
                <div>
                  <dt className="text-sm text-muted-foreground">Difference</dt>
                  <dd className="mt-1 text-xl tabular-nums text-destructive dark:text-red-400">
                    +$240
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
