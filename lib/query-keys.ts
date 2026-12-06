export type DateRange = { from: string; to: string }

export const queryKeys = {
  contracts: {
    all: ["contracts"] as const,
    list: (facilityId: string, filters?: Record<string, unknown>) =>
      ["contracts", "list", facilityId, filters] as const,
    tieInCapitalLinkOptions: (
      facilityId: string,
      vendorId: string,
      contractId: string | null,
    ) => ["contracts", "tieInCapitalLinkOptions", facilityId, vendorId, contractId] as const,
    detail: (id: string, periodId?: string) =>
      ["contracts", "detail", id, periodId ?? null] as const,
    stats: (facilityId: string, scope?: string) =>
      ["contracts", "stats", facilityId, scope ?? "this"] as const,
    renewalBrief: (id: string) =>
      ["contracts", "renewalBrief", id] as const,
    pricing: (id: string) =>
      ["contracts", "pricing", id] as const,
    categoryMarketShareBase: ["category-market-share"] as const,
    categoryMarketShare: (vendorId: string | undefined, contractId?: string) =>
      ["category-market-share", vendorId, contractId ?? null] as const,
    periods: (contractId: string) =>
      ["contractPeriods", contractId] as const,
    rebates: (contractId: string) =>
      ["contractRebates", contractId] as const,
    creditsPayments: (contractId: string) =>
      ["contractCreditsPayments", contractId] as const,
    capitalScheduleBase: ["contract-capital-schedule"] as const,
    capitalSchedule: (scope: string, contractId: string) =>
      ["contract-capital-schedule", scope, contractId] as const,
    performance: (contractId: string) =>
      ["contract-performance", contractId] as const,
    performanceCarveout: (contractId: string) =>
      ["contract-performance-carveout", contractId] as const,
    tieInBundle: (contractId: string) =>
      ["contract-tie-in-bundle", contractId] as const,
    offContractSpend: (contractId: string) =>
      ["contracts", "off-contract-spend", contractId] as const,
    insights: (contractId: string) =>
      ["contract-insights", contractId] as const,
    tieInShortfallLedger: (contractId: string) =>
      ["tie-in-shortfall-ledger", contractId] as const,
    accrualTimeline: (contractId: string) =>
      ["contract-accrual-timeline", contractId] as const,
    capitalProjection: (contractId: string) =>
      ["contract-capital-projection", contractId] as const,
    marginAnalysis: (contractId: string) =>
      ["contract-margin-analysis", contractId] as const,
    categoryHealth: (contractId: string) =>
      ["contract-category-health", contractId] as const,
    bundleMemberships: (contractId: string) =>
      ["bundle-memberships", contractId] as const,
    perfHistory: (contractId: string) =>
      ["contracts", "perf-history", contractId] as const,
    proposals: (contractId: string) =>
      ["contracts", "proposals", contractId] as const,
    tieInCandidates: () => ["contracts", "tie-in-candidates"] as const,
    derivedMetrics: (
      vendorId: string | undefined,
      categoryNames: string[],
      effectiveDate: string,
      expirationDate: string,
    ) =>
      [
        "contract-derived-metrics",
        vendorId,
        categoryNames,
        effectiveDate,
        expirationDate,
      ] as const,
    derivedMetricsForContract: (contractId: string) =>
      ["contract-derived-metrics", "contract", contractId] as const,
    tieInCompliance: (contractId: string, mode: string) =>
      ["analytics", "tieInCompliance", contractId, mode] as const,
    vendorCarveOut: (contractId: string) =>
      ["vendor-carve-out", contractId] as const,
    vendorPricing: (contractId: string) =>
      ["vendor-contract-pricing", contractId] as const,
    dcfBundle: (contractId: string) =>
      ["contracts", "dcfBundle", contractId] as const,
    vendorPeriods: (contractId: string) =>
      ["vendor-contract-periods", contractId] as const,
  },
  contractTerms: {
    all: ["contractTerms"] as const,
    list: (contractId: string) => ["contractTerms", "list", contractId] as const,
    cptOptions: () => ["contract-terms", "cpt-options"] as const,
  },
  categories: {
    all: ["categories"] as const,
    tree: () => ["categories", "tree"] as const,
    mappings: () => ["categories", "mappings"] as const,
    mappedUniverse: ["categories", "mapped-universe"] as const,
    suggestions: (categoryName: string | null) =>
      ["category-suggestions", categoryName] as const,
  },
  vendors: {
    all: ["vendors"] as const,
    list: (filters?: Record<string, unknown>) => ["vendors", "list", filters] as const,
    detail: (id: string) => ["vendors", "detail", id] as const,
    mappings: () => ["vendors", "mappings"] as const,
    remapTargets: (facilityId: string) =>
      ["vendors", "remapTargets", facilityId] as const,
  },
  cogRecords: {
    all: ["cogRecords"] as const,
    list: (facilityId: string, filters?: Record<string, unknown>) =>
      ["cogRecords", "list", facilityId, filters] as const,
    importHistory: (facilityId: string) =>
      ["cogRecords", "importHistory", facilityId] as const,
    stats: (facilityId: string) =>
      ["cogRecords", "stats", facilityId] as const,
    vendorMappings: (facilityId: string) =>
      ["cogRecords", "vendorMappings", facilityId] as const,
    categoryMappings: (facilityId: string) =>
      ["cogRecords", "categoryMappings", facilityId] as const,
  },
  pricingFiles: {
    all: ["pricingFiles"] as const,
    list: (facilityId: string, vendorId?: string) =>
      ["pricingFiles", "list", facilityId, vendorId] as const,
    importHistory: (facilityId: string) =>
      ["pricingFiles", "importHistory", facilityId] as const,
  },
  facilities: {
    all: ["facilities"] as const,
    list: (filters?: Record<string, unknown>) => ["facilities", "list", filters] as const,
    detail: (id: string) => ["facilities", "detail", id] as const,
  },
  alerts: {
    all: ["alerts"] as const,
    list: (portalType: string, entityId: string, filters?: Record<string, unknown>) =>
      ["alerts", "list", portalType, entityId, filters] as const,
    summary: (portalType: string, entityId: string) =>
      ["alerts", "summary", portalType, entityId] as const,
    ranked: (portalType: string, entityId: string, options?: Record<string, unknown>) =>
      ["alerts", "ranked", portalType, entityId, options] as const,
    badge: (portalType: string, entityId: string) =>
      ["alerts", "badge", portalType, entityId] as const,
    detail: (id: string) => ["alerts", "detail", id] as const,
    unreadCount: (portalType: string, entityId: string) =>
      ["alerts", "unreadCount", portalType, entityId] as const,
  },
  dashboard: {
    all: ["dashboard"] as const,
    kpiSummary: (facilityId: string) =>
      ["dashboard", "kpiSummary", facilityId] as const,
    charts: (facilityId: string, months: number) =>
      ["dashboard", "charts", facilityId, months] as const,
    contractStats: (facilityId: string) =>
      ["dashboard", "contractStats", facilityId] as const,
    categorySpend: (facilityId: string) =>
      ["dashboard", "categorySpend", facilityId] as const,
    bundleShortfalls: (facilityId: string) =>
      ["dashboard", "bundleShortfalls", facilityId] as const,
  },
  reports: {
    data: (facilityId: string, reportType: string, dateRange: DateRange) =>
      ["reports", "data", facilityId, reportType, dateRange] as const,
    periodData: (contractId: string, dateRange?: DateRange) =>
      ["reports", "periodData", contractId, dateRange] as const,
    priceDiscrepancies: (facilityId: string) =>
      ["reports", "priceDiscrepancies", facilityId] as const,
    priceDiscrepancySummary: (facilityId: string) =>
      ["reports", "priceDiscrepancies", facilityId, "summary"] as const,
    priceVarianceSeverity: (facilityId: string) =>
      ["reports", "priceDiscrepancies", facilityId, "severity-breakdown"] as const,
    overview: (
      facilityId: string,
      dateFrom: string,
      dateTo: string,
      vendorId: string = "all",
    ) => ["reports", "overview", facilityId, dateFrom, dateTo, vendorId] as const,
    audit: (contractId: string) =>
      ["reports", "audit", contractId] as const,
    byRebateType: (vendorId: string = "all") =>
      ["reports", "by-rebate-type", vendorId] as const,
  },
  vendorReports: {
    contracts: (vendorId: string) =>
      ["vendorReports", "contracts", vendorId] as const,
    data: (
      vendorId: string,
      reportType: string,
      facilityId: string,
      dateRange: DateRange,
    ) =>
      ["vendorReports", "data", vendorId, reportType, facilityId, dateRange] as const,
    overview: (
      vendorId: string,
      facilityId: string,
      dateRange: DateRange,
      contractId: string = "all",
    ) =>
      ["vendorReports", "overview", vendorId, facilityId, dateRange, contractId] as const,
    byRebateType: (vendorId: string, facilityId: string) =>
      ["vendorReports", "byRebateType", vendorId, facilityId] as const,
    audit: (vendorId: string, contractId: string) =>
      ["vendorReports", "audit", vendorId, contractId] as const,
    purchaseLeakage: (vendorId: string, dateRange: DateRange) =>
      ["vendorReports", "purchaseLeakage", vendorId, dateRange] as const,
  },
  vendorContracts: {
    all: ["vendorContracts"] as const,
    list: (vendorId: string, filters?: Record<string, unknown>) =>
      ["vendorContracts", "list", vendorId, filters] as const,
    detail: (id: string) => ["vendorContracts", "detail", id] as const,
  },
  pendingContracts: {
    all: ["pendingContracts"] as const,
    vendor: (vendorId: string) => ["pendingContracts", "vendor", vendorId] as const,
    facility: (facilityId: string) => ["pendingContracts", "facility", facilityId] as const,
    detail: (id: string) => ["pendingContracts", "detail", id] as const,
  },
  vendorDashboard: {
    all: ["vendorDashboard"] as const,
    stats: (vendorId: string) => ["vendorDashboard", "stats", vendorId] as const,
    spendTrend: (vendorId: string, dateRange?: DateRange) =>
      ["vendorDashboard", "spendTrend", vendorId, dateRange] as const,
    marketShareByCategory: (vendorId: string) =>
      ["vendorDashboard", "marketShareByCategory", vendorId] as const,
    contractStatus: (vendorId: string) =>
      ["vendorDashboard", "contractStatus", vendorId] as const,
    recentContracts: (vendorId: string) =>
      ["vendorDashboard", "recentContracts", vendorId] as const,
  },
  purchaseOrders: {
    all: ["purchaseOrders"] as const,
    list: (facilityId: string, filters?: Record<string, unknown>) =>
      ["purchaseOrders", "list", facilityId, filters] as const,
    detail: (id: string) => ["purchaseOrders", "detail", id] as const,
    productSearch: (
      facilityId: string,
      vendorId: string,
      orderDate: string,
      query: string,
    ) =>
      [
        "purchaseOrders",
        "productSearch",
        facilityId,
        vendorId,
        orderDate,
        query,
      ] as const,
    stats: (facilityId: string) =>
      ["purchaseOrders", "stats", facilityId] as const,
    vendors: (facilityId: string) =>
      ["purchaseOrders", "vendors", facilityId] as const,
  },
  vendorPurchaseOrders: {
    all: ["vendorPurchaseOrders"] as const,
    listBase: (vendorId: string) =>
      ["vendorPurchaseOrders", "list", vendorId] as const,
    list: (vendorId: string, page: number) =>
      ["vendorPurchaseOrders", "list", vendorId, page] as const,
    facilities: (vendorId: string) =>
      ["vendorPurchaseOrders", "facilities", vendorId] as const,
    detail: (vendorId: string, id: string) =>
      ["vendorPurchaseOrders", "detail", vendorId, id] as const,
    facilityProducts: (vendorId: string, facilityId: string, orderDate: string) =>
      [
        "vendorPurchaseOrders",
        "facilityProducts",
        vendorId,
        facilityId,
        orderDate,
      ] as const,
    productSearch: (
      vendorId: string,
      facilityId: string,
      orderDate: string,
      query: string,
    ) =>
      [
        "vendorPurchaseOrders",
        "productSearch",
        vendorId,
        facilityId,
        orderDate,
        query,
      ] as const,
  },
  invoices: {
    all: ["invoices"] as const,
    list: (entityId: string, filters?: Record<string, unknown>) =>
      ["invoices", "list", entityId, filters] as const,
    detail: (id: string) => ["invoices", "detail", id] as const,
    validation: (id: string) => ["invoices", "validation", id] as const,
  },
  cases: {
    all: ["cases"] as const,
    list: (facilityId: string, filters?: Record<string, unknown>) =>
      ["cases", "list", facilityId, filters] as const,
    detail: (id: string) => ["cases", "detail", id] as const,
    cptAnalysis: (facilityId: string) =>
      ["cases", "cptAnalysis", facilityId] as const,
    reportData: (facilityId: string, filters?: Record<string, unknown>) =>
      ["cases", "reportData", facilityId, filters] as const,
    surgeonRebateContribution: (
      facilityId: string,
      filters?: Record<string, unknown>,
    ) => ["cases", "surgeonRebateContribution", facilityId, filters] as const,
    surgeonVendorSpend: (
      facilityId: string,
      filters?: Record<string, unknown>,
    ) => ["cases", "surgeonVendorSpend", facilityId, filters] as const,
    payorContracts: (facilityId?: string) =>
      ["cases", "payorContracts", facilityId] as const,
    payorMarginOptions: () => ["case-costing", "payor-contracts"] as const,
    payorMargins: (contractId: string) =>
      ["cases", "payorMargins", contractId] as const,
    payorMarginSummaryBase: ["case-costing", "payor-margin"] as const,
    payorMarginSummary: (contractId: string | undefined) =>
      ["case-costing", "payor-margin", contractId] as const,
    trueMargin: (
      facilityId: string,
      periodStart: string,
      periodEnd: string,
    ) => ["cases", "trueMargin", facilityId, periodStart, periodEnd] as const,
    costingCases: (facilityId: string, filters?: object) =>
      ["cases", "costing", "cases", facilityId, filters] as const,
    costingSurgeonScorecards: (facilityId: string) =>
      ["cases", "costing", "surgeonScorecards", facilityId] as const,
    costingFacilityAverages: (facilityId: string) =>
      ["cases", "costing", "facilityAverages", facilityId] as const,
    costingCompliance: (facilityId: string) =>
      ["cases", "costing", "compliance", facilityId] as const,
    costingPayorMix: (facilityId: string) =>
      ["cases", "costing", "payorMix", facilityId] as const,
  },
  renewals: {
    all: ["renewals"] as const,
    expiring: (entityId: string, windowDays: number) =>
      ["renewals", "expiring", entityId, windowDays] as const,
    nextExpiring: (facilityId: string, windowDays: number) =>
      ["renewals", "nextExpiring", facilityId, windowDays] as const,
    summary: (contractId: string) => ["renewals", "summary", contractId] as const,
    performanceHistory: (contractId: string) =>
      ["renewals", "performanceHistory", contractId] as const,
    notes: (contractId: string) =>
      ["renewals", "notes", contractId] as const,
    tasks: (contractId: string) =>
      ["renewals", "tasks", contractId] as const,
  },
  rebateOptimizer: {
    all: ["rebateOptimizer"] as const,
    opportunities: (facilityId: string) =>
      ["rebateOptimizer", "opportunities", facilityId] as const,
    spendTargets: (facilityId: string) =>
      ["rebateOptimizer", "spendTargets", facilityId] as const,
    insights: (facilityId: string) =>
      ["rebateOptimizer", "insights", facilityId] as const,
    insightFlags: (facilityId: string) =>
      ["rebateOptimizer", "insightFlags", facilityId] as const,
    opportunitiesBase: ["rebateOptimizer", "opportunities"] as const,
    cogDerivedBase: ["rebateOptimizer", "cogDerived"] as const,
    thresholdOpportunities: (facilityId: string) =>
      ["rebateOptimizer", "cogDerived", "thresholdOpportunities", facilityId] as const,
    crossVendorTieIns: (facilityId: string) =>
      ["rebateOptimizer", "cogDerived", "crossVendorTieIns", facilityId] as const,
  },
  analysis: {
    depreciation: (contractId: string, input?: Record<string, unknown>) =>
      ["analysis", "depreciation", contractId, input] as const,
    priceProjections: (facilityId: string, filters?: Record<string, unknown>) =>
      ["analysis", "priceProjections", facilityId, filters] as const,
    vendorSpendTrends: (facilityId: string, dateRange?: DateRange) =>
      ["analysis", "vendorSpendTrends", facilityId, dateRange] as const,
    categorySpendTrends: (facilityId: string, dateRange?: DateRange) =>
      ["analysis", "categorySpendTrends", facilityId, dateRange] as const,
    proposalAnalysis: (facilityId: string) =>
      ["analysis", "proposalAnalysis", facilityId] as const,
  },
  prospective: {
    all: ["prospective"] as const,
    vendorProposals: (vendorId: string) =>
      ["prospective", "vendorProposals", vendorId] as const,
    vendorProposalDetailBase: ["prospective", "vendorProposalDetail"] as const,
    vendorProposalDetail: (id: string) =>
      ["prospective", "vendorProposalDetail", id] as const,
    vendorBenchmarksBase: ["prospective", "vendorBenchmarks"] as const,
    vendorBenchmarks: (vendorId: string) =>
      ["prospective", "vendorBenchmarks", vendorId] as const,
    vendorCogPatterns: (vendorId: string | null) =>
      ["prospective", "vendorCOGPatterns", vendorId] as const,
    dividendProposals: (vendorId: string) =>
      ["prospective", "dividendProposals", vendorId] as const,
    payorVolumeDatasets: (vendorId: string) =>
      ["prospective", "payorVolumeDatasets", vendorId] as const,
    proformaStatements: (vendorId: string) =>
      ["prospective", "proformaStatements", vendorId] as const,
    medicareRateSets: (vendorId: string) =>
      ["prospective", "medicareRateSets", vendorId] as const,
    medicareRateOverrides: (vendorId: string) =>
      ["prospective", "medicareRateOverrides", vendorId] as const,
  },
  settings: {
    facilityProfile: (facilityId: string) =>
      ["settings", "facilityProfile", facilityId] as const,
    vendorProfile: (vendorId: string) =>
      ["settings", "vendorProfile", vendorId] as const,
    notifications: (entityId: string) =>
      ["settings", "notifications", entityId] as const,
    myNotifications: () => ["settings", "myNotifications"] as const,
    team: (orgId: string) => ["settings", "team", orgId] as const,
    vendorBilling: (vendorId: string) =>
      ["settings", "vendorBilling", vendorId] as const,
    pendingInvitations: (orgId: string) =>
      ["settings", "team", orgId, "pendingInvitations"] as const,
    featureFlags: (facilityId: string) =>
      ["settings", "featureFlags", facilityId] as const,
    connections: (entityId: string) =>
      ["settings", "connections", entityId] as const,
    connectionTargets: (query: string) =>
      ["settings", "connections", "targets", query] as const,
    vendorOperatingMode: (vendorId: string) =>
      ["settings", "vendorOperatingMode", vendorId] as const,
    vendorAliases: (vendorId: string) =>
      ["settings", "vendorAliases", vendorId] as const,
    vendorAliasSuggestions: (vendorId: string) =>
      ["settings", "vendorAliases", vendorId, "suggestions"] as const,
    vendorDivisions: () => ["vendor-divisions"] as const,
    assignableVendorDivisions: () => ["vendor-divisions", "assignable"] as const,
    memberAccessTiers: (orgId: string) =>
      ["settings", "memberAccessTiers", orgId] as const,
  },
  account: {
    me: () => ["account", "me"] as const,
  },
  renewalAlertSettings: {
    base: ["renewalAlertSettings"] as const,
    detail: (userId: string) => ["renewalAlertSettings", userId] as const,
  },
  divisionMembers: {
    base: ["divisionMembers"] as const,
    byVendor: (vendorId: string) => ["divisionMembers", "byVendor", vendorId] as const,
    byDivision: (divisionId: string) =>
      ["divisionMembers", "byDivision", divisionId] as const,
    mine: ["divisionMembers", "mine"] as const,
  },
  connectionMode: {
    base: ["connectionMode"] as const,
    detail: (connectionId: string) => ["connectionMode", connectionId] as const,
  },
  vendorCog: {
    base: ["vendorCog"] as const,
    list: (vendorId: string, filters?: Record<string, unknown>) =>
      ["vendorCog", "list", vendorId, filters] as const,
    stats: (vendorId: string) => ["vendorCog", "stats", vendorId] as const,
  },
  facilityAssignment: {
    base: ["facilityAssignment"] as const,
    byUser: (userId: string) => ["facilityAssignment", "byUser", userId] as const,
    forOrg: (orgId: string) => ["facilityAssignment", "forOrg", orgId] as const,
  },
  ai: {
    creditsBase: ["ai", "credits"] as const,
    credits: (entityId: string) => ["ai", "credits", entityId] as const,
    usageHistory: (creditId: string) => ["ai", "usageHistory", creditId] as const,
    breakdown: (creditId: string) => ["ai", "breakdown", creditId] as const,
    check: (entityId: string, action: string) =>
      ["ai", "check", entityId, action] as const,
    documents: (facilityId: string) =>
      ["ai", "documents", facilityId] as const,
    documentSearch: (
      facilityId: string,
      query: string | null,
      typeFilter: string,
      vendorFilter: string,
    ) =>
      ["ai", "documents", facilityId, "search", query, typeFilter, vendorFilter] as const,
  },
  admin: {
    stats: () => ["admin", "stats"] as const,
    activity: () => ["admin", "activity"] as const,
    pendingActions: () => ["admin", "pendingActions"] as const,
    facilitiesBase: ["admin", "facilities"] as const,
    vendorsBase: ["admin", "vendors"] as const,
    facilities: (filters?: Record<string, unknown>) =>
      filters === undefined
        ? (["admin", "facilities"] as const)
        : (["admin", "facilities", filters] as const),
    vendors: (filters?: Record<string, unknown>) =>
      filters === undefined
        ? (["admin", "vendors"] as const)
        : (["admin", "vendors", filters] as const),
    facilityOptions: () => ["admin", "facilities", "options"] as const,
    vendorOptions: () => ["admin", "vendors", "options"] as const,
    aiCreditTier: (entityType: "facility" | "vendor", entityId: string) =>
      ["admin", "aiCreditTier", entityType, entityId] as const,
    usersBase: ["admin", "users"] as const,
    users: (filters?: Record<string, unknown>) =>
      filters === undefined
        ? (["admin", "users"] as const)
        : (["admin", "users", filters] as const),
    subscriptions: (filters?: Record<string, unknown>) =>
      filters === undefined
        ? (["admin", "subscriptions"] as const)
        : (["admin", "subscriptions", filters] as const),
    invoices: (filters?: Record<string, unknown>) =>
      filters === undefined
        ? (["admin", "invoices"] as const)
        : (["admin", "invoices", filters] as const),
    invoicePages: () => ["admin", "invoices", "pages"] as const,
    invoiceSummary: () => ["admin", "invoices", "summary"] as const,
    recurringRevenue: () => ["admin", "recurringRevenue"] as const,
    payorContracts: (filters?: Record<string, unknown>) =>
      filters === undefined
        ? (["admin", "payorContracts"] as const)
        : (["admin", "payorContracts", filters] as const),
    payorContractStats: () => ["admin", "payorContracts", "stats"] as const,
    categories: () => ["admin", "categories"] as const,
    healthSystems: () => ["admin", "healthSystems"] as const,
    payorContractDetail: (id: string) =>
      ["admin", "payorContracts", "detail", id] as const,
    globalCategoryMappings: () =>
      ["admin", "categories", "globalMappings"] as const,
    vendorDivisions: (vendorId: string) =>
      ["admin", "vendors", "divisions", vendorId] as const,
    auditLogBase: ["admin", "auditLog"] as const,
    auditLog: (filters: Record<string, unknown>) =>
      ["admin", "auditLog", filters] as const,
    auditLogFacets: () => ["admin", "auditLog", "facets"] as const,
  },
  vendorAnalytics: {
    marketShare: (vendorId: string, filters?: Record<string, unknown>) =>
      ["vendorAnalytics", "marketShare", vendorId, filters] as const,
    performance: (vendorId: string) =>
      ["vendorAnalytics", "performance", vendorId] as const,
    performanceContracts: (vendorId: string, range?: string) =>
      ["vendorAnalytics", "performanceContracts", vendorId, range] as const,
    performanceMonthlyTrend: (vendorId: string) =>
      ["vendorAnalytics", "performanceMonthlyTrend", vendorId] as const,
    performanceCategories: (vendorId: string) =>
      ["vendorAnalytics", "performanceCategories", vendorId] as const,
    performanceTiers: (vendorId: string) =>
      ["vendorAnalytics", "performanceTiers", vendorId] as const,
    benchmarks: (vendorId: string, category?: string) =>
      ["vendorAnalytics", "benchmarks", vendorId, category] as const,
    customerConcentration: (trailingDays: number) =>
      ["vendorAnalytics", "customerConcentration", trailingDays] as const,
    tieInMemberships: () => ["vendorAnalytics", "tieInMemberships"] as const,
  },
  changeProposals: {
    byContract: (contractId: string) =>
      ["changeProposals", "byContract", contractId] as const,
    pendingForFacility: (facilityId: string) =>
      ["changeProposals", "pending", facilityId] as const,
  },
  reportSchedules: {
    list: (facilityId: string) => ["reportSchedules", facilityId] as const,
  },
  forecasting: {
    spend: (facilityId: string, input?: Record<string, unknown>) =>
      ["forecasting", "spend", facilityId, input] as const,
    rebate: (facilityId: string, input?: Record<string, unknown>) =>
      ["forecasting", "rebate", facilityId, input] as const,
  },
  analytics: {
    contractScore: (contractId: string) =>
      ["analytics", "contractScore", contractId] as const,
    renewalRisk: (contractId: string) =>
      ["analytics", "renewalRisk", contractId] as const,
    rebateForecast: (contractId: string, months: number) =>
      ["analytics", "rebateForecast", contractId, months] as const,
    priceReduction: (contractId: string) =>
      ["analytics", "priceReduction", contractId] as const,
    spendConcentration: (facilityId: string, trailingDays: number) =>
      ["analytics", "spendConcentration", facilityId, trailingDays] as const,
    purchaseCompliance: (facilityId: string, range: DateRange) =>
      ["analytics", "purchaseCompliance", facilityId, range] as const,
    vendorRenewalRiskBatch: (vendorId: string, contractIds: string[]) =>
      ["analytics", "vendorRenewalRiskBatch", vendorId, contractIds] as const,
  },
  notifications: {
    all: ["my-notifications"] as const,
  },
  prospectiveAnalysis: {
    evaluationsBase: ["prospectiveAnalysis", "evaluations"] as const,
    evaluations: ["prospectiveAnalysis", "evaluations"] as const,
    facilityData: (facilityId: string) =>
      ["prospectiveAnalysis", "facilityData", facilityId] as const,
    facilityInsightsBase: ["prospectiveAnalysis", "facilityInsights"] as const,
    facilityInsights: (facilityId: string, snapshotHash: string) =>
      [
        "prospectiveAnalysis",
        "facilityInsights",
        facilityId,
        snapshotHash,
      ] as const,
    vendorOpportunityDataBase: (vendorId: string) =>
      ["prospectiveAnalysis", "vendorOpportunityData", vendorId] as const,
    vendorOpportunityData: (vendorId: string, facilityId?: string) =>
      facilityId
        ? ([
            "prospectiveAnalysis",
            "vendorOpportunityData",
            vendorId,
            facilityId,
          ] as const)
        : (["prospectiveAnalysis", "vendorOpportunityData", vendorId] as const),
    vendorFacilityCurrentState: (vendorId: string, facilityId: string) =>
      [
        "prospectiveAnalysis",
        "vendorFacilityCurrentState",
        vendorId,
        facilityId,
      ] as const,
    vendorInsightsBase: ["prospectiveAnalysis", "vendorInsights"] as const,
    vendorInsights: (vendorId: string, snapshotHash: string) =>
      [
        "prospectiveAnalysis",
        "vendorInsights",
        vendorId,
        snapshotHash,
      ] as const,
  },
} as const
