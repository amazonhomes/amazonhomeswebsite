export function formatAgreementDate(value: string | Date) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'America/Detroit',
  }).format(date)
}

export const PURCHASE_AGREEMENT_REQUIRED_FIELDS = [
  { key: 'seller_name', label: 'Seller name', owner: 'Authorized administrator or seller' },
  { key: 'buyer_name', label: 'Buyer', owner: 'Existing offer record' },
  { key: 'property_address', label: 'Subject property address', owner: 'Existing property record' },
  { key: 'legal_description', label: 'Legal description', owner: 'Authorized administrator' },
  { key: 'purchase_price', label: 'Purchase price', owner: 'Existing offer record' },
  { key: 'deposit', label: 'Earnest money deposit', owner: 'Authorized administrator' },
  { key: 'deposit_holder', label: 'Deposit holder', owner: 'Authorized administrator' },
  { key: 'closing_date', label: 'Closing date', owner: 'Authorized administrator' },
  { key: 'title_company', label: 'Title company', owner: 'Authorized administrator' },
  { key: 'inspection_days', label: 'Inspection period', owner: 'Authorized administrator' },
] as const

export function getMissingPurchaseAgreementFields(data: Record<string, unknown>) {
  return PURCHASE_AGREEMENT_REQUIRED_FIELDS.filter(({ key }) => {
    const value = data[key]
    return typeof value !== 'string' || value.trim().length === 0
  })
}

export function isValidAgreementCurrency(value: unknown, allowZero = false) {
  if (typeof value !== 'string') return false
  const normalized = value.trim().replaceAll(',', '').replace(/^\$/, '')
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return false
  const amount = Number(normalized)
  return Number.isFinite(amount) && (allowZero ? amount >= 0 : amount > 0)
}

export function isValidAgreementDate(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function isValidInspectionDays(value: unknown) {
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) return false
  return Number.isSafeInteger(Number(value.trim()))
}
