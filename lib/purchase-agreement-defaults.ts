export const DEFAULT_ADDITIONAL_TERMS = [
  'Property sold as-is.',
  'Vacant at closing.',
  'Buyer shall pay closing costs.',
  'Buyer to be granted a final walkthrough prior to closing.',
].join('\n')

export type PurchaseContractInput = {
  name?: string | null
  company?: string | null
  email?: string | null
  phone?: string | null
  amount?: number | string | null
  specialTerms?: string | null
  earnestMoney?: number | string | null
  closingDate?: string | null
  propertyAddress: string
  legalDescription?: string | null
}

/**
 * Single source of truth for the contract fields that are pre-filled on every
 * Purchase and Sale Agreement, so the draft review, the legacy review path and
 * the admin draft builder can never drift apart.
 */
export function buildPurchaseContractData(input: PurchaseContractInput) {
  const company = input.company?.trim() ?? ''
  const name = input.name?.trim() ?? ''
  return {
    seller_name: 'Amazon Homes',
    seller_email: '',
    buyer_name: company || name,
    buyer_email: input.email ?? '',
    buyer_company: company,
    buyer_phone: input.phone ?? '',
    property_address: input.propertyAddress,
    legal_description: input.legalDescription ?? '',
    purchase_price: String(input.amount ?? ''),
    deposit: input.earnestMoney != null ? String(input.earnestMoney) : '',
    deposit_holder: 'Speedy Title',
    closing_date: input.closingDate?.trim() ?? '',
    inspection_days: '1',
    title_company: 'Speedy',
    additional_terms: input.specialTerms?.trim() || DEFAULT_ADDITIONAL_TERMS,
  }
}
