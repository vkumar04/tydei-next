import Image from "next/image"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import kneeLeft from "@/components/marketing/images/knee-left.webp"
import kneeRight from "@/components/marketing/images/knee-right.webp"

const IMAGE_SIZES = "(min-width: 1280px) 1232px, 100vw"

export function HeroSection() {
  return (
    <section className="overflow-hidden bg-[oklch(0.9_0.006_240)] dark:bg-background">
      <div className="mx-auto flex w-full max-w-7xl flex-col px-4 pt-10 pb-10 sm:px-6 lg:min-h-[calc(100svh-4rem)] lg:justify-between lg:pt-12">
        <div className="grid gap-6 lg:grid-cols-12 lg:items-end">
          <h1 className="text-[2.5rem] font-normal leading-[1.02] tracking-[-0.035em] text-balance sm:text-6xl lg:col-span-8 xl:text-[4.25rem]">
            Contract software for surgical facilities and device vendors
          </h1>
          <p className="max-w-md text-lg leading-7 text-foreground/80 text-pretty lg:col-span-4 lg:pb-2">
            Prices, rebate tiers and renewals sit in one shared contract. Each
            side works from its own portal, with its own numbers.
          </p>
        </div>

        <div
          className="relative mx-auto mt-10 aspect-[2431/910] w-full max-w-[1120px] dark:brightness-115 lg:my-0 lg:max-h-[44svh]"
        >
          <Image
            src={kneeRight}
            alt=""
            fill
            preload
            sizes={IMAGE_SIZES}
            className="animate-join-right object-contain"
          />
          <Image
            src={kneeLeft}
            alt="Knee implant seen from the side, its two halves meeting at the joint"
            fill
            preload
            sizes={IMAGE_SIZES}
            className="animate-join-left object-contain"
          />
        </div>

        <div className="relative mt-10 grid gap-10 sm:grid-cols-12 sm:gap-6 lg:-mt-16">
          <div className="max-w-sm sm:col-span-5 lg:col-span-4">
            <h2 className="text-xl font-medium">For surgical facilities</h2>
            <p className="mt-2 text-foreground/80">
              Check what you paid, what you are owed and what each case earned.
            </p>
            <Button asChild className="mt-5 h-11 w-full px-5 text-base sm:w-auto">
              <Link href="/contact?for=facility">Request facility access</Link>
            </Button>
          </div>
          <div className="max-w-sm sm:col-span-5 sm:col-start-8 lg:col-span-4 lg:col-start-9">
            <h2 className="text-xl font-medium">For device vendors</h2>
            <p className="mt-2 text-foreground/80">
              Submit contracts, follow your sales and see your share at each
              facility.
            </p>
            <Button
              asChild
              className="mt-5 h-11 w-full bg-foreground px-5 text-base text-background hover:bg-foreground/85 sm:w-auto"
            >
              <Link href="/contact?for=vendor">Request vendor access</Link>
            </Button>
          </div>
        </div>
      </div>
    </section>
  )
}
