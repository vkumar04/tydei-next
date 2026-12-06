import { Suspense } from "react"
import { notFound } from "next/navigation"

import { requireFacility } from "@/lib/actions/auth"
import { getAlert } from "@/lib/actions/alerts"
import { AlertDetailClient } from "@/components/shared/alerts/alert-detail-client"

import AlertDetailLoading from "./loading"

interface AlertDetailPageProps {
  params: Promise<{ id: string }>
}

export default async function AlertDetailPage({
  params,
}: AlertDetailPageProps) {
  await requireFacility()
  const { id } = await params
  if (!(await getAlert(id))) notFound()

  return (
    <Suspense fallback={<AlertDetailLoading />}>
      <AlertDetailClient alertId={id} />
    </Suspense>
  )
}
