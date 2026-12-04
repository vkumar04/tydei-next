import { Button, Section, Text } from "@react-email/components"

import { appUrl } from "@/lib/site-url"
import {
  classifyExpirationSeverity,
  type ExpirationSeverity,
} from "@/lib/contracts/lifecycle-status"

import {
  Layout,
  MetaRow,
  SeverityBadge,
  button,
  heading,
  paragraph,
} from "./_components/layout"

export interface RenewalReminderProps {
  contractName: string
  vendorName?: string | null
  facilityName?: string | null
  expirationDate: string
  contractId: string
  contractPath?: string
  daysLeft: number
}

export function urgencyFor(daysLeft: number): ExpirationSeverity {
  return classifyExpirationSeverity(daysLeft)
}

export function subject({ contractName, daysLeft }: RenewalReminderProps): string {
  return `[TYDEi] Contract "${contractName}" expires in ${daysLeft} days`
}

export default function RenewalReminder({
  contractName = "Contract",
  vendorName = null,
  facilityName = null,
  expirationDate = "",
  contractId = "",
  contractPath,
  daysLeft = 30,
}: RenewalReminderProps) {
  return (
    <Layout
      title="Renewal Reminder"
      preview={`${contractName} expires in ${daysLeft} days`}
    >
      <Text style={heading}>Contract expiring in {daysLeft} days</Text>

      <Section style={{ marginBottom: "16px" }}>
        <SeverityBadge severity={urgencyFor(daysLeft)} />
      </Section>

      <MetaRow label="Contract" value={contractName} />
      {vendorName ? <MetaRow label="Vendor" value={vendorName} /> : null}
      {facilityName ? <MetaRow label="Facility" value={facilityName} /> : null}
      <MetaRow label="Expires" value={expirationDate} />

      <Text style={{ ...paragraph, marginTop: "16px" }}>
        Review this contract and take action before it expires. Consider renewal
        terms, renegotiation, or sourcing alternatives.
      </Text>

      <Button href={`${appUrl}${contractPath ?? `/dashboard/contracts/${contractId}`}`} style={button}>
        Review contract
      </Button>
    </Layout>
  )
}
