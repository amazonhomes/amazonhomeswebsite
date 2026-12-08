import { formatAgreementDate, isValidAgreementDate } from '@/lib/purchase-agreement-fields'

/**
 * Official "Real Estate Assignment Agreement" template.
 *
 * The wording below is copied verbatim from the approved document
 * (Amazon Homes RE_Assignment Agreement.docx). It is the single source of truth
 * for both the in-app agreement and the generated PDF, and it is compiled into
 * the app, so production never depends on reading a template file from disk.
 */

export const ASSIGNMENT_AGREEMENT_VERSION = 'assignment-agreement-v1'

/** Default assignor. Replace with the approved legal entity name if it differs. */
export const ASSIGNOR_NAME = ''

export const MIN_EARNEST_MONEY = 5000
export const MIN_EARNEST_MONEY_MESSAGE = 'Earnest money deposit must be at least $5,000.'

export const ASSIGNMENT_CONSENT_TEXT =
  'I have reviewed this Real Estate Assignment Agreement and agree to its terms. I intend my typed name below to serve as my electronic signature.'

export const ASSIGNMENT_TITLE = 'REAL ESTATE ASSIGNMENT AGREEMENT'

export type AssignmentField = 'date' | 'assignor' | 'assignee' | 'address' | 'price' | 'emd' | 'closing' | 'title_company'

export type AssignmentSegment = string | { field: AssignmentField }

export type AssignmentBlock =
  | { kind: 'heading'; text: string }
  | { kind: 'paragraph'; segments: AssignmentSegment[] }
  | { kind: 'stipulations' }

export const ASSIGNMENT_BLOCKS: AssignmentBlock[] = [
  {
    kind: 'paragraph',
    segments: [
      'This AGREEMENT is entered into on this ',
      { field: 'date' },
      ' ("Date") by and between ',
      { field: 'assignor' },
      ' and/or assignees and/or nominees and/or subsidiaries ("Seller") and, ',
      { field: 'assignee' },
      ' heirs, successors, personal representatives and assigns of Buyer(s) ("Buyer").',
    ],
  },
  { kind: 'heading', text: '1. Property and Purchase Price' },
  { kind: 'paragraph', segments: ['Assignor agrees to assign their interest in a purchase contract for the property located at:'] },
  { kind: 'paragraph', segments: ['Property Address: ', { field: 'address' }] },
  { kind: 'paragraph', segments: ['Purchase Price: $', { field: 'price' }] },
  { kind: 'paragraph', segments: ['Buyer pays all closing and transaction costs.'] },
  { kind: 'heading', text: '2. Terms' },
  { kind: 'paragraph', segments: ['Property sold As-Is. No contingencies. All-cash purchase.'] },
  { kind: 'paragraph', segments: ['Buyer may not market or assign this Agreement without written consent.'] },
  { kind: 'paragraph', segments: ["If Seller holds equitable interest, Buyer agrees to assignment of Seller's purchase contract."] },
  { kind: 'heading', text: '3. Earnest Money' },
  {
    kind: 'paragraph',
    segments: [
      'Buyer shall deposit $',
      { field: 'emd' },
      ' as non-refundable Earnest Money to the Title Company by 5PM the following business day after execution. Failure to do so allows Seller to void this Agreement.',
    ],
  },
  { kind: 'heading', text: '4. Closing' },
  { kind: 'paragraph', segments: ['Closing shall occur on or before ', { field: 'closing' }, ', at:'] },
  {
  kind: 'paragraph',
  segments: ['Title Company: ', { field: 'title_company' }],
},
  { kind: 'paragraph', segments: ['Email:      Phone:'] },
  { kind: 'heading', text: '5. Transaction Coordination' },
  {
    kind: 'paragraph',
    segments: [
      'Assignee agrees to pay Assignor a transaction coordination fee of $295 at closing (\u201CTC Fee\u201D). This fee covers administrative and coordination services related to the transaction and is separate from the property\u2019s purchase price.',
    ],
  },
  { kind: 'heading', text: '6. Default & Extensions' },
  {
    kind: 'paragraph',
    segments: [
      'Failure by Buyer to close on time results in termination and forfeiture of Earnest Money. Extension requests must be approved in writing and include a per diem fee of $150 or 0.1% of purchase price per day.',
    ],
  },
  { kind: 'heading', text: '7. Entire Agreement' },
  { kind: 'paragraph', segments: ['This document is the full agreement. Any changes must be in writing and signed by both Parties.'] },
  { kind: 'heading', text: '8. Special Stipulations:' },
  { kind: 'stipulations' },
]

