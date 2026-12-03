export type EvalTier = { min: number; type: "percent" | "fixed"; value: number }

export type PageTruth = {
  vendor?: string
  contractNumber?: string
  effectiveDate?: string
  expirationDate?: string
  totalValue?: number
  capitalCost?: number
  tiers?: EvalTier[]
  productCategories?: string[]
}

export type EvalPage = { kind: string; lines: string[]; terms: boolean; facts: boolean; scope?: boolean; truth?: PageTruth }

export type DocTruth = {
  vendor: string
  contractNumber: string
  effectiveDate: string | null
  expirationDate: string | null
  totalValue?: number
  capitalCost?: number
  tiers: EvalTier[]
  productCategories?: string[]
}

export type EvalDoc = { name: string; scanned: boolean; pages: EvalPage[]; truth: DocTruth }

const WIDTH = 84

function wrap(paragraphs: string[]): string[] {
  const out: string[] = []
  for (const p of paragraphs) {
    let line = ""
    for (const word of p.split(/\s+/)) {
      if (line && line.length + word.length + 1 > WIDTH) {
        out.push(line)
        line = word
      } else {
        line = line ? `${line} ${word}` : word
      }
    }
    if (line) out.push(line)
    out.push("")
  }
  return out
}

type Section = { title: string; body: string[] }

