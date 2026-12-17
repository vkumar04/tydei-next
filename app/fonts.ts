import { Inter, Geist_Mono } from "next/font/google"

export const sans = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
})

export const mono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
})
