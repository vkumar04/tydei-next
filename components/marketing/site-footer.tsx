import Link from "next/link"
import { BrandMark } from "@/components/shared/brand-mark"

export function SiteFooter() {
  return (
    <footer className="border-t">
      <div className="mx-auto w-full max-w-7xl px-4 py-12 sm:px-6">
        <div className="flex flex-col items-center justify-between gap-6 md:flex-row">
          <BrandMark />
          <div className="flex items-center gap-6 text-sm text-muted-foreground">
            <Link href="/privacy" className="hover:text-foreground transition-colors">
              Privacy
            </Link>
            <Link href="/terms" className="hover:text-foreground transition-colors">
              Terms
            </Link>
            <Link href="/contact" className="hover:text-foreground transition-colors">
              Contact
            </Link>
          </div>
        </div>
        <p className="mt-8 text-center text-sm text-muted-foreground md:text-left">
          Implant photograph: NASA, via the U.S. National Archives
        </p>
      </div>
    </footer>
  )
}