export const ASSIGNOR_BLOCK_TITLE = 'Assignor (Seller):'
export const ASSIGNEE_BLOCK_TITLE = 'Assignee (Buyer):'
export const SIGNATURE_LABELS = ['Signature:', 'Name:', 'Legal Name:', 'Date:'] as const

export type AssignmentContractInput = {
  name?: string | null
  company?: string | null
  email?: string | null
  phone?: string | null
  amount: number | string
  earnestMoney: number | string
  closingDate: string
  specialTerms?: string | null
  propertyAddress: string
}

/**
 * Builds the stored contract data for a new offer. Nothing is defaulted or
 * invented: Special Stipulations stay empty unless the investor entered terms.
 */
export function buildAssignmentContractData(input: AssignmentContractInput) {
  const company = input.company?.trim() ?? ''
  const name = input.name?.trim() ?? ''
  return {
    seller_name: ASSIGNOR_NAME,
    buyer_name: company || name,
    buyer_email: input.email ?? '',
    buyer_company: company,
    buyer_phone: input.phone ?? '',
    property_address: input.propertyAddress,
    purchase_price: String(input.amount),
    deposit: String(input.earnestMoney),
    closing_date: input.closingDate.trim(),
    special_stipulations: input.specialTerms?.trim() ?? '',
  }
}

function text(data: Record<string, unknown>, key: string) {
  const value = data[key]
  return typeof value === 'string' ? value.trim() : ''
}

function money(raw: string) {
  const amount = Number(raw.replace(/^\$/, '').replaceAll(',', ''))
  return raw && Number.isFinite(amount) ? amount.toLocaleString('en-US', { maximumFractionDigits: 2 }) : raw
}

function longDate(day: string) {
  return isValidAgreementDate(day) ? formatAgreementDate(new Date(`${day}T12:00:00Z`)) : day
}

/** Display values for every fillable slot in the template. */
export function assignmentFieldValues(
  data: Record<string, unknown>,
  agreementDate?: string | null,
): Record<AssignmentField, string> {
  return {
    date: agreementDate ? formatAgreementDate(agreementDate) : '',
    assignor: text(data, 'seller_name') || ASSIGNOR_NAME,
    assignee: text(data, 'buyer_name'),
    address: text(data, 'property_address'),
    price: money(text(data, 'purchase_price')),
    emd: money(text(data, 'deposit')),
    closing: longDate(text(data, 'closing_date')),
     title_company: 'Nationwide Title',
    
  }
}

export function assignmentSpecialStipulations(data: Record<string, unknown>) {
  return text(data, 'special_stipulations')
}

/** Canonical template text; its SHA-256 identifies the exact template version used. */
export function assignmentTemplateText() {
  const lines: string[] = [ASSIGNMENT_TITLE]
  for (const block of ASSIGNMENT_BLOCKS) {
    if (block.kind === 'heading') lines.push(block.text)
    else if (block.kind === 'stipulations') lines.push('{{special_stipulations}}')
    else lines.push(block.segments.map((s) => (typeof s === 'string' ? s : `{{${s.field}}}`)).join(''))
  }
  lines.push(ASSIGNOR_BLOCK_TITLE, ...SIGNATURE_LABELS, ASSIGNEE_BLOCK_TITLE, ...SIGNATURE_LABELS)
  return lines.join('\n')
}