"use client"

import { clientErrorMessage } from "@/lib/action-result"
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Textarea } from "@/components/ui/textarea"

import {
  getPendingProposalsForContract,
  approveContractChangeProposal,
  rejectContractChangeProposal,
  requestProposalRevision,
} from "@/lib/actions/contracts/proposals"
import { CounterProposeDialog } from "@/components/contracts/counter-propose-dialog"
import { queryKeys } from "@/lib/query-keys"
import { proposalChangeRows, proposedTermRows } from "@/lib/contracts/proposal-display"
import { ReadOnlyGuard } from "@/components/shared/auth/can"
import type { ProposalDecisionResult } from "@/lib/contracts/proposal-decision-result"

type ProposalRow = Awaited<
  ReturnType<typeof getPendingProposalsForContract>
>[number]

interface NotesMutationInput {
  id: string
  notes: string
}

interface ContractChangeProposalsCardProps {
  contractId: string
}

export function ContractChangeProposalsCard({
  contractId,
}: ContractChangeProposalsCardProps) {
  const qc = useQueryClient()
  const { data: proposals } = useQuery({
    queryKey: queryKeys.contracts.proposals(contractId),
    queryFn: () => getPendingProposalsForContract(contractId),
  })

  const invalidate = () =>
    qc.invalidateQueries({
      queryKey: queryKeys.contracts.proposals(contractId),
    })

  const settle = (result: ProposalDecisionResult) => {
    if (!result.ok) {
      invalidate()
      throw new Error(result.error)
    }
  }

  const approve = useMutation({
    mutationFn: async (id: string) => settle(await approveContractChangeProposal(id)),
    onSuccess: () => {
      toast.success("Proposal approved")
      invalidate()
    },
    onError: (err: unknown) => {
      toast.error(clientErrorMessage(err, "Approval failed"))
    },
  })

  const reject = useMutation({
    mutationFn: async ({ id, notes }: NotesMutationInput) =>
      settle(await rejectContractChangeProposal(id, notes)),
    onSuccess: () => {
      toast.success("Proposal rejected")
      invalidate()
    },
    onError: (err: unknown) => {
      toast.error(clientErrorMessage(err, "Rejection failed"))
    },
  })

  const revise = useMutation({
    mutationFn: async ({ id, notes }: NotesMutationInput) =>
      settle(await requestProposalRevision(id, notes)),
    onSuccess: () => {
      toast.success("Revision requested")
      invalidate()
    },
    onError: (err: unknown) => {
      toast.error(clientErrorMessage(err, "Request failed"))
    },
  })

  const [notes, setNotes] = useState<Record<string, string>>({})
  const [counterProposalId, setCounterProposalId] = useState<string | null>(
    null,
  )

  if (!proposals || proposals.length === 0) return null

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Pending Vendor Proposals
          <Badge>{proposals.length}</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {proposals.map((p: ProposalRow) => {
          const changeRows = proposalChangeRows(p.changes)
          const termRows = proposedTermRows(p.proposedTerms)
          const currentNote = notes[p.id] ?? ""
          return (
            <div key={p.id} className="space-y-2 rounded-md border p-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium">
                  {p.vendorName ?? "Vendor"} proposed
                  <span className="ml-2 text-xs font-normal text-muted-foreground capitalize">
                    {String(p.proposalType).replace(/_/g, " ")}
                  </span>
                </p>
                <span className="text-xs text-muted-foreground">
                  {new Date(p.submittedAt).toLocaleDateString()}
                </span>
              </div>
              {p.vendorMessage ? (
                <p className="text-xs text-muted-foreground whitespace-pre-wrap">
                  {p.vendorMessage}
                </p>
              ) : null}
              {changeRows.length > 0 ? (
                <div className="max-h-60 overflow-auto rounded-md border">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/50 text-muted-foreground">
                      <tr>
                        <th scope="col" className="px-2 py-1 text-left font-medium">Field</th>
                        <th scope="col" className="px-2 py-1 text-left font-medium">Current</th>
                        <th scope="col" className="px-2 py-1 text-left font-medium">Proposed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {changeRows.map((row) => (
                        <tr key={row.key} className="border-t">
                          <td className="px-2 py-1 font-medium">{row.label}</td>
                          <td className="px-2 py-1 text-muted-foreground">{row.current}</td>
                          <td className="px-2 py-1">{row.proposed}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
              {termRows.length > 0 ? (
                <dl className="space-y-1 rounded-md border p-2 text-xs">
                  {termRows.map((row) => (
                    <div key={row.key} className="flex gap-2">
                      <dt className="shrink-0 font-medium">{row.label}</dt>
                      <dd className="text-muted-foreground">{row.value}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
              {changeRows.length === 0 && termRows.length === 0 ? (
                <p className="text-xs text-muted-foreground">No field changes were included.</p>
              ) : null}
              <ReadOnlyGuard title="Read-only access can't review change proposals">
                <Textarea
                  placeholder="Notes (required for reject / revision)"
                  value={currentNote}
                  onChange={(e) =>
                    setNotes({ ...notes, [p.id]: e.target.value })
                  }
                  rows={2}
                />
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={() => approve.mutate(p.id)}
                    disabled={approve.isPending}
                  >
                    Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      revise.mutate({ id: p.id, notes: currentNote })
                    }
                    disabled={revise.isPending || currentNote.trim().length === 0}
                  >
                    Request revision
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      reject.mutate({ id: p.id, notes: currentNote })
                    }
                    disabled={reject.isPending || currentNote.trim().length === 0}
                  >
                    Reject
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setCounterProposalId(p.id)}
                  >
                    Counter-Propose
                  </Button>
                </div>
              </ReadOnlyGuard>
            </div>
          )
        })}
      </CardContent>
      <CounterProposeDialog
        open={counterProposalId !== null}
        onOpenChange={(next) => {
          if (!next) setCounterProposalId(null)
        }}
        proposalId={counterProposalId}
        contractId={contractId}
      />
    </Card>
  )
}
