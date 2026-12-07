import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { checkRateLimit, clientIp } from '@/lib/rate-limit'
import { validatePhoneField } from '@/lib/phone'
import { parsePurchaseMethod } from '@/lib/rehab'
import { createOfferDraft, offerDraftsAvailable } from '@/lib/offer-drafts'
import {
  ASSIGNMENT_AGREEMENT_VERSION,
  MIN_EARNEST_MONEY,
  MIN_EARNEST_MONEY_MESSAGE,
  buildAssignmentContractData,
} from '@/lib/assignment-agreement-content'
import { isValidAgreementDate } from '@/lib/purchase-agreement-fields'
import { detroitDayKey } from '@/lib/timezone'

/**
 * Offer preparation endpoint.
 *
 * Validates the submitted offer on the server and stores it as a short-lived
 * draft. No row is written to `offers` or `agreements` here: the offer is only
 * created, together with its signed agreement, when the investor signs. An
 * investor who leaves before signing therefore leaves nothing behind.
 */

const MAX = { text: 200, email: 320, phone: 50, notes: 5000 }
const MAX_AMOUNT = 1_000_000_000_000 // $1T sanity ceiling

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : ''
}

function validEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= MAX.email
}

export async function POST(req: Request) {
  const { success } = await checkRateLimit('offer', clientIp(req))
  if (!success) {
    return NextResponse.json(
      { ok: false, error: 'Too many requests. Please wait a moment and try again.' },
      { status: 429 },
    )
  }

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid request.' }, { status: 400 })
  }

  const propertyId = str(body.propertyId, MAX.text)
  const name = str(body.name, MAX.text)
  const email = str(body.email, MAX.email)
  const amountRaw = Number(body.amount)

  if (!propertyId || !name || !validEmail(email)) {
    return NextResponse.json({ ok: false, error: 'Please complete all required fields.' }, { status: 400 })
  }
  if (!Number.isFinite(amountRaw) || amountRaw <= 0 || amountRaw > MAX_AMOUNT) {
    return NextResponse.json({ ok: false, error: 'Enter a valid offer amount.' }, { status: 400 })
  }

  // Phone is required on offers and must be a valid, country-aware number.
  // The client validates the same way; this is the authoritative check.
  const phoneCheck = validatePhoneField(body.phone, { required: true })
  if (!phoneCheck.ok) {
    return NextResponse.json({ ok: false, error: phoneCheck.error }, { status: 400 })
  }

  const purchaseMethod = parsePurchaseMethod(body.purchaseMethod)
  if (!purchaseMethod) {
    return NextResponse.json({ ok: false, error: 'Select a method of purchase.' }, { status: 400 })
  }
  const purchaseMethodOther = purchaseMethod === 'other' ? str(body.purchaseMethodOther, MAX.text) : ''
  if (purchaseMethod === 'other' && !purchaseMethodOther) {
    return NextResponse.json(
      { ok: false, error: 'Please specify your method of purchase.' },
      { status: 400 },
    )
  }
  // Only a number or a plain numeric string is accepted: Number() alone would
  // also coerce booleans, arrays and empty strings into passing values.
  const earnestMoneyRaw =
    typeof body.earnestMoney === 'number'
      ? body.earnestMoney
      : typeof body.earnestMoney === 'string' && /^\d+(\.\d+)?$/.test(body.earnestMoney.trim())
        ? Number(body.earnestMoney)
        : Number.NaN
  if (!Number.isFinite(earnestMoneyRaw) || earnestMoneyRaw < MIN_EARNEST_MONEY) {
    return NextResponse.json({ ok: false, error: MIN_EARNEST_MONEY_MESSAGE }, { status: 400 })
  }
  const earnestMoney = Math.round(earnestMoneyRaw)
  if (earnestMoney > Math.round(amountRaw)) {
    return NextResponse.json(
      { ok: false, error: 'Earnest money cannot be more than the offer amount.' },
      { status: 400 },
    )
  }

  const closingDate = str(body.closingDate, 10)
  const today = detroitDayKey()
  const latestClosing = `${Number(today.slice(0, 4)) + 3}${today.slice(4)}`
  if (!isValidAgreementDate(closingDate) || closingDate < today || closingDate > latestClosing) {
    return NextResponse.json(
      { ok: false, error: 'Choose a closing date that is today or later, within the next 3 years.' },
      { status: 400 },
    )
  }

  const specialTerms = str(body.specialTerms, MAX.notes)

  const supabase = await createClient()

  // The draft belongs to the authenticated investor; ownership is never taken
  // from the request body.
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json(
      { ok: false, error: 'Sign in to submit an offer.' },
      { status: 401 },
    )
  }

  // Authoritative deadline/status gate. The client also hides the CTA past the
  // deadline, but that is cosmetic — this is the real enforcement point, so a
  // crafted request or a client clock skew cannot slip in a late offer. The
  // signing step checks it again before the offer is created.
  const { data: property, error: propError } = await supabase
    .from('properties')
    .select('status, offer_deadline, publication_status, address, city, state, zip')
    .eq('id', propertyId)
    .maybeSingle()

  if (propError || !property) {
    return NextResponse.json({ ok: false, error: 'Property not found.' }, { status: 404 })
  }
  if (property.publication_status !== 'published' || (property.status !== 'available' && property.status !== 'under-contract')) {
    return NextResponse.json(
      { ok: false, error: 'This property is no longer accepting offers.' },
      { status: 409 },
    )
  }
  if (property.offer_deadline && new Date(property.offer_deadline).getTime() <= Date.now()) {
    return NextResponse.json(
      { ok: false, error: 'Offer submission for this property has closed.' },
      { status: 409 },
    )
  }

  if (!offerDraftsAvailable()) {
    return NextResponse.json(
      { ok: false, error: 'Offers are temporarily unavailable. Please try again shortly.' },
      { status: 503 },
    )
  }

  const company = str(body.company, MAX.text)
  const phone = str(phoneCheck.value, MAX.phone)
  const amount = Math.round(amountRaw)
  const propertyAddress = [property.address, property.city, [property.state, property.zip].filter(Boolean).join(' ')]
    .filter(Boolean)
    .join(', ')

    if (!propertyAddress) {
    return NextResponse.json({ ok: false, error: 'This property has no address on file, so an agreement cannot be prepared.' }, { status: 409 })
  }

  try {
    const draft = await createOfferDraft({
      userId: user.id,
      agreementVersion: ASSIGNMENT_AGREEMENT_VERSION,
      offer: {
        propertyId,
        name,
        company,
        email,
        phone,
        amount,
        // The Notes field was removed from the offer form; the column is kept for historical records.
        notes: '',
        purchaseMethod,
        purchaseMethodOther: purchaseMethodOther || null,
        specialTerms: specialTerms || null,
      },
      contractData: buildAssignmentContractData({
        name,
        company,
        email,
        phone,
        amount,
        specialTerms,
        earnestMoney,
        closingDate,
        propertyAddress,
      }),
    })
    return NextResponse.json({ ok: true, draftId: draft.id })
  } catch (cause) {
    console.log('[v0] Offer draft failed:', cause instanceof Error ? cause.message : cause)
    return NextResponse.json({ ok: false, error: 'Could not prepare your offer.' }, { status: 500 })
  }
}
