const steps = [
  {
    title: "Vendors enter their terms",
    description:
      "Each vendor adds its own contract terms, rebate tiers and pricing in its portal.",
    features: [
      "Contract terms and conditions",
      "Rebate tier structures",
      "Pricing and market share data",
    ],
  },
  {
    title: "Vendors track their progress",
    description:
      "Vendors see how they are performing at every facility they work with.",
    features: [
      "Spend and volume tracking",
      "Tier achievement status",
      "Market share compliance",
    ],
  },
  {
    title: "You approve what goes live",
    description:
      "Submitted contracts wait for your review, and every rebate figure can be traced back.",
    features: ["Approval workflows", "Calculation audit trails", "Discrepancy alerts"],
  },
]

export function ValueProps() {
  return (
    <section id="about" className="border-y bg-card">
      <div className="mx-auto w-full max-w-7xl px-4 py-20 sm:px-6">
        <div className="max-w-2xl">
          <h2 className="text-3xl font-medium tracking-tight text-balance md:text-4xl">
            Vendors keep the data current, you keep the say
          </h2>
          <p className="mt-4 text-lg leading-7 text-muted-foreground">
            Contract upkeep moves to the people who wrote the terms. Your team
            reviews changes instead of retyping them.
          </p>
        </div>
        <ol className="mt-12 grid gap-10 md:grid-cols-3 md:gap-8">
          {steps.map((step) => (
            <li key={step.title} className="border-t border-foreground/20 pt-6">
              <h3 className="text-lg font-medium">{step.title}</h3>
              <p className="mt-2 text-muted-foreground">{step.description}</p>
              <ul className="mt-5 space-y-2 text-sm">
                {step.features.map((feature) => (
                  <li key={feature}>{feature}</li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
