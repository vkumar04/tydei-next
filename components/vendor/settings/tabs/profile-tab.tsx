import { AccountProfileCard } from "@/components/shared/settings/account-profile-card"
import type { VendorProfile } from "@/lib/actions/settings"

export interface ProfileTabProps {
  profileData: VendorProfile | undefined
  profileIsLoading: boolean
  showPassword?: boolean
  onTogglePassword?: () => void
}

export function ProfileTab(_props: ProfileTabProps) {
  return <AccountProfileCard />
}
