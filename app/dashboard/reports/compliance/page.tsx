import { requireFacility } from "@/lib/actions/auth"
import { ComplianceReportClient } from "@/components/facility/reports/compliance-report-client"

export default async function ComplianceReportPage() {
  const { facility } = await requireFacility()
  return <ComplianceReportClient facilityId={facility.id} />
}