const SECTIONS: Record<string, Section> = {
  definitions: {
    title: "DEFINITIONS",
    body: [
      "\"Affiliate\" means any entity that controls, is controlled by, or is under common control with a party, where control means ownership of more than fifty percent of the voting interests of the entity.",
      "\"Applicable Law\" means all federal, state and local statutes, regulations, ordinances and binding agency guidance that apply to a party's performance under this Agreement.",
      "\"Business Day\" means any day other than a Saturday, a Sunday, or a day on which national banks in the State are authorized or required to close.",
      "\"Products\" means the items identified in the Exhibits, together with any replacement or successor items that Supplier designates in writing and that Facility accepts.",
      "\"Rebate\" means any amount payable by Supplier to Facility under the Exhibit that is identified in that Exhibit as a rebate. Capitalized terms used but not defined in this Section have the meanings given to them in the Exhibits.",
    ],
  },
  ordering: {
    title: "ORDERING AND DELIVERY",
    body: [
      "Facility may order Products by purchase order, electronic data interchange, or any other method the parties agree in writing. Each order is governed solely by this Agreement, and any additional or conflicting terms in an order or acknowledgment are rejected.",
      "Supplier shall ship each order within two Business Days after receipt and shall deliver Products F.O.B. destination to the receiving dock that Facility designates. Supplier shall notify Facility promptly of any backorder and of the expected ship date.",
      "Facility may return unopened Products in saleable condition within sixty days after delivery for full credit, without a restocking charge, when the return results from an ordering error by either party.",
    ],
  },
  title: {
    title: "TITLE AND RISK OF LOSS",
    body: [
      "Title to and risk of loss of the Products pass to Facility upon delivery to and acceptance at the receiving dock. Supplier bears all risk of loss or damage in transit and shall replace any Product damaged in transit at no charge to Facility.",
      "Facility may inspect Products within a reasonable time after delivery and may reject any Product that is nonconforming, damaged, expired, or within ninety days of its expiration date at the time of delivery.",
    ],
  },
  warranty: {
    title: "PRODUCT WARRANTY",
    body: [
      "Supplier warrants that each Product will conform to its labeling and published specifications, will be free from defects in design, materials and workmanship, and will be manufactured, stored and shipped in compliance with Applicable Law, including current good manufacturing practices.",
      "Supplier further warrants that no Product is adulterated or misbranded within the meaning of the Federal Food, Drug, and Cosmetic Act, and that Supplier holds all clearances and approvals required to market each Product in the United States.",
      "THE WARRANTIES IN THIS SECTION ARE IN ADDITION TO ANY WARRANTY IMPLIED BY LAW AND SURVIVE INSPECTION, ACCEPTANCE AND PAYMENT.",
    ],
  },
  recalls: {
    title: "RECALLS",
    body: [
      "Supplier shall notify Facility within twenty-four hours after Supplier initiates or becomes aware of any recall, market withdrawal, or field correction that affects a Product purchased by Facility, and shall provide all information Facility reasonably requests.",
      "Supplier shall bear all costs of any recall, including the cost of replacement Products, shipping, and the reasonable cost of Facility personnel time spent identifying, segregating and returning affected Products.",
    ],
  },
  indemnification: {
    title: "INDEMNIFICATION",
    body: [
      "Supplier shall defend, indemnify and hold harmless Facility, its Affiliates, and their respective trustees, officers, employees and agents from and against all claims, losses, damages, liabilities, costs and expenses, including reasonable attorneys' fees, arising out of any defect in a Product, any breach of this Agreement by Supplier, or any negligent or wrongful act or omission of Supplier.",
      "The indemnified party shall give prompt written notice of any claim, permit the indemnifying party to control the defense, and cooperate reasonably at the indemnifying party's expense. No settlement that imposes any obligation on the indemnified party may be made without its prior written consent.",
    ],
  },
  insurance: {
    title: "INSURANCE",
    body: [
      "Supplier shall maintain, at its own expense, commercial general liability insurance, including products and completed operations coverage, with limits of not less than five million dollars per occurrence and in the aggregate, with insurers rated A- or better by A.M. Best.",
      "Supplier shall name Facility as an additional insured, shall provide certificates of insurance upon request, and shall give Facility thirty days' prior written notice of any cancellation or material reduction in coverage.",
    ],
  },
  confidentiality: {
    title: "CONFIDENTIALITY",
    body: [
      "Each party shall hold in confidence all non-public information disclosed by the other party in connection with this Agreement, shall use that information solely to perform this Agreement, and shall disclose it only to employees and advisors who need to know it and are bound by obligations of confidentiality.",
      "The obligations in this Section do not apply to information that is or becomes public through no fault of the receiving party, that the receiving party already possessed without restriction, or that must be disclosed by law, provided the receiving party gives prompt notice where permitted.",
      "These obligations survive for three years after the expiration or termination of this Agreement.",
    ],
  },
  compliance: {
    title: "COMPLIANCE WITH LAWS",
    body: [
      "Each party shall comply with all Applicable Law in performing this Agreement, including the federal Anti-Kickback Statute, 42 U.S.C. 1320a-7b(b), and the regulations promulgated under it.",
      "The parties intend that any discount, rebate or other reduction in price under this Agreement qualify for the discount safe harbor at 42 C.F.R. 1001.952(h). Supplier shall fully and accurately report any such reduction in price on the invoice or statement, and Facility shall appropriately reflect it in any cost report or claim it files, as required by that regulation.",
      "Supplier represents that neither it nor any of its employees is excluded from participation in any federal health care program, and shall notify Facility immediately if that representation ceases to be true.",
    ],
  },
  hipaa: {
    title: "PRIVACY AND SECURITY",
    body: [
      "To the extent Supplier receives, creates, maintains or transmits protected health information on behalf of Facility, Supplier shall comply with the Business Associate Agreement attached to this Agreement and with the privacy and security rules issued under the Health Insurance Portability and Accountability Act.",
      "Supplier shall not access any Facility information system except as Facility authorizes in writing, and shall report any security incident involving Facility information within five Business Days after discovery.",
    ],
  },
  termination: {
    title: "TERMINATION",
    body: [
      "Either party may terminate this Agreement upon written notice if the other party materially breaches this Agreement and fails to cure the breach within thirty days after receiving written notice describing it in reasonable detail.",
      "Facility may terminate this Agreement without cause upon ninety days' written notice to Supplier. Termination does not relieve either party of any obligation that accrued before the effective date of termination.",
    ],
  },
  forceMajeure: {
    title: "FORCE MAJEURE",
    body: [
      "Neither party is liable for any failure or delay in performance caused by events beyond its reasonable control, including acts of God, war, terrorism, epidemic, governmental action, or labor disputes not involving the affected party's own employees, provided the affected party gives prompt notice and uses diligent efforts to resume performance.",
      "If Supplier cannot supply a Product for more than thirty days because of such an event, Facility may purchase substitute products from another source without breaching this Agreement.",
    ],
  },
  notices: {
    title: "NOTICES",
    body: [
      "All notices under this Agreement must be in writing and are effective when delivered by hand, one Business Day after deposit with a national overnight courier, or three Business Days after mailing by certified mail, return receipt requested, to the address of the receiving party set out on the signature page, or to such other address as a party designates by notice.",
      "A copy of any notice to Facility must also be sent to the attention of its Director of Materials Management and to its General Counsel.",
    ],
  },
  governingLaw: {
    title: "GOVERNING LAW AND DISPUTES",
    body: [
      "This Agreement is governed by the laws of the State in which Facility is located, without regard to its conflict of laws principles. The parties shall first attempt to resolve any dispute through good-faith negotiation between executives with authority to settle it.",
      "If a dispute is not resolved within thirty days, either party may bring an action in the state or federal courts located in the county in which Facility is located, and each party consents to the jurisdiction of those courts.",
    ],
  },
  assignment: {
    title: "ASSIGNMENT",
    body: [
      "Supplier may not assign or delegate this Agreement or any right or obligation under it, by operation of law or otherwise, without the prior written consent of Facility. Any attempted assignment without that consent is void.",
      "Facility may assign this Agreement to any Affiliate or to any successor to all or substantially all of its business upon written notice to Supplier.",
    ],
  },
  audit: {
    title: "RECORDS AND AUDIT",
    body: [
      "Supplier shall keep complete and accurate records relating to this Agreement for at least six years after its expiration and shall make them available to Facility or its auditors upon reasonable notice during normal business hours.",
      "Until four years after the furnishing of services under this Agreement, Supplier shall make available to the Secretary of Health and Human Services and the Comptroller General the books, documents and records necessary to verify the nature and extent of those costs, as required by 42 U.S.C. 1395x(v)(1)(I).",
    ],
  },
  miscellaneous: {
    title: "MISCELLANEOUS",
    body: [
      "This Agreement, including its Exhibits, is the entire agreement of the parties on its subject matter and supersedes all prior proposals, negotiations and understandings. It may be amended only by a writing signed by both parties.",
      "If any provision is held unenforceable, the remaining provisions remain in effect. No waiver is effective unless in writing, and no failure to enforce a provision is a waiver of it. The parties are independent contractors. This Agreement may be signed in counterparts, each of which is an original.",
    ],
  },
  training: {
    title: "TRAINING AND IN-SERVICE",
    body: [
      "Supplier shall provide in-service education on the proper use of the Products to Facility clinical staff at times reasonably requested by Facility, at no additional charge, including at the start of the term and whenever a new Product is introduced.",
      "Supplier representatives shall comply with Facility's vendor credentialing policy, shall check in through Facility's vendor management system on each visit, and shall not enter any patient care area without the express permission of the responsible department manager.",
    ],
  },
  installation: {
    title: "INSTALLATION AND ACCEPTANCE",
    body: [
      "Supplier shall deliver, rig, install and calibrate the Equipment at the site Facility designates and shall complete installation within the period stated in the installation plan agreed by the parties. Supplier shall remove all packaging and debris from the site.",
      "The Equipment is accepted when Supplier demonstrates that it performs in accordance with the published specifications and the acceptance test protocol, and Facility signs the acceptance certificate, which Facility shall not unreasonably withhold.",
    ],
  },
  sitePrep: {
    title: "SITE PREPARATION",
    body: [
      "Supplier shall provide site planning drawings, room layout, shielding requirements, power and cooling specifications, and a site readiness checklist no later than ninety days before the scheduled delivery.",
      "Facility is responsible for completing construction and utilities in accordance with those drawings. Supplier shall inspect the site before delivery and shall notify Facility in writing of any deficiency that would prevent installation.",
    ],
  },
  uptime: {
    title: "SERVICE AND UPTIME",
    body: [
      "During the warranty period Supplier shall provide all preventive maintenance, corrective repair, parts and labor, and software updates necessary to keep the Equipment operating in accordance with its specifications, with on-site response within four hours of a service call.",
      "Supplier shall maintain the Equipment so that it is available for clinical use at least ninety-seven percent of scheduled operating hours, measured monthly, and shall report availability to Facility each month.",
    ],
  },
  specs: {
    title: "TECHNICAL SPECIFICATIONS",
    body: [
      "Magnet: 1.5 tesla superconducting, 70 centimeter patient bore, zero helium boil-off design. Gradient system: 45 millitesla per meter amplitude and 200 tesla per meter per second slew rate on each axis.",
      "Radio frequency system: 16-channel digital receive architecture with integrated posterior array. Patient table: 227 kilogram weight limit with detachable cradle. Software: current clinical release with diffusion, perfusion and spectroscopy packages.",
      "Environmental: operating room temperature 18 to 24 degrees Celsius, relative humidity 30 to 60 percent non-condensing.",
    ],
  },
  baa: {
    title: "BUSINESS ASSOCIATE AGREEMENT",
    body: [
      "Business Associate shall not use or disclose protected health information other than as permitted or required by the Agreement or as required by law, and shall use appropriate administrative, physical and technical safeguards to prevent any other use or disclosure.",
      "Business Associate shall report to Covered Entity any use or disclosure not provided for by this Agreement, including any breach of unsecured protected health information, ensure that any subcontractor agrees to the same restrictions, and return or destroy all protected health information at termination where feasible.",
    ],
  },
}

