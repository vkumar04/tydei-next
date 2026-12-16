"use client"

import Link from "next/link"
import { useState } from "react"
import { Menu, X, LayoutDashboard } from "lucide-react"
import { Button } from "@/components/ui/button"
import { BrandMark } from "@/components/shared/brand-mark"
import { ThemeToggle } from "@/components/shared/theme-toggle"
import { useSession } from "@/lib/auth"

const SECTIONS = [
  { href: "/#facilities", label: "For facilities" },
  { href: "/#vendors", label: "For vendors" },
  { href: "/#access", label: "Who sees what" },
]

export function SiteHeader() {
  const [mobileOpen, setMobileOpen] = useState(false)
  const { data: session } = useSession()
  const isLoggedIn = !!session?.user

  return (
    <header className="sticky top-0 z-50 border-b bg-background">
      <div className="mx-auto flex h-16 w-full max-w-7xl items-center justify-between px-4 sm:px-6">
        <Link
          href="/"
          aria-label="TYDEi home"
        >
          <BrandMark />
        </Link>

        <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
          {SECTIONS.map((section) => (
            <Button key={section.href} variant="ghost" size="sm" asChild>
              <Link href={section.href}>{section.label}</Link>
            </Button>
          ))}
        </nav>

        <div className="hidden items-center gap-2 md:flex">
          <ThemeToggle />
          {isLoggedIn ? (
            <Button size="sm" asChild>
              <Link href="/dashboard">
                <LayoutDashboard className="mr-2 size-4" />
                Dashboard
              </Link>
            </Button>
          ) : (
            <>
              <Button variant="ghost" size="sm" asChild>
                <Link href="/login">Sign in</Link>
              </Button>
              <Button size="sm" asChild>
                <Link href="/contact">Request access</Link>
              </Button>
            </>
          )}
        </div>

        <Button
          variant="ghost"
          size="icon"
          className="md:hidden"
          onClick={() => setMobileOpen(!mobileOpen)}
          aria-label={mobileOpen ? "Close menu" : "Open menu"}
          aria-expanded={mobileOpen}
        >
          {mobileOpen ? <X className="size-5" /> : <Menu className="size-5" />}
        </Button>
      </div>

      {mobileOpen && (
        <div className="border-t bg-background md:hidden">
          <div className="flex flex-col gap-2 px-4 py-4">
            <nav aria-label="Main" className="flex flex-col">
              {SECTIONS.map((section) => (
                <Link
                  key={section.href}
                  href={section.href}
                  onClick={() => setMobileOpen(false)}
                  className="flex h-11 items-center text-lg"
                >
                  {section.label}
                </Link>
              ))}
            </nav>
            <div className="flex items-center gap-2 pt-2">
              <ThemeToggle />
              {isLoggedIn ? (
                <Button size="sm" asChild className="flex-1">
                  <Link href="/dashboard">Dashboard</Link>
                </Button>
              ) : (
                <>
                  <Button variant="ghost" size="sm" asChild className="flex-1">
                    <Link href="/login">Sign in</Link>
                  </Button>
                  <Button size="sm" asChild className="flex-1">
                    <Link href="/contact">Request access</Link>
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </header>
  )
}
