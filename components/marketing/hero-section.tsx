import Link from "next/link"
import { Button } from "@/components/ui/button"
import { TierLadderPreview } from "@/components/marketing/tier-ladder-preview"

export function HeroSection() {
  return (
    <section className="mx-auto grid w-full max-w-7xl items-center gap-12 px-4 py-12 sm:px-6 md:py-16 lg:min-h-[calc(100svh-4rem)] lg:grid-cols-[5fr_6fr] lg:gap-16 lg:py-12">
      <div className="animate-fade-in-up">
        <h1 className="text-4xl font-medium leading-[1.06] tracking-[-0.02em] text-balance sm:text-5xl xl:text-6xl">
          Know every rebate your vendor contracts owe you
        </h1>
        <p className="mt-6 max-w-xl text-lg leading-7 text-muted-foreground text-pretty">
          TYDEi reads the terms from your contracts, tracks purchases against
          each rebate tier, and works out what every surgical case earned.
          Vendors keep their own terms up to date in a separate portal.
        </p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <Button asChild className="h-11 px-5 text-base">
            <Link href="/dashboard">Facility portal</Link>
          </Button>
          <Button asChild variant="outline" className="h-11 px-5 text-base">
            <Link href="/vendor/dashboard">Vendor portal</Link>
          </Button>
        </div>
      </div>
      <div className="min-w-0 animate-fade-in-up [animation-delay:60ms]">
        <TierLadderPreview />
      </div>
    </section>
  )
}
