"use client"

import { useState } from "react"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Gauge, Landmark, Scale } from "lucide-react"

import { ProspectiveHero } from "@/components/vendor/prospective/prospective-hero"
import { useVendorProposals } from "@/hooks/use-prospective"
import { useDividendProposals } from "@/hooks/use-dividend"

import { ProposalCards } from "./sections/ProposalCards"
import { ProposalStepper } from "./sections/ProposalStepper"
import { BenchmarksSection } from "./sections/BenchmarksSection"
import { DividendImpactSection } from "./sections/DividendImpactSection"
import { type OppEngineHandoff } from "./sections/OpportunityEngineSection"

interface VendorProspectiveClientProps {
  vendorId: string
  facilities: { id: string; name: string }[]
}

export function VendorProspectiveClient({ vendorId, facilities }: VendorProspectiveClientProps) {
  const { data: proposals, isLoading } = useVendorProposals(vendorId)
  const [activeTab, setActiveTab] = useState("opportunities")
  const [oppHandoff, setOppHandoff] = useState<OppEngineHandoff | null>(null)
  const [preselectedProposalId, setPreselectedProposalId] = useState<string | null>(null)
  const [editingProposalId, setEditingProposalId] = useState<string | null>(null)
  const [showBuilder, setShowBuilder] = useState(false)
  const [builderSessionId, setBuilderSessionId] = useState(0)
  const [dcfProposalToOpen, setDcfProposalToOpen] = useState<string | null>(null)

  const openSavedProposal = (proposalId: string) => {
    setEditingProposalId(proposalId)
    setPreselectedProposalId(proposalId)
    setOppHandoff(null)
    setShowBuilder(true)
    setActiveTab("proposals")
  }

  const { data: dividendProposals = [] } = useDividendProposals(vendorId)

  const openSavedDcfProposal = (proposalId: string) => {
    setDcfProposalToOpen(proposalId)
    setActiveTab("dividend")
  }

  const totalProposals = proposals?.length ?? 0
  const totalProjectedSpend =
    proposals?.reduce((s, p) => s + (p.projectedSpend ?? p.totalProposedCost), 0) ?? 0

  return (
    <div className="space-y-6">
      <ProspectiveHero
        proposals={proposals ?? []}
        totalProposals={totalProposals}
        totalProjectedSpend={totalProjectedSpend}
      />

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="opportunities">Opportunities</TabsTrigger>
          <TabsTrigger value="proposals" className="gap-2">
            <Gauge className="h-4 w-4" />
            Proposals
          </TabsTrigger>
          <TabsTrigger value="benchmarks" className="gap-2">
            <Scale className="h-4 w-4" />
            Benchmarks
          </TabsTrigger>
          <TabsTrigger value="dividend" className="gap-2">
            <Landmark className="h-4 w-4" />
            Dividend / DCF
          </TabsTrigger>
        </TabsList>

        <TabsContent value="opportunities" className="mt-4 space-y-4">
          <ProposalCards
            proposals={proposals ?? []}
            isLoading={isLoading}
            onNewProposal={() => {
              setEditingProposalId(null)
              setPreselectedProposalId(null)
              setOppHandoff(null)
              setBuilderSessionId((n) => n + 1)
              setShowBuilder(true)
              setActiveTab("proposals")
            }}
            onEditProposal={openSavedProposal}
            dividendProposals={dividendProposals}
            onOpenDividendProposal={openSavedDcfProposal}
            onAnalyzeInOpportunityEngine={(deal) => {
              setPreselectedProposalId(null)
              setOppHandoff(deal)
              setActiveTab("proposals")
            }}
          />
        </TabsContent>

        <TabsContent
          value="proposals"
          forceMount
          className="mt-4 space-y-4 data-[state=inactive]:hidden"
        >
          <ProposalStepper
            vendorId={vendorId}
            facilities={facilities}
            proposals={proposals ?? []}
            initialDeal={oppHandoff}
            preselectedProposalId={preselectedProposalId}
            editingProposalId={editingProposalId}
            builderSessionId={builderSessionId}
            showBuilderInitially={showBuilder}
            onBuilderClosed={() => {
              setShowBuilder(false)
              setEditingProposalId(null)
            }}
            onProposalCreated={(p) => {
              setOppHandoff(null)
              setPreselectedProposalId(p.id)
            }}
          />
        </TabsContent>

        <TabsContent value="benchmarks" className="mt-4 space-y-4">
          <BenchmarksSection vendorId={vendorId} />
        </TabsContent>

        <TabsContent
          value="dividend"
          forceMount
          className="mt-4 space-y-4 data-[state=inactive]:hidden"
        >
          <DividendImpactSection
            vendorId={vendorId}
            facilities={facilities}
            openProposalId={dcfProposalToOpen}
            onProposalOpened={() => setDcfProposalToOpen(null)}
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}
