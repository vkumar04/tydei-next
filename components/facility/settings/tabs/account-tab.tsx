import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import type { FacilityProfile } from "@/lib/actions/settings"
import type { FeatureFlagData } from "@/lib/actions/settings"

const FACILITY_TYPE_LABELS: Record<string, string> = {
  hospital: "Hospital",
  asc: "ASC",
  clinic: "Clinic",
  surgery_center: "Surgery Center",
}

export interface AccountTabProps {
  profileData: FacilityProfile | undefined
  flagsData: FeatureFlagData | undefined
  onUpdateFlags: (flags: Partial<FeatureFlagData>, message: string) => void
  onEditProfile: () => void
}

function addressLine(profile: FacilityProfile | undefined): string {
  if (!profile) return "—"
  const cityState = [profile.city, profile.state].filter(Boolean).join(", ")
  const parts = [profile.address, [cityState, profile.zip].filter(Boolean).join(" ")]
  const line = parts.filter((p) => p && p.trim() !== "").join(", ")
  return line || "—"
}

const FEATURE_TOGGLES: {
  key: "purchaseOrdersEnabled" | "aiAgentEnabled" | "caseCostingEnabled"
  label: string
  description: string
}[] = [
  {
    key: "purchaseOrdersEnabled",
    label: "Purchase Order Module",
    description: "Enable digital PO creation and tracking",
  },
  {
    key: "aiAgentEnabled",
    label: "AI Contract Parsing",
    description: "Use AI to extract contract terms from PDFs",
  },
  {
    key: "caseCostingEnabled",
    label: "Surgeon Scorecard",
    description: "Track surgeon performance and margins",
  },
]

export function AccountTab({
  profileData,
  flagsData,
  onUpdateFlags,
  onEditProfile,
}: AccountTabProps) {
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Organization</CardTitle>
          <CardDescription>Your organization and facility on record</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <dl className="grid gap-4 text-sm md:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Health system</dt>
              <dd className="font-medium">{profileData?.healthSystemName ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Facility</dt>
              <dd className="font-medium">{profileData?.name ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Facility type</dt>
              <dd className="font-medium">
                {profileData ? (FACILITY_TYPE_LABELS[profileData.type] ?? profileData.type) : "—"}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Address</dt>
              <dd className="font-medium">{addressLine(profileData)}</dd>
            </div>
          </dl>
          <Button variant="outline" size="sm" onClick={onEditProfile}>
            Edit facility profile
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Feature Modules</CardTitle>
          <CardDescription>Enable or disable optional features</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {flagsData
            ? FEATURE_TOGGLES.map((toggle, i) => (
                <div key={toggle.key}>
                  <div className="flex items-center justify-between py-3">
                    <div>
                      <p id={`feature-${toggle.key}-label`} className="font-medium">
                        {toggle.label}
                      </p>
                      <p
                        id={`feature-${toggle.key}-description`}
                        className="text-sm text-muted-foreground"
                      >
                        {toggle.description}
                      </p>
                    </div>
                    <Switch
                      aria-labelledby={`feature-${toggle.key}-label`}
                      aria-describedby={`feature-${toggle.key}-description`}
                      checked={flagsData[toggle.key]}
                      onCheckedChange={(checked) =>
                        onUpdateFlags(
                          { [toggle.key]: checked },
                          `${toggle.label} ${checked ? "enabled" : "disabled"}`,
                        )
                      }
                    />
                  </div>
                  {i < FEATURE_TOGGLES.length - 1 ? <Separator /> : null}
                </div>
              ))
            : null}
        </CardContent>
      </Card>
    </>
  )
}
