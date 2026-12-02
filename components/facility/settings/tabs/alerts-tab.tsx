"use client"

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { RenewalAlertSettingsForm } from "@/components/facility/renewals/renewal-alert-settings-form"

export function AlertsTab() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Contract Renewal Alerts</CardTitle>
        <CardDescription>
          Configure when and how you&apos;re reminded about expiring and
          renewing contracts.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <RenewalAlertSettingsForm />
      </CardContent>
    </Card>
  )
}
