"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/shared/forms/confirm-dialog"
import { ReadOnlyGuard } from "@/components/shared/auth/can"
import { useToastMutation } from "@/hooks/use-toast-mutation"
import { withdrawChangeProposal } from "@/lib/actions/change-proposals"
import { queryKeys } from "@/lib/query-keys"

interface WithdrawProposalButtonProps {
  proposalId: string
  contractId: string
}

export function WithdrawProposalButton({
  proposalId,
  contractId,
}: WithdrawProposalButtonProps) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const withdraw = useToastMutation((id: string) => withdrawChangeProposal(id), {
    invalidate: [
      queryKeys.changeProposals.byContract(contractId),
      queryKeys.vendorContracts.detail(contractId),
    ],
    success: "Change proposal withdrawn",
    error: "Could not withdraw the change proposal.",
    onSuccess: () => {
      setOpen(false)
      router.refresh()
    },
  })

  return (
    <ReadOnlyGuard>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        disabled={withdraw.isPending}
      >
        <Undo2 className="h-4 w-4" />
        Withdraw
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Withdraw this change proposal?"
        description="The facility will no longer be able to review it. To propose the change again, submit a new proposal."
        onConfirm={() => withdraw.mutate(proposalId)}
        isLoading={withdraw.isPending}
        variant="destructive"
      />
    </ReadOnlyGuard>
  )
}