let sectionCounter = 0

function boilerplatePage(keys: string[], heading?: string): EvalPage {
  const paras: string[] = []
  for (const k of keys) {
    const s = SECTIONS[k]!
    sectionCounter += 1
    paras.push(`${sectionCounter}. ${s.title}.`, ...s.body)
  }
  const lines = wrap(paras)
  return { kind: `boilerplate:${keys.join("+")}`, lines: heading ? [heading, "", ...lines] : lines, terms: false, facts: false }
}

function boilerplateRun(keys: string[][]): EvalPage[] {
  return keys.map((k) => boilerplatePage(k))
}

function signaturePage(vendorLegal: string, facility: string): EvalPage {
  return {
    kind: "signature",
    lines: [
      "IN WITNESS WHEREOF, the parties have signed this Agreement by their duly",
      "authorized representatives.",
      "",
      vendorLegal.toUpperCase(),
      "By: ______________________________",
      "Name: Jordan Ellis",
      "Title: Vice President, Contracting",
      "Address: 1200 Commerce Parkway, Suite 400",
      "",
      facility.toUpperCase(),
      "By: ______________________________",
      "Name: Morgan Reyes",
      "Title: Chief Financial Officer",
      "Address: 88 Harbor View Drive",
      "",
      "Exhibits follow this page.",
    ],
    terms: false,
    facts: false,
  }
}

