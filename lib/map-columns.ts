interface TargetField {
  key: string
  label: string
  required: boolean
}

const ALIASES: Record<string, string[]> = {
  vendorItemNo: [
    "vendoritemno", "vendoritemnumber", "vendoritem", "supplieritemno",
    "supplieritemnumber", "itemno", "itemnumber", "itemid", "sku",
    "partno", "partnumber", "productno", "productnumber", "catalogno",
    "catalognumber", "vendorpartno", "vendorpartnumber", "supplierpart",
    "productrefnumber", "productref", "refnumber", "refno",
    "catalogitem", "catalogitemno", "catalog",
    "referencenumber", "referenceno", "reference",
  ],
  productDescription: [
    "productdescription", "description", "desc", "itemdescription",
    "itemdesc", "productname", "product", "item", "name", "materialdesc",
  ],
  manufacturerNo: [
    "manufacturerno", "manufacturernumber", "mfgno", "mfgnumber",
    "manufacturer", "mfg", "mfrid", "mfrno", "manufacturerpartno",
    "manufacturerpartnumber", "mfrcatalogno", "mfgcatalogno",
  ],
  listPrice: [
    "listprice", "list", "msrp", "retailprice", "retail",
    "suggestedprice", "baseprice",
  ],
  contractPrice: [
    "contractprice", "contract", "negotiatedprice", "negotiatedunitprice",
    "netprice", "price", "unitprice", "cost", "unitcost", "saleprice",
  ],
  effectiveDate: [
    "effectivedate", "effective", "startdate", "start", "begindate",
    "validfrom", "datefrom", "contractstart",
  ],
  expirationDate: [
    "expirationdate", "expiration", "enddate", "end", "expdate",
    "validto", "dateto", "expirydate", "expiry", "validuntil",
    "contractend",
  ],
  category: [
    "category", "cat", "productcategory", "itemcategory",
    "department", "dept", "group", "productgroup", "productline",
    "segment", "productcatgory", "producttype", "classification",
    "division",
  ],
  uom: [
    "uom", "unitofmeasure", "unit", "measure", "um", "uofm",
    "packsize", "packaging", "pkg",
  ],
  inventoryNumber: [
    "inventorynumber", "inventoryno", "invno", "invnumber",
    "itemno", "itemnumber", "sku",
    "productrefnumber", "productref", "refnumber", "refno",
    "productnumber", "productno",
    "vendoritemnumber", "vendoritemno", "vendoritem",
    "supplieritemno", "supplieritemnumber",
    "catalogno", "catalognumber",
  ],
  inventoryDescription: [
    "inventorydescription", "description", "desc",
    "itemdescription", "itemdesc", "productdescription",
    "productname", "productdesc",
  ],
  vendorName: [
    "vendorname", "vendor", "suppliername", "supplier",
    "vendorsuppliername", "suppliervendorname",
  ],
  unitCost: [
    "unitcost", "unitprice", "cost", "price", "eachprice",
  ],
  extendedPrice: [
    "extendedprice", "extprice", "extendedcost", "totalcost",
    "totalprice", "lineamount", "linetotal", "amount",
  ],
  quantity: [
    "quantity", "qty", "units", "count",
    "quantityordered", "qtyordered", "orderedquantity",
  ],
  transactionDate: [
    "transactiondate", "date", "invoicedate", "orderdate",
    "txndate", "purchasedate",
    "dateordered", "ordereddate",
  ],
  carveOut: [
    "carveout", "carve_out", "excluded", "exempt", "carved_out",
    "exclusion", "is_excluded", "carve",
  ],
  poNumber: [
    "ponumber", "purchaseordernumber", "ponum", "po", "purchaseorder",
    "ponbr", "poid", "ordernumber", "orderno", "ordernum",
  ],
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "")

export function localMapColumns(
  headers: string[],
  targetFields: TargetField[]
): Record<string, string> {
  const mapping: Record<string, string> = {}
  for (const field of targetFields) {
    let match = headers.find((h) => norm(h) === norm(field.key))
    if (!match) {
      const aliases = ALIASES[field.key] ?? []
      match = headers.find((h) => aliases.includes(norm(h)))
    }
    if (!match) {
      match = headers.find((h) => norm(h) === norm(field.label))
    }
    if (match) mapping[field.key] = match
  }
  return mapping
}

async function aiMapColumns(
  headers: string[],
  targetFields: TargetField[],
  sampleRows: Record<string, string>[]
): Promise<Record<string, string>> {
  const res = await fetch("/api/ai/map-columns", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sourceHeaders: headers,
      targetFields: targetFields.map((f) => ({
        key: f.key,
        label: f.label,
        required: f.required,
      })),
      sampleRows: sampleRows.slice(0, 3),
    }),
  })
  if (!res.ok) throw new Error(`AI mapping failed: ${res.status}`)
  const data = await res.json()
  return data.mapping ?? {}
}

export async function mapColumns(
  headers: string[],
  targetFields: TargetField[],
  sampleRows: Record<string, string>[]
): Promise<Record<string, string>> {
  try {
    const mapping = await aiMapColumns(headers, targetFields, sampleRows)
    const requiredKeys = targetFields.filter((f) => f.required).map((f) => f.key)
    const hasRequired = requiredKeys.every((k) => mapping[k])
    if (hasRequired) return mapping
    const fallback = localMapColumns(headers, targetFields)
    return { ...fallback, ...mapping }
  } catch {
    return localMapColumns(headers, targetFields)
  }
}
