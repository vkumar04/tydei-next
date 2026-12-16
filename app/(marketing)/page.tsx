import { HeroSection } from "@/components/marketing/hero-section"
import { SharedContractSection } from "@/components/marketing/shared-contract-section"
import { FacilitySection } from "@/components/marketing/facility-section"
import { VendorSection } from "@/components/marketing/vendor-section"
import { AccessSection } from "@/components/marketing/access-section"
import { ClosingSection } from "@/components/marketing/closing-section"
import { siteUrl } from "@/lib/site-url"

const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${siteUrl}/#organization`,
      name: "TYDEi",
      url: siteUrl,
      logo: `${siteUrl}/icon`,
      description:
        "Healthcare contract, rebate, and case-costing intelligence platform.",
    },
    {
      "@type": "SoftwareApplication",
      name: "TYDEi Platform",
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web",
      url: siteUrl,
      publisher: { "@id": `${siteUrl}/#organization` },
      description:
        "The contract, rebate, and case-costing intelligence platform for healthcare supply chains. Automate rebate tracking, see true per-case margins, extract contract terms with AI, and let vendors manage their own data.",
      offers: { "@type": "Offer", category: "SaaS" },
    },
  ],
}

export default function LandingPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <HeroSection />
      <SharedContractSection />
      <FacilitySection />
      <VendorSection />
      <AccessSection />
      <ClosingSection />
    </>
  )
}
