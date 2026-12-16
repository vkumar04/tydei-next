const features = [
  {
    title: "Contract management",
    description:
      "Usage, capital, service and tie-in contracts with multi-tier rebate structures",
    features: [
      "Spend, volume and price reduction rebates",
      "Market share and carve-out tracking",
      "Grouped and multi-facility contracts",
    ],
  },
  {
    title: "Rebate calculations",
    description:
      "Automated tier calculations with baseline logic and spend ranges",
    features: [
      "Percent of spend, fixed and per-use rebates",
      "Monthly, quarterly and annual periods",
      "Earned and collected tracking",
    ],
  },
  {
    title: "Document extraction",
    description:
      "AI reads terms, tiers and pricing from your PDFs and spreadsheets, and you review the result",
    features: [
      "Contract and amendment PDF parsing",
      "Payor-contract CPT rate extraction",
      "Column mapping for COG and pricing files",
    ],
  },
  {
    title: "Case costing and margins",
    description:
      "True per-case margin from supply cost, payor reimbursement, and rebate contribution",
    features: [
      "CPT and payor reimbursement rate cards",
      "Surgeon × vendor spend and compliance",
      "On- vs off-contract supply tracking",
    ],
  },
  {
    title: "Rebate optimizer",
    description:
      "Model tier and rebate scenarios to find the best structure before you commit",
    features: [
      "What-if tier and threshold scenarios",
      "Projected earnings by structure",
      "Market-share modeling",
    ],
  },
  {
    title: "Prospective analysis",
    description:
      "Evaluate a proposed contract before signing, with terms, pricing and lookback together",
    features: [
      "Proposal and price-file analysis",
      "Historical lookback comparison",
      "Vendor proposal builder",
    ],
  },
  {
    title: "Analytics and reports",
    description:
      "Contract and spend dashboards, with reports you can export as PDF",
    features: [
      "Contract performance by type",
      "Spend by vendor and category analysis",
      "PDF reports",
    ],
  },
  {
    title: "Alerts",
    description:
      "Notifications for off-contract purchases and price discrepancies",
    features: [
      "Off-contract PO detection",
      "Price discrepancy and invoice variance",
      "Contract expiration and renewal reminders",
    ],
  },
  {
    title: "Two portals",
    description:
      "Separate views for facilities and vendors with appropriate data filtering",
    features: [
      "Facility: full COG and pricing access",
      "Vendor: filtered market-share view",
      "Role-based contract entry",
    ],
  },
]

export function FeaturesGrid() {
  return (
    <section id="features" className="mx-auto w-full max-w-7xl px-4 py-20 sm:px-6">
      <div className="max-w-2xl">
        <h2 className="text-3xl font-medium tracking-tight text-balance md:text-4xl">
          From contract terms to case margins
        </h2>
        <p className="mt-4 text-lg leading-7 text-muted-foreground">
          The same record runs from the signed contract, through purchases and
          rebates, to the cost of each case.
        </p>
      </div>
      <dl className="mt-12 border-b">
        {features.map((feature) => (
          <div
            key={feature.title}
            className="grid gap-x-8 gap-y-2 border-t py-6 md:grid-cols-[1fr_1.4fr] lg:grid-cols-[1fr_1.4fr_1.4fr]"
          >
            <dt className="text-lg font-medium">{feature.title}</dt>
            <dd className="text-muted-foreground">{feature.description}</dd>
            <dd className="text-sm md:col-start-2 lg:col-start-3">
              <ul className="space-y-1.5">
                {feature.features.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