function priceListPages(prefix: string, category: string, pageCount: number, seed: number): EvalPage[] {
  const items = ["screw", "plate", "anchor", "blade", "drape", "sponge", "catheter", "suture", "glove", "stapler", "reload", "cannula"]
  const uoms = ["EA", "BX", "CS"]
  const pages: EvalPage[] = []
  let s = seed
  const rand = () => {
    s = (s * 1103515245 + 12345) % 2147483648
    return s / 2147483648
  }
  for (let p = 0; p < pageCount; p++) {
    const lines = [
      `EXHIBIT A - PRODUCT PRICING (${category}) - continued, page ${p + 1} of ${pageCount}`,
      "",
      "Item No.       Description                              UOM      Contract Price",
    ]
    for (let r = 0; r < 30; r++) {
      const sku = `${prefix}-${String(10000 + Math.floor(rand() * 89999))}`
      const item = items[Math.floor(rand() * items.length)]!
      const size = `${Math.floor(rand() * 40) + 2}mm`
      const uom = uoms[Math.floor(rand() * uoms.length)]!
      const price = (rand() * 900 + 4).toFixed(2)
      lines.push(`${sku.padEnd(15)}${`${category} ${item}, ${size}`.padEnd(41)}${uom.padEnd(9)}$${price}`)
    }
    pages.push({ kind: "pricing", lines, terms: true, facts: false })
  }
  return pages
}

function resetSections() {
  sectionCounter = 0
}

