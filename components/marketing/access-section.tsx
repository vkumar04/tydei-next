const ROWS = [
  {
    item: "Contract terms and tiers",
    facility: "Every contract it holds",
    vendor: "Its own contracts",
  },
  {
    item: "Prices",
    facility: "All contract prices",
    vendor: "Its own prices",
  },
  {
    item: "Purchases",
    facility: "Every vendor",
    vendor: "Its own sales",
  },
  {
    item: "Competing vendors",
    facility: "Spend by vendor",
    vendor: "One combined total, no names",
  },
  {
    item: "Case costs and payor rates",
    facility: "Every case",
    vendor: "Not shown",
  },
]

const STEPS = [
  {
    title: "Add the contract",
    text: "A vendor submits it, or the facility uploads the PDF. AI reads the terms and prices for a person to check.",
  },
  {
    title: "Approve the terms",
    text: "A vendor's submission stays pending until the facility approves it.",
  },
  {
    title: "Follow it together",
    text: "Purchases count toward the tiers, and both portals warn before the contract ends.",
  },
]

export function AccessSection() {
  return (
    <section id="access" className="scroll-mt-16 bg-card">
      <div className="mx-auto w-full max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
        <h2 className="max-w-3xl text-4xl font-normal leading-[1.05] tracking-[-0.03em] text-balance md:text-5xl">
          Each portal shows only its own side
        </h2>

        <table className="mt-12 w-full text-left">
          <thead className="hidden sm:table-header-group">
            <tr>
              <th scope="col" className="w-1/3 pb-4 font-normal text-muted-foreground">
                In the contract record
              </th>
              <th scope="col" className="w-1/3 pb-4 text-xl font-medium">
                Facility
              </th>
              <th scope="col" className="w-1/3 pb-4 text-xl font-medium">
                Vendor
              </th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map((row) => (
              <tr
                key={row.item}
                className="grid grid-cols-2 gap-x-4 gap-y-2 border-t py-4 sm:table-row sm:py-0"
              >
                <th
                  scope="row"
                  className="col-span-2 font-medium sm:py-4 sm:pr-6 sm:font-normal sm:text-muted-foreground"
                >
                  {row.item}
                </th>
                <td className="sm:py-4 sm:pr-6">
                  <span className="block text-sm text-muted-foreground sm:hidden">
                    Facility
                  </span>
                  {row.facility}
                </td>
                <td className="sm:py-4">
                  <span className="block text-sm text-muted-foreground sm:hidden">
                    Vendor
                  </span>
                  {row.vendor}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <h3 className="mt-20 text-2xl tracking-[-0.02em] md:text-3xl">
          How a contract goes live
        </h3>
        <ol className="mt-8 grid gap-8 md:grid-cols-3 md:gap-6">
          {STEPS.map((step, index) => (
            <li key={step.title} className="flex gap-4">
              <span className="text-xl tabular-nums text-primary" aria-hidden="true">
                {index + 1}
              </span>
              <div>
                <h4 className="text-xl font-medium">{step.title}</h4>
                <p className="mt-1.5 max-w-xs text-muted-foreground">{step.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
