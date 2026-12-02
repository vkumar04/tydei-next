import type { PrismaClient } from "@/lib/generated/prisma/client"

const VENDOR_PRODUCTS: Record<
  string,
  { description: string; vendorItemNo: string; unitCost: number; category: string }[]
> = {
  Stryker: [
    { description: "Triathlon Total Knee System", vendorItemNo: "STK-TKS-001", unitCost: 4500, category: "Joint Replacement" },
    { description: "Mako SmartRobotics Disposable Kit", vendorItemNo: "STK-MKD-001", unitCost: 850, category: "Joint Replacement" },
    { description: "Accolade II Hip Stem", vendorItemNo: "STK-AHS-001", unitCost: 3200, category: "Joint Replacement" },
    { description: "Trident II Acetabular Shell", vendorItemNo: "STK-TAS-001", unitCost: 2800, category: "Joint Replacement" },
    { description: "X3 Poly Liner", vendorItemNo: "STK-X3L-001", unitCost: 1200, category: "Joint Replacement" },
    { description: "Triathlon Revision Knee System", vendorItemNo: "STK-TRV-001", unitCost: 7800, category: "Joint Replacement" },
    { description: "Triathlon Tibial Baseplate Size 5", vendorItemNo: "STK-TTB-005", unitCost: 1800, category: "Joint Replacement" },
    { description: "Restoris MCK Unicondylar Knee", vendorItemNo: "STK-RMC-001", unitCost: 3400, category: "Joint Replacement" },
    { description: "Navigation Tracking Array", vendorItemNo: "STK-NTA-001", unitCost: 450, category: "Surgical Instruments" },
    { description: "System 8 Power Drill", vendorItemNo: "STK-S8D-001", unitCost: 2200, category: "Surgical Instruments" },
  ],
  "Smith & Nephew": [
    { description: "FAST-FIX 360 Meniscal Repair", vendorItemNo: "SN-FF360-001", unitCost: 650, category: "Sports Medicine" },
    { description: "HEALICOIL Suture Anchor 5.5mm", vendorItemNo: "SN-HC55-001", unitCost: 480, category: "Sports Medicine" },
    { description: "DYONICS Platinum Shaver Blade", vendorItemNo: "SN-DPB-001", unitCost: 320, category: "Arthroscopy" },
    { description: "BIORAPTOR 2.9 Suture Anchor", vendorItemNo: "SN-BR29-001", unitCost: 410, category: "Sports Medicine" },
    { description: "ENDOBUTTON CL Fixation Device", vendorItemNo: "SN-EBCL-001", unitCost: 520, category: "Sports Medicine" },
    { description: "WEREWOLF Coblation Wand", vendorItemNo: "SN-WWC-001", unitCost: 380, category: "Arthroscopy" },
    { description: "DYONICS 25 4mm Arthroscope", vendorItemNo: "SN-D25-4", unitCost: 2200, category: "Arthroscopy" },
    { description: "Q-FIX All-Suture Anchor", vendorItemNo: "SN-QFX-001", unitCost: 460, category: "Sports Medicine" },
  ],
  Medtronic: [
    { description: "PRESTIGE LP Cervical Disc", vendorItemNo: "MDT-PLP-001", unitCost: 6200, category: "Spine" },
    { description: "CD HORIZON SOLERA Spinal System", vendorItemNo: "MDT-SOL-001", unitCost: 8900, category: "Spine" },
    { description: "CERTA Plus Pedicle Screw 6.5x45", vendorItemNo: "MDT-CPS-645", unitCost: 520, category: "Spine" },
    { description: "CAPSTONE PEEK Interbody Spacer", vendorItemNo: "MDT-CAP-001", unitCost: 2100, category: "Spine" },
    { description: "INFUSE Bone Graft Large Kit", vendorItemNo: "MDT-IBG-001", unitCost: 3400, category: "Spine" },
    { description: "VERTEX SELECT Reconstruction System", vendorItemNo: "MDT-VSR-001", unitCost: 7500, category: "Spine" },
    { description: "DIVERGENCE-L Interbody Cage", vendorItemNo: "MDT-DIV-001", unitCost: 2600, category: "Spine" },
    { description: "TSRH 3Dx Spinal System Rod", vendorItemNo: "MDT-TSR-001", unitCost: 950, category: "Spine" },
  ],
  Arthrex: [
    { description: "FiberWire #2 Suture Pack", vendorItemNo: "ART-FW2-001", unitCost: 85, category: "Arthroscopy" },
    { description: "SwiveLock Anchor 5.5mm", vendorItemNo: "ART-SL55-001", unitCost: 420, category: "Sports Medicine" },
    { description: "TightRope RT Implant", vendorItemNo: "ART-TRT-001", unitCost: 580, category: "Sports Medicine" },
    { description: "NanoGraft DBM Putty 5cc", vendorItemNo: "ART-NG5-001", unitCost: 350, category: "Biologics" },
    { description: "BioComposite Corkscrew 5.5mm", vendorItemNo: "ART-BC55-001", unitCost: 395, category: "Arthroscopy" },
    { description: "SpeedBridge Implant System", vendorItemNo: "ART-SBI-001", unitCost: 720, category: "Sports Medicine" },
  ],
  "DePuy Synthes": [
    { description: "ATTUNE Knee System Primary", vendorItemNo: "DPS-ATK-001", unitCost: 4200, category: "Joint Replacement" },
    { description: "PINNACLE Hip System", vendorItemNo: "DPS-PHI-001", unitCost: 3800, category: "Joint Replacement" },
    { description: "SIGMA Fixed Bearing Knee", vendorItemNo: "DPS-SFK-001", unitCost: 3900, category: "Joint Replacement" },
    { description: "ATTUNE Revision Knee System", vendorItemNo: "DPS-ATR-001", unitCost: 8200, category: "Joint Replacement" },
    { description: "3.5mm LCP Plate 8-hole", vendorItemNo: "DPS-LCP-835", unitCost: 890, category: "Trauma" },
    { description: "TFN-ADVANCED Proximal Femoral Nail", vendorItemNo: "DPS-TFN-001", unitCost: 2400, category: "Trauma" },
  ],
  "Integra LifeSciences": [
    { description: "DuraGen Plus Dural Matrix 4x5cm", vendorItemNo: "ILS-DGP-45", unitCost: 1250, category: "Neurosurgery" },
    { description: "DuraMatrix Onlay 6x8cm", vendorItemNo: "ILS-DMO-68", unitCost: 980, category: "Neurosurgery" },
    { description: "CUSA Clarity Ultrasonic Tips", vendorItemNo: "ILS-CCT-001", unitCost: 680, category: "Neurosurgery" },
    { description: "Mayfield Skull Clamp Pins", vendorItemNo: "ILS-MSC-001", unitCost: 95, category: "Neurosurgery" },
  ],
  "Zimmer Biomet": [
    { description: "Persona TKA Primary System", vendorItemNo: "ZB-PTK-001", unitCost: 4800, category: "Joint Replacement" },
    { description: "Vivacit-E Poly Insert", vendorItemNo: "ZB-VEP-001", unitCost: 1100, category: "Joint Replacement" },
    { description: "Taperloc Complete Hip Stem", vendorItemNo: "ZB-TCH-001", unitCost: 2900, category: "Joint Replacement" },
    { description: "G7 Acetabular System", vendorItemNo: "ZB-G7A-001", unitCost: 2600, category: "Joint Replacement" },
    { description: "Oxford Partial Knee System", vendorItemNo: "ZB-OPK-001", unitCost: 3600, category: "Joint Replacement" },
    { description: "Comprehensive Reverse Shoulder", vendorItemNo: "ZB-CRS-001", unitCost: 5200, category: "Joint Replacement" },
  ],
  Conmed: [
    { description: "System 5000 Electrosurgical Generator", vendorItemNo: "CNMD-S5K-001", unitCost: 3500, category: "General Surgery" },
    { description: "AirSeal Trocar 12mm", vendorItemNo: "CNMD-AST-12", unitCost: 290, category: "General Surgery" },
    { description: "Hall 50 Power Instrument", vendorItemNo: "CNMD-H50-001", unitCost: 1800, category: "Surgical Instruments" },
    { description: "Linvatec Shaver Blade 4.5mm", vendorItemNo: "CNMD-LSB-45", unitCost: 245, category: "Arthroscopy" },
    { description: "AirSeal iFS Intelligent Flow System", vendorItemNo: "CNMD-IFS-001", unitCost: 4200, category: "General Surgery" },
  ],
  NuVasive: [
    { description: "Modulus XLIF Cage 18x55mm", vendorItemNo: "NUV-MXC-1855", unitCost: 3200, category: "Spine" },
    { description: "Reline Pedicle Screw System 6.5x50", vendorItemNo: "NUV-RPS-6550", unitCost: 480, category: "Spine" },
    { description: "MAGEC Rod Growth System", vendorItemNo: "NUV-MGR-001", unitCost: 12500, category: "Spine" },
    { description: "CoRoent XL PEEK Cage 14x50", vendorItemNo: "NUV-CXP-1450", unitCost: 2800, category: "Spine" },
  ],
  Hologic: [
    { description: "Genius 3D Mammography Detector", vendorItemNo: "HLG-G3D-001", unitCost: 850, category: "Imaging" },
    { description: "Affirm Prone Biopsy System Needle", vendorItemNo: "HLG-APB-001", unitCost: 320, category: "Diagnostics" },
    { description: "ThinPrep Pap Test Kit (box/50)", vendorItemNo: "HLG-TPP-050", unitCost: 425, category: "Diagnostics" },
  ],
}

