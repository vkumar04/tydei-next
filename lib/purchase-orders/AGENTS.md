# lib/purchase-orders — PO lines, contracts and status

Root rules in `/AGENTS.md` apply, in particular "A SKU on several contracts
resolves by one rule" and the vendor-division rules for POs. The actions live
in `lib/actions/purchase-orders.ts` (facility) and
`lib/actions/vendor-purchase-orders.ts` (vendor).

## Line contracts

- **Decided on the server, per line.** `POLineItem.contractId` and
  `isOffContract` come from `resolvePOLineContracts` (`line-contracts.ts`),
  never from the client. A line's item number is `poLineSkuKey`
  (`vendorItemNo`, then `sku`, through `normalizeSku`;
  `resolve-line-contract.ts`). Candidates are the contracts in scope that were
  in force on the order date (`engineEligibleContractOnDateWhere`) and price
  that item through a pricing row whose own `effectiveDate` /
  `expirationDate`, when set, cover the order date
  (`loadContractPricesBySku`, `contractPriceInForceOn`).
- **Picking a contract.** `pickLineContract` delegates to
  `resolveSkuContract`: the line's chosen or stored contract, then the PO's
  contract, when it is a candidate; else the first candidate (first match
  wins, ordered by `compareFirstMatch`: pricing row effective date, latest
  first and undated last, then pricing row id). The user can still pick
  another contract on the line.
- **Scope.** `facilityPOContractWhere` on the facility side (owned by the
  facility, covering the vendor, in force on the order date);
  `contractsPrimaryOwnedByVendor` plus the facility on the vendor side.
- **The header follows the lines.** `summarizePOContract`:
  `PurchaseOrder.contractId` is set only when every on-contract line shares
  one contract and no line is ambiguous; `isOffContract` on the PO means no
  line is on a contract and none is ambiguous.
- **Product search** for both portals goes through `findPOProducts`
  (`product-search.ts`): contract pricing first at the contract price (rows
  in force on the order date), then the pricing file, then (facility only)
  COG history.

## Status

- `PO_STATUS_FLOW` / `canTransitionPOStatus` (`status-flow.ts`) own the
  facility status flow. Only a draft can be edited
  (`updateDraftPurchaseOrder`).
- PO stats (`getPOStats`) count every PO except cancelled ones
  (`PO_STATS_STATUSES`: drafts and pending included, as before Dec 1). The
  PO rebate writers count pending, approved, sent and completed POs
  (`PO_REBATE_STATUSES`). Contract compliance counts approved, sent and
  completed POs (`PO_COMMITTED_STATUSES`). Contract compliance has one
  loader, `loadContractPOCompliance` (`lib/contracts/po-compliance.ts`), which
  attributes each line through `poLineAttribution`
  (`lib/contracts/po-compliance-lines.ts`: contract, off-contract or
  ambiguous); the rebate writers read the same lines through
  `loadContractPurchaseOrders` (`lib/contracts/po-contract-lines.ts`; see
  `lib/contracts/recompute/AGENTS.md`).
- **Vendor progress** sits beside the status and never changes it
  (`poVendorProgress`: awaiting, acknowledged, partially fulfilled,
  fulfilled). The vendor acts only on a sent PO
  (`PO_VENDOR_ACTIONABLE_STATUS`): `canVendorAcknowledge` before
  acknowledgement, `canVendorFulfil` after; fulfilment status comes from the
  line quantities (`fulfillmentStatusFor`). Both actions are gated by
  `purchaseOrderPrimaryVisibleWhere`.

## After a linking change

Stored PO lines keep their contract link and off-contract flag until they are
written again. As a release step after a deploy that changes how lines
resolve, run `bun scripts/relink-po-line-contracts.ts "<facility name>"
--apply --actor <user email>` once per facility
(`relinkFacilityPurchaseOrders`, `relink.ts`). Without `--apply` it is a dry
run; `--apply` requires `--actor` and writes each changed PO in one
transaction with a `purchaseOrder.relinked` audit row. It uses the creating
side's scope (a vendor-created PO links only to contracts its vendor is
primary on, with no division filter) and skips cancelled POs.
