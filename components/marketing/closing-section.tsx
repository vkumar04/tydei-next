import Link from "next/link"
import { Button } from "@/components/ui/button"

export function ClosingSection() {
  return (
    <section className="bg-primary text-primary-foreground">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-12 px-4 py-20 sm:px-6 lg:py-24">
        <h2 className="max-w-5xl text-5xl font-normal leading-none tracking-[-0.035em] text-balance md:text-7xl">
          Put your next contract in front of both sides
        </h2>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button
            asChild
            className="h-12 bg-primary-foreground px-6 text-base text-primary hover:bg-primary-foreground/90"
          >
            <Link href="/contact?for=facility">Request facility access</Link>
          </Button>
          <Button
            asChild
            className="h-12 bg-[oklch(0.2_0.014_248)] px-6 text-base text-primary-foreground hover:bg-[oklch(0.28_0.014_248)]"
          >
            <Link href="/contact?for=vendor">Request vendor access</Link>
          </Button>
        </div>
      </div>
    </section>
  )
}
