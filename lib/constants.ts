import type { NavItem, StatusConfig } from "@/lib/types"

export const facilityNav: NavItem[] = [
  { label: "Dashboard", href: "/dashboard", icon: "LayoutDashboard" },
  { label: "Contracts", href: "/dashboard/contracts", icon: "FileSignature" },
  { label: "Renewals", href: "/dashboard/renewals", icon: "RefreshCw" },
  { label: "Rebate Optimizer", href: "/dashboard/rebate-optimizer", icon: "Target" },
  { label: "Analysis", href: "/dashboard/analysis/prospective", icon: "TrendingUp" },
  { label: "COG Data", href: "/dashboard/cog-data", icon: "DollarSign" },
  { label: "Case Costing", href: "/dashboard/case-costing", icon: "Stethoscope" },
  { label: "Purchase Orders", href: "/dashboard/purchase-orders", icon: "ShoppingCart" },
  { label: "Invoice Validation", href: "/dashboard/invoice-validation", icon: "FileCheck" },
  { label: "Reports", href: "/dashboard/reports", icon: "BarChart3" },
  { label: "Alerts", href: "/dashboard/alerts", icon: "AlertTriangle" },
  { label: "AI Agent", href: "/dashboard/ai-agent", icon: "Bot" },
  { label: "Settings", href: "/dashboard/settings", icon: "Settings" },
]

export const vendorNav: NavItem[] = [
  { label: "Dashboard", href: "/vendor/dashboard", icon: "LayoutDashboard" },
  { label: "My Contracts", href: "/vendor/contracts", icon: "FileText" },
  { label: "Renewals", href: "/vendor/renewals", icon: "RefreshCw" },
  { label: "Prospective", href: "/vendor/prospective", icon: "Target" },
  { label: "Market Share", href: "/vendor/market-share", icon: "PieChart" },
  { label: "Performance", href: "/vendor/performance", icon: "TrendingUp" },
  { label: "Purchase Orders", href: "/vendor/purchase-orders", icon: "ShoppingCart" },
  { label: "Invoices", href: "/vendor/invoices", icon: "Receipt" },
  { label: "Alerts", href: "/vendor/alerts", icon: "AlertTriangle" },
  { label: "Reports", href: "/vendor/reports", icon: "BarChart3" },
  { label: "AI Assistant", href: "/vendor/ai-agent", icon: "Bot" },
  { label: "Settings", href: "/vendor/settings", icon: "Settings" },
]

export const adminNav: NavItem[] = [
  { label: "Dashboard", href: "/admin/dashboard", icon: "LayoutDashboard" },
  { label: "Facilities", href: "/admin/facilities", icon: "Building2" },
  { label: "Health Systems", href: "/admin/health-systems", icon: "Network" },
  { label: "Payor Contracts", href: "/admin/payor-contracts", icon: "CreditCard" },
  { label: "Categories", href: "/admin/categories", icon: "Tags" },
  { label: "Vendors", href: "/admin/vendors", icon: "Truck" },
  { label: "Users", href: "/admin/users", icon: "Users" },
  { label: "Audit Log", href: "/admin/audit-log", icon: "ScrollText" },
  { label: "Billing", href: "/admin/billing", icon: "CreditCard" },
]

export const contractStatusConfig: Record<string, StatusConfig> = {
  active: { label: "Active", variant: "secondary", className: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300" },
  expired: { label: "Expired", variant: "secondary", className: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300" },
  expiring: { label: "Expiring", variant: "secondary", className: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-300" },
  draft: { label: "Draft", variant: "secondary", className: "bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300" },
  pending: { label: "Pending", variant: "secondary", className: "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300" },
  submitted: { label: "Submitted", variant: "secondary", className: "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300" },
  rejected: { label: "Rejected", variant: "secondary", className: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300" },
  revision_requested: { label: "Revision Requested", variant: "secondary", className: "bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-300" },
  withdrawn: { label: "Withdrawn", variant: "secondary", className: "bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300" },
}

export const alertTypeConfig: Record<string, StatusConfig> = {
  off_contract: { label: "Off-Contract", variant: "destructive" },
  expiring_contract: { label: "Expiring", variant: "secondary", className: "bg-amber-600 hover:bg-amber-600 text-white" },
  tier_threshold: { label: "Tier Threshold", variant: "default" },
  rebate_due: { label: "Rebate Due", variant: "secondary" },
  payment_due: { label: "Payment Due", variant: "secondary" },
  pricing_error: { label: "Pricing Error", variant: "destructive" },
  compliance: { label: "Compliance", variant: "outline" },
}

export const poStatusConfig: Record<string, StatusConfig> = {
  draft: { label: "Draft", variant: "secondary", className: "bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300" },
  pending: { label: "Pending", variant: "secondary", className: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-300" },
  approved: { label: "Approved", variant: "secondary", className: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300" },
  sent: { label: "Sent", variant: "secondary", className: "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300" },
  completed: { label: "Completed", variant: "secondary", className: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300" },
  cancelled: { label: "Cancelled", variant: "secondary", className: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300" },
}

export const pendingContractStatusConfig: Record<string, StatusConfig> = {
  draft: { label: "Draft", variant: "outline" },
  submitted: { label: "Submitted", variant: "secondary" },
  approved: { label: "Approved", variant: "default", className: "bg-emerald-600 hover:bg-emerald-600" },
  rejected: { label: "Rejected", variant: "destructive" },
  revision_requested: { label: "Revision Requested", variant: "secondary", className: "bg-amber-600 hover:bg-amber-600 text-white" },
  withdrawn: { label: "Withdrawn", variant: "outline" },
}

export const proposalStatusConfig: Record<string, StatusConfig> = {
  pending: { label: "Pending", variant: "secondary" },
  approved: { label: "Approved", variant: "default", className: "bg-emerald-600 hover:bg-emerald-600" },
  rejected: { label: "Rejected", variant: "destructive" },
  revision_requested: { label: "Revision Requested", variant: "secondary", className: "bg-amber-600 hover:bg-amber-600 text-white" },
  countered: { label: "Counter-proposed", variant: "secondary", className: "bg-indigo-600 hover:bg-indigo-600 text-white" },
  withdrawn: { label: "Withdrawn", variant: "outline" },
}

export const invoiceStatusConfig: Record<string, StatusConfig> = {
  pending: { label: "Pending", variant: "secondary" },
  validated: { label: "Validated", variant: "default", className: "bg-emerald-600 hover:bg-emerald-600" },
  flagged: { label: "Flagged", variant: "destructive" },
}

export const alertSeverityConfig: Record<string, StatusConfig> = {
  high: { label: "High", variant: "destructive" },
  medium: { label: "Medium", variant: "secondary", className: "bg-amber-600 hover:bg-amber-600 text-white" },
  low: { label: "Low", variant: "outline" },
}

export const roleConfig = {
  facility: { label: "Facility", defaultRedirect: "/dashboard" },
  vendor: { label: "Vendor", defaultRedirect: "/vendor/dashboard" },
  admin: { label: "Admin", defaultRedirect: "/admin/dashboard" },
} as const