const CONTRACT_DISCOUNT_FACTOR = 0.85

export async function seedContractPricing(prisma: PrismaClient): Promise<{
  contracts: number
  rows: number
  skipped: number
}> {
  const contracts = await prisma.contract.findMany({
    where: { status: { in: ["active", "expiring"] } },
    select: {
      id: true,
      name: true,
      contractType: true,
      vendor: { select: { name: true } },
    },
  })

  let totalRows = 0
  let touchedContracts = 0
  let skipped = 0
  for (const c of contracts) {
    const products = VENDOR_PRODUCTS[c.vendor.name]
    if (!products || products.length === 0) {
      skipped += 1
      continue
    }
    await prisma.contractPricing.deleteMany({ where: { contractId: c.id } })
    const data = products.map((p) => ({
      contractId: c.id,
      vendorItemNo: p.vendorItemNo,
      description: p.description,
      category: p.category,
      unitPrice: Number((p.unitCost * CONTRACT_DISCOUNT_FACTOR).toFixed(2)),
      listPrice: p.unitCost,
      uom: "EA",
    }))
    const result = await prisma.contractPricing.createMany({ data })
    totalRows += result.count
    touchedContracts += 1
  }
  console.log(
    `  Contract Pricing: ${totalRows} rows across ${touchedContracts} contracts (${skipped} skipped — vendor not in catalog)`,
  )
  return { contracts: touchedContracts, rows: totalRows, skipped }
}