function strykerMsa(): EvalDoc {
  resetSections()
  const truth: DocTruth = {
    vendor: "Stryker",
    contractNumber: "STK-MSA-2026-114",
    effectiveDate: "2026-02-01",
    expirationDate: "2029-01-31",
    totalValue: 4_800_000,
    tiers: [
      { min: 0, type: "percent", value: 1 },
      { min: 1_000_000, type: "percent", value: 2 },
      { min: 2_000_000, type: "percent", value: 3 },
    ],
  }
  const cover: EvalPage = {
    kind: "cover",
    lines: [
      "MASTER PRODUCT PURCHASE AGREEMENT",
      "Agreement No. STK-MSA-2026-114",
      "",
      "This Master Product Purchase Agreement (\"Agreement\") is entered into by and",
      "between Stryker Corporation (\"Supplier\") and Lighthouse Surgical Center",
      "(\"Facility\").",
      "",
      "Effective Date: February 1, 2026",
      "Expiration Date: January 31, 2029",
      "Estimated aggregate purchases over the term: $4,800,000",
      "",
      "Products: orthopedic trauma implants, power tools and related disposables,",
      "as listed in Exhibit A. Rebates are as set forth in Exhibit B.",
      "",
      ...wrap([
        "The parties agree to the following terms and conditions, which apply to every purchase of Products by Facility during the term of this Agreement.",
      ]),
    ],
    terms: false,
    facts: true,
    truth: {
      vendor: "Stryker",
      contractNumber: "STK-MSA-2026-114",
      effectiveDate: "2026-02-01",
      expirationDate: "2029-01-31",
      totalValue: 4_800_000,
    },
  }
  const rebate: EvalPage = {
    kind: "rebate-tiers",
    lines: [
      "EXHIBIT B - PERFORMANCE REBATE",
      "",
      ...wrap([
        "Supplier shall pay Facility an annual rebate calculated on Facility's eligible net purchases of Products during each contract year, at the rate for the highest tier achieved, applied to all eligible purchases in that year.",
      ]),
      "Tier     Annual Eligible Purchases           Rebate",
      "1        $0 - $999,999                       1.0%",
      "2        $1,000,000 - $1,999,999             2.0%",
      "3        $2,000,000 and above                3.0%",
      "",
      ...wrap([
        "Rebates are paid by check within sixty days after the end of each contract year, together with a statement of eligible purchases by Product.",
      ]),
    ],
    terms: true,
    facts: false,
    truth: { tiers: truth.tiers },
  }
  const pages: EvalPage[] = [
    cover,
    ...boilerplateRun([["definitions"], ["ordering", "title"], ["warranty"], ["recalls", "insurance"], ["indemnification"], ["confidentiality"], ["compliance"], ["hipaa", "forceMajeure"], ["termination"]]),
    ...boilerplateRun([["notices"], ["governingLaw"], ["assignment"], ["audit"], ["training"], ["miscellaneous"], ["recalls"], ["insurance"], ["forceMajeure"], ["confidentiality"]]),
    signaturePage("Stryker Corporation", "Lighthouse Surgical Center"),
    ...priceListPages("STK", "trauma", 8, 7),
    rebate,
    boilerplatePage(["baa"], "EXHIBIT C - BUSINESS ASSOCIATE AGREEMENT"),
    boilerplatePage(["hipaa"]),
  ]
  return { name: "stryker-msa", scanned: false, pages, truth }
}

const MEDTRONIC_CATEGORIES = [
  "Thoracolumbar fixation systems",
  "Cervical plates and screws",
  "Interbody fusion devices",
  "Bone graft substitutes and biologics",
  "Spinal cord stimulation leads",
  "Kyphoplasty kits",
  "Navigation-enabled instruments",
]

function coveredCategoriesPage(): EvalPage {
  return {
    kind: "covered-categories",
    lines: [
      "EXHIBIT A - COVERED PRODUCT CATEGORIES",
      "",
      ...MEDTRONIC_CATEGORIES,
      "Procedures: CPT 22612, 22630, 22633, 22840, 22842, 63650",
    ],
    terms: false,
    facts: false,
    scope: true,
    truth: { productCategories: MEDTRONIC_CATEGORIES },
  }
}

