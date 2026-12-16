import Link from "next/link"
import { Button } from "@/components/ui/button"

export function HeroSection() {
  return (
    <section>
      <div className="mx-auto flex min-h-[min(calc(100svh-4rem),52rem)] w-full max-w-7xl flex-col justify-end gap-10 px-4 pt-16 pb-10 sm:px-6 lg:gap-16 lg:pb-16">
        <h1 className="animate-fade-in-up text-[2.75rem] font-normal leading-[0.98] tracking-[-0.045em] text-balance sm:text-7xl lg:text-[min(8.2vw,7.25rem)]">
          Contract software for surgical facilities and device vendors
        </h1>
        <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
          <p className="max-w-md text-lg leading-7 text-muted-foreground text-pretty">
            Prices, rebate tiers and renewals sit in one shared contract. Each
            side works from its own portal, with its own numbers.
          </p>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button asChild className="h-12 px-6 text-base">
              <Link href="/contact?for=facility">Request facility access</Link>
            </Button>
            <Button asChild variant="outline" className="h-12 px-6 text-base">
              <Link href="/contact?for=vendor">Request vendor access</Link>
            </Button>
          </div>
        </div>
      </div>
    </section>
  )
}
