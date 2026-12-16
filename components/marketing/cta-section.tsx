import Link from "next/link"
import { Button } from "@/components/ui/button"

export function CtaSection() {
  return (
    <section className="mx-auto flex w-full max-w-7xl flex-col gap-8 px-4 py-20 sm:px-6 lg:flex-row lg:items-end lg:justify-between">
      <div className="max-w-2xl">
        <h2 className="text-3xl font-medium tracking-tight text-balance md:text-4xl">
          One contract, seen from both sides
        </h2>
        <p className="mt-4 text-lg leading-7 text-muted-foreground">
          Facilities and vendors work from the same terms, and each sees only
          what it should.
        </p>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row">
        <Button asChild className="h-11 px-5 text-base">
          <Link href="/dashboard">Facility portal</Link>
        </Button>
        <Button asChild variant="outline" className="h-11 px-5 text-base">
          <Link href="/vendor/dashboard">Vendor portal</Link>
        </Button>
      </div>
    </section>
  )
}
