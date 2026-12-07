import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { getOfferDraft } from '@/lib/offer-drafts'
import { PURCHASE_AGREEMENT_VERSION } from '@/lib/purchase-agreement'
import { buildPurchaseContractData } from '@/lib/purchase-agreement-defaults'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function signatureDetails(agreementId: string, fallbackSignedAt: string | null) {
  const { data } = await createAdminClient().from('agreement_signatures')
    .select('typed_legal_name,signed_at')
    .eq('agreement_id', agreementId)
    .maybeSingle()
  return {
    signedAt: data?.signed_at ?? fallbackSignedAt,
    typedLegalName: data?.typed_legal_name ?? null,
  }
}

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Sign in to review and sign your agreement.' }, { status: 401 })

 let body: { offerId?: unknown; agreementId?: unknown; draftId?: unknown }
  try { body = await request.json() } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }) }
  
  // A draft is an offer that has been filled in but not yet signed; nothing
  // exists in the database for it. Once it is signed, the draft id becomes the
  // agreement id, so a reload after signing falls through to the lookup below.
  const draftId = typeof body.draftId === 'string' && UUID_RE.test(body.draftId) ? body.draftId : null
  if (draftId) {
    const draft = await getOfferDraft(draftId, user.id)
    if (draft) {
      return NextResponse.json({
        agreementId: draft.id,
        agreementVersion: draft.agreementVersion ?? PURCHASE_AGREEMENT_VERSION,
        status: 'pending_investor',
        contractData: draft.contractData,
        agreementDate: draft.createdAt,
        signedAt: null,
        typedLegalName: null,
      })
    }
  }
  const lookupAgreementId = draftId ?? body.agreementId
  if (typeof lookupAgreementId === 'string' && UUID_RE.test(lookupAgreementId)) {
    const { data: agreement } = await supabase.from('agreements')
      .select('id,status,signing_method,agreement_type,agreement_version,contract_data,created_at,investor_signed_at').eq('id', lookupAgreementId).eq('recipient_user_id', user.id).maybeSingle()
    if (!agreement || (agreement.agreement_type !== 'purchase' && agreement.agreement_type !== 'assignment') || agreement.signing_method !== 'built_in') {
      if (draftId) {
        return NextResponse.json({ error: 'This offer session has expired. Please submit your offer again from the property page.' }, { status: 410 })
      }
      return NextResponse.json({ error: 'Agreement not found for this account.' }, { status: 404 })
    }
    const signature = agreement.status === 'completed'
      ? await signatureDetails(agreement.id, agreement.investor_signed_at)
      : { signedAt: null, typedLegalName: null }
    return NextResponse.json({ agreementId: agreement.id, agreementVersion: agreement.agreement_version ?? PURCHASE_AGREEMENT_VERSION, status: agreement.status, contractData: agreement.contract_data ?? {}, agreementDate: agreement.created_at, ...signature })
  }
  if (typeof body.offerId !== 'string' || !UUID_RE.test(body.offerId)) {
    return NextResponse.json({ error: 'A valid offer is required.' }, { status: 400 })
  }

  const { data: offer, error: offerError } = await supabase.from('offers')
    .select('id,property_id,user_id,name,email,company,phone,amount,notes,purchase_method,purchase_method_other,special_terms')
    .eq('id', body.offerId).eq('user_id', user.id).maybeSingle()
  if (offerError || !offer) return NextResponse.json({ error: 'Offer not found for this account.' }, { status: 404 })

  const { data: property, error: propertyError } = await supabase.from('properties')
    .select('id,address,city,state,zip')
    .eq('id', offer.property_id).maybeSingle()
  if (propertyError || !property) return NextResponse.json({ error: 'Property details are unavailable.' }, { status: 404 })

  const admin = createAdminClient()
  const { data: existing, error: existingError } = await admin.from('agreements')
    .select('id,status,signing_method,contract_data,created_at,investor_signed_at')
    .eq('offer_id', offer.id).eq('agreement_type', 'purchase').eq('signing_method', 'built_in').maybeSingle()
  if (existingError) return NextResponse.json({ error: 'Unable to prepare your agreement.' }, { status: 500 })
  if (existing) {
    const signature = existing.status === 'completed'
      ? await signatureDetails(existing.id, existing.investor_signed_at)
      : { signedAt: null, typedLegalName: null }
    return NextResponse.json({ agreementId: existing.id, status: existing.status, contractData: existing.contract_data ?? {}, agreementDate: existing.created_at, ...signature })
  }

  const propertyAddress = [property.address, property.city, [property.state, property.zip].filter(Boolean).join(' ')]
    .filter(Boolean)
    .join(', ')
  const contractData = buildPurchaseContractData({
    name: offer.name,
    company: offer.company,
    email: offer.email,
    phone: offer.phone,
    amount: offer.amount,
    specialTerms: offer.special_terms,
    propertyAddress,
  })
  const { data: agreement, error } = await admin.from('agreements').insert({
    offer_id: offer.id,
    property_id: offer.property_id,
    agreement_type: 'purchase',
    recipient_user_id: user.id,
    recipient_email: user.email ?? offer.email,
    status: 'pending_investor',
    signing_method: 'built_in',
    agreement_version: PURCHASE_AGREEMENT_VERSION,
    contract_data: contractData,
    created_by: null,
  }).select('id,status,contract_data,created_at').single()

  if (error || !agreement) {
    const { data: concurrent } = await admin.from('agreements')
      .select('id,status,contract_data,created_at,investor_signed_at').eq('offer_id', offer.id).eq('agreement_type', 'purchase').eq('signing_method', 'built_in').maybeSingle()
    if (concurrent) {
      const signature = concurrent.status === 'completed'
        ? await signatureDetails(concurrent.id, concurrent.investor_signed_at)
        : { signedAt: null, typedLegalName: null }
      return NextResponse.json({ agreementId: concurrent.id, status: concurrent.status, contractData: concurrent.contract_data ?? {}, agreementDate: concurrent.created_at, ...signature })
    }
    return NextResponse.json({ error: 'Unable to prepare your agreement.' }, { status: 500 })
  }

  return NextResponse.json({ agreementId: agreement.id, status: agreement.status, contractData: agreement.contract_data ?? {}, agreementDate: agreement.created_at, signedAt: null, typedLegalName: null }, { status: 201 })
}