function medtronicProse(): EvalDoc {
  resetSections()
  const truth: DocTruth = {
    vendor: "Medtronic",
    contractNumber: "MDT-SP-4471",
    effectiveDate: "2026-04-01",
    expirationDate: "2029-03-31",
    tiers: [
      { min: 400_000, type: "percent", value: 3 },
      { min: 900_000, type: "percent", value: 5 },
    ],
    productCategories: MEDTRONIC_CATEGORIES,
  }
  const cover: EvalPage = {
    kind: "cover",
    lines: [
      "SPINE PRODUCTS PURCHASE AGREEMENT",
      "Agreement #MDT-SP-4471",
      "",
      ...wrap([
        "This Spine Products Purchase Agreement is made by and between Medtronic USA, Inc. (\"Supplier\") and Lighthouse Surgical Center (\"Facility\"). The term of this Agreement is set out in Section 12. Supplier's incentive obligations are set out in Section 18.",
        "Supplier agrees to sell, and Facility agrees to purchase, spinal fixation implants, biologics and related instruments on the terms and conditions set out below.",
      ]),
    ],
    terms: false,
    facts: true,
    truth: { vendor: "Medtronic", contractNumber: "MDT-SP-4471" },
  }
  const termPage: EvalPage = {
    kind: "term-dates",
    lines: [
      ...wrap([
        "12. TERM. This Agreement commences on April 1, 2026 and ends on March 31, 2029, unless terminated earlier under this Agreement. The parties may extend the term by written amendment signed by both parties.",
      ]),
      ...boilerplatePage(["termination"]).lines,
    ],
    terms: false,
    facts: true,
    truth: { effectiveDate: "2026-04-01", expirationDate: "2029-03-31" },
  }
  const incentive: EvalPage = {
    kind: "rebate-prose",
    lines: [
      ...boilerplatePage(["assignment"]).lines,
      ...wrap([
        "18. GROWTH INCENTIVE. Facility shall receive a rebate equal to three percent (3%) of Net Purchases exceeding $400,000 and five percent (5%) of Net Purchases exceeding $900,000 during each Agreement Year, paid within ninety days after the end of the Agreement Year.",
      ]),
      ...boilerplatePage(["forceMajeure"]).lines,
    ],
    terms: true,
    facts: false,
    truth: { tiers: truth.tiers },
  }
  const pages: EvalPage[] = [
    cover,
    ...boilerplateRun([["definitions"], ["ordering"], ["title"], ["warranty"], ["recalls"], ["indemnification"], ["insurance"], ["confidentiality"], ["compliance"]]),
    boilerplatePage(["hipaa"]),
    termPage,
    ...boilerplateRun([["notices"], ["governingLaw"], ["audit"], ["training"], ["miscellaneous"]]),
    incentive,
    boilerplatePage(["recalls"]),
    boilerplatePage(["insurance"]),
    ...boilerplateRun([["warranty"], ["indemnification"], ["confidentiality"]]),
    coveredCategoriesPage(),
    ...boilerplateRun([["title"], ["baa"], ["audit"], ["notices"]]),
    signaturePage("Medtronic USA, Inc.", "Lighthouse Surgical Center"),
  ]
  return { name: "medtronic-prose", scanned: false, pages, truth }
}

function intuitiveTieIn(): EvalDoc {
  resetSections()
  const truth: DocTruth = {
    vendor: "Intuitive",
    contractNumber: "IS-TI-2026-09",
    effectiveDate: "2026-05-01",
    expirationDate: "2030-04-30",
    totalValue: 2_600_000,
    capitalCost: 1_950_000,
    tiers: [
      { min: 650_000, type: "percent", value: 1 },
      { min: 800_000, type: "percent", value: 2 },
    ],
  }
  const cover: EvalPage = {
    kind: "cover",
    lines: [
      "CAPITAL PLACEMENT AND INSTRUMENT COMMITMENT AGREEMENT",
      "Intuitive Surgical, Inc. | Lighthouse Surgical Center | Ref. IS-TI-2026-09",
      "Effective: 2026-05-01        Expires: 2030-04-30",
      "",
      ...wrap([
        "Intuitive Surgical, Inc. (\"Supplier\") places the robotic surgical system described in Schedule 1 at Lighthouse Surgical Center (\"Facility\") in exchange for Facility's commitment to purchase instruments and accessories as set out in Schedule 2.",
      ]),
    ],
    terms: false,
    facts: true,
    truth: { vendor: "Intuitive", contractNumber: "IS-TI-2026-09", effectiveDate: "2026-05-01", expirationDate: "2030-04-30" },
  }
  const capital: EvalPage = {
    kind: "capital",
    lines: [
      "SCHEDULE 1 - CAPITAL PLACEMENT",
      "",
      ...wrap([
        "One da Vinci Xi system with dual console, valued at $1,950,000, is placed at the Facility at no upfront cost. The system value is paid down through instrument purchases over a term of 4 years. No interest is charged on the unpaid balance.",
        "Title to the system passes to Facility when cumulative qualifying instrument purchases equal the system value.",
      ]),
    ],
    terms: true,
    facts: false,
    truth: { capitalCost: 1_950_000 },
  }
  const commitment: EvalPage = {
    kind: "commitment",
    lines: [
      "SCHEDULE 2 - PURCHASE COMMITMENT",
      "",
      ...wrap([
        "Facility commits to purchase $650,000 of instruments and accessories in each contract year. Total commitment over the term: $2,600,000.",
        "If Facility's purchases in a contract year fall short of the annual commitment, Facility shall pay the shortfall within sixty days after the end of that contract year.",
      ]),
    ],
    terms: true,
    facts: true,
    truth: { totalValue: 2_600_000 },
  }
  const payTiming: EvalPage = {
    kind: "rebate-payment-timing",
    lines: [
      ...boilerplatePage(["audit"]).lines,
      ...wrap([
        "REBATE PAYMENT. Rebates earned under Schedule 3 are paid as a credit memo against future instrument invoices within sixty days after the end of each contract year, and any credit remaining at expiration is paid by check.",
      ]),
    ],
    terms: true,
    facts: false,
  }
  const rebate: EvalPage = {
    kind: "rebate-tiers",
    lines: [
      "SCHEDULE 3 - REBATE SCHEDULE",
      "",
      "Annual Instrument Spend        Rebate",
      "$650,000 - $799,999            1.0%",
      "$800,000 and above             2.0%",
      "",
      ...wrap(["The rebate rate applies to all instrument spend in the contract year once the tier is reached."]),
    ],
    terms: true,
    facts: false,
    truth: { tiers: truth.tiers },
  }
  const pages: EvalPage[] = [
    cover,
    ...boilerplateRun([["definitions"], ["installation"], ["sitePrep"], ["training"], ["uptime"], ["warranty"], ["recalls"]]),
    capital,
    commitment,
    ...boilerplateRun([["indemnification"], ["insurance"], ["confidentiality"], ["compliance"], ["hipaa"]]),
    payTiming,
    ...boilerplateRun([["termination"], ["forceMajeure"], ["notices"], ["governingLaw"]]),
    rebate,
    boilerplatePage(["miscellaneous"]),
    signaturePage("Intuitive Surgical, Inc.", "Lighthouse Surgical Center"),
    boilerplatePage(["baa"], "EXHIBIT - BUSINESS ASSOCIATE AGREEMENT"),
  ]
  return { name: "intuitive-tie-in", scanned: false, pages, truth }
}

