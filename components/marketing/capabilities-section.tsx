const capabilities = [
  {
    title: "Surgeon scorecards",
    description:
      "Payor mix, BMI, age, spend and OR time scored for each surgeon",
  },
  {
    title: "True margin analysis",
    description:
      "Case margin after supply cost, with the rebate each case helped earn",
  },
  {
    title: "Purchase compliance",
    description:
      "Off-contract purchases and price differences flagged for review",
  },
]

const caseLines = [
  { label: "Payor reimbursement", value: "$14,200" },
  { label: "Implants and supplies", value: "−$6,380" },
  { label: "Rebate share at 3%", value: "+$191" },
]

export function CapabilitiesSection() {
  return (
    <section id="capabilities" className="border-y bg-card">
      <div className="mx-auto grid w-full max-w-7xl items-center gap-12 px-4 py-20 sm:px-6 lg:grid-cols-[5fr_4fr] lg:gap-20">
        <div>
          <h2 className="text-3xl font-medium tracking-tight text-balance md:text-4xl">
            See what each case earned after supplies and rebates
          </h2>
          <p className="mt-4 max-w-xl text-lg leading-7 text-muted-foreground">
            Contract prices, payor rates and rebates meet at the case, so a
            margin can be checked line by line.
          </p>
          <dl className="mt-8 max-w-xl">
            {capabilities.map((item) => (
              <div key={item.title} className="border-t py-4">
                <dt className="font-medium">{item.title}</dt>
                <dd className="mt-1 text-muted-foreground">{item.description}</dd>
              </div>
            ))}
          </dl>
        </div>

        <figure className="rounded-2xl border bg-background p-5 sm:p-8">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="font-medium">Total knee replacement</p>
              <p className="text-sm text-muted-foreground">CPT 27447</p>
            </div>
            <p className="shrink-0 text-sm text-muted-foreground">Sample data</p>
          </div>
          <dl className="mt-6">
            {caseLines.map((line) => (
              <div key={line.label} className="flex justify-between gap-4 border-t py-3">
                <dt className="text-muted-foreground">{line.label}</dt>
                <dd className="tabular-nums">{line.value}</dd>
              </div>
            ))}
            <div className="flex items-baseline justify-between gap-4 border-t border-foreground/40 pt-4">
              <dt className="font-medium">Case margin</dt>
              <dd className="text-3xl font-semibold tabular-nums">$8,011</dd>
            </div>
          </dl>
          <figcaption className="mt-2 text-right text-sm text-muted-foreground">
            56.4% of reimbursement, before staff and overhead
          </figcaption>
        </figure>
      </div>
    </section>
  )
}