function cardinalPricing(): EvalDoc {
  resetSections()
  const truth: DocTruth = {
    vendor: "Cardinal",
    contractNumber: "CAH-PA-2026-311",
    effectiveDate: "2027-01-01",
    expirationDate: "2027-12-31",
    tiers: [],
  }
  const cover: EvalPage = {
    kind: "cover",
    lines: [
      "PRICING AGREEMENT",
      "Cardinal Health - Lighthouse Surgical Center",
      "Price Agreement Number: CAH-PA-2026-311",
      "Prices effective January 1, 2027 through December 31, 2027.",
      "",
      ...wrap([
        "Cardinal Health, Inc. (\"Distributor\") agrees to sell the medical-surgical supplies listed in Exhibit A to Lighthouse Surgical Center at the contract prices stated there. Prices are fixed for the term. This agreement provides no rebates, incentives or volume commitments.",
      ]),
    ],
    terms: true,
    facts: true,
    truth: { vendor: "Cardinal", contractNumber: "CAH-PA-2026-311", effectiveDate: "2027-01-01", expirationDate: "2027-12-31" },
  }
  const pages: EvalPage[] = [
    cover,
    ...boilerplateRun([["ordering", "title"], ["warranty", "recalls"], ["confidentiality", "notices"]]),
    ...priceListPages("CH", "med-surg", 24, 11),
    signaturePage("Cardinal Health, Inc.", "Lighthouse Surgical Center"),
    boilerplatePage(["miscellaneous"]),
  ]
  return { name: "cardinal-pricing", scanned: false, pages, truth }
}

function geCapital(): EvalDoc {
  resetSections()
  const truth: DocTruth = {
    vendor: "GE",
    contractNumber: "GEHC-MR-55120",
    effectiveDate: "2026-09-01",
    expirationDate: "2031-08-01",
    capitalCost: 1_840_000,
    tiers: [],
  }
  const cover: EvalPage = {
    kind: "cover",
    lines: [
      "EQUIPMENT PURCHASE AND FINANCING AGREEMENT",
      "Contract #: GEHC-MR-55120",
      "Seller: GE HealthCare",
      "Buyer: Lighthouse Surgical Center",
      "Effective Date: September 1, 2026",
      "",
      ...wrap([
        "GE HealthCare (\"Seller\") agrees to sell and Lighthouse Surgical Center (\"Buyer\") agrees to purchase the magnetic resonance imaging system described in Schedule A, on the financing terms in Schedule B and the terms and conditions below.",
      ]),
    ],
    terms: false,
    facts: true,
    truth: { vendor: "GE", contractNumber: "GEHC-MR-55120", effectiveDate: "2026-09-01" },
  }
  const financing: EvalPage = {
    kind: "capital-financing",
    lines: [
      "SCHEDULE B - PRICE AND FINANCING",
      "",
      "Equipment: One (1) SIGNA 1.5T MRI system, installed.",
      "Purchase Price: $1,840,000",
      "Down Payment due at signing: $184,000",
      "",
      ...wrap([
        "The balance is financed over sixty (60) equal monthly payments at a fixed interest rate of 4.5% per annum. Final payment is due August 1, 2031, which is the end of this Agreement.",
        "This Agreement contains no rebate, volume, or consumable purchase terms.",
      ]),
    ],
    terms: true,
    facts: true,
    truth: { capitalCost: 1_840_000, expirationDate: "2031-08-01" },
  }
  const specs = (title: string): EvalPage => ({ ...boilerplatePage(["specs"], title), kind: "specs" })
  const pages: EvalPage[] = [
    cover,
    specs("SCHEDULE A - EQUIPMENT DESCRIPTION"),
    specs("SCHEDULE A - EQUIPMENT DESCRIPTION (continued)"),
    financing,
    ...boilerplateRun([["sitePrep"], ["installation"], ["uptime"], ["warranty"], ["training"], ["indemnification"]]),
    ...boilerplateRun([["insurance"], ["confidentiality"], ["compliance"], ["hipaa"], ["termination"], ["forceMajeure"], ["notices"], ["governingLaw"], ["assignment"], ["audit"]]),
    ...boilerplateRun([["miscellaneous"], ["recalls"], ["sitePrep"], ["uptime"], ["baa"]]),
    signaturePage("GE HealthCare", "Lighthouse Surgical Center"),
  ]
  return { name: "ge-capital", scanned: false, pages, truth }
}

function zimmerScanned(): EvalDoc {
  resetSections()
  const truth: DocTruth = {
    vendor: "Zimmer",
    contractNumber: "ZB-FR-8812",
    effectiveDate: "2026-03-15",
    expirationDate: "2028-03-14",
    tiers: [
      { min: 250_000, type: "fixed", value: 10_000 },
      { min: 500_000, type: "fixed", value: 30_000 },
    ],
  }
  const cover: EvalPage = {
    kind: "cover",
    lines: [
      "REBATE AGREEMENT",
      "Agreement No. ZB-FR-8812",
      "Between Zimmer Biomet (\"Supplier\") and Lighthouse Surgical Center (\"Facility\")",
      "Term: 03/15/2026 through 03/14/2028",
      "",
      ...wrap(["Covered Products: knee and hip arthroplasty implants listed in Schedule A. The annual performance rebate is set out in Section 14."]),
    ],
    terms: false,
    facts: true,
    truth: { vendor: "Zimmer", contractNumber: "ZB-FR-8812", effectiveDate: "2026-03-15", expirationDate: "2028-03-14" },
  }
  const rebate: EvalPage = {
    kind: "rebate-tiers",
    lines: [
      "14. ANNUAL PERFORMANCE REBATE",
      "",
      ...wrap(["For each contract year, Supplier pays Facility a lump-sum rebate based on eligible purchases during that year:"]),
      "   Level 1: purchases of $250,000 to $499,999 - flat rebate of $10,000",
      "   Level 2: purchases of $500,000 or more - flat rebate of $30,000",
      "",
      ...wrap(["Purchases under $250,000 earn no rebate. Rebates are paid by check within 45 days after the end of each contract year."]),
    ],
    terms: true,
    facts: false,
    truth: { tiers: truth.tiers },
  }
  const pages: EvalPage[] = [
    cover,
    ...boilerplateRun([["definitions"], ["ordering"], ["title"], ["warranty"], ["recalls"], ["indemnification"], ["insurance"], ["confidentiality"], ["compliance"]]),
    ...boilerplateRun([["hipaa"], ["termination"]]),
    rebate,
    ...boilerplateRun([["forceMajeure"], ["notices"], ["governingLaw"], ["assignment"], ["audit"], ["miscellaneous"], ["training"]]),
    signaturePage("Zimmer Biomet", "Lighthouse Surgical Center"),
    boilerplatePage(["baa"], "SCHEDULE B - BUSINESS ASSOCIATE AGREEMENT"),
  ]
  return { name: "zimmer-scanned", scanned: true, pages, truth }
}

export function chunkEvalDocs(): EvalDoc[] {
  return [strykerMsa(), medtronicProse(), intuitiveTieIn(), cardinalPricing(), geCapital(), zimmerScanned()]
}
