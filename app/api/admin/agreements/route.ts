import { NextResponse } from 'next/server'
import { requireAdmin, writeAudit } from '@/lib/admin-guard'
import { PURCHASE_AGREEMENT_VERSION } from '@/lib/purchase-agreement'
import { buildPurchaseContractData } from '@/lib/purchase-agreement-defaults'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET() {
  const guard = await requireAdmin()
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status })
  const { data, error } = await guard.ctx.supabase.from('agreements').select('*').order('created_at', { ascending: false }).limit(200)
  if (error) return NextResponse.json({ error: 'Unable to load agreements.' }, { status: 500 })
  const ids = (data ?? []).map((agreement) => agreement.id)
  const { data: signatures, error: signaturesError } = ids.length
    ? await guard.ctx.supabase.from('agreement_signatures').select('agreement_id,typed_legal_name,investor_email,signed_at,agreement_version,template_sha256,document_sha256').in('agreement_id', ids)
    : { data: [], error: null }
  if (signaturesError) return NextResponse.json({ error: 'Unable to load signature records.' }, { status: 500 })
  const signatureByAgreement = new Map((signatures ?? []).map((signature) => [signature.agreement_id, signature]))
  return NextResponse.json({ agreements: (data ?? []).map((agreement) => ({ ...agreement, signature: signatureByAgreement.get(agreement.id) ?? null })) })
}

export async function POST(request: Request) {
  const guard = await requireAdmin()
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status })
  let body: unknown
  try { body = await request.json() } catch { return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 }) }
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
  const { offerId, agreementType } = body as { offerId?: unknown; agreementType?: unknown }
  if (typeof offerId !== 'string' || !UUID_RE.test(offerId) || (agreementType !== 'purchase' && agreementType !== 'assignment')) {
    return NextResponse.json({ error: 'Choose a valid accepted offer and agreement type.' }, { status: 400 })
  }
  const { data: offer, error: offerError } = await guard.ctx.supabase.from('offers').select('*').eq('id', offerId).maybeSingle()
  if (offerError || !offer) return NextResponse.json({ error: 'Offer not found.' }, { status: 404 })
  if (offer.status !== 'accepted') return NextResponse.json({ error: 'Only accepted offers can be used to prepare an agreement.' }, { status: 409 })
  if (agreementType === 'assignment') {
    const { data: purchaseAgreement } = await guard.ctx.supabase.from('agreements').select('id').eq('offer_id', offer.id).eq('agreement_type', 'purchase').eq('status', 'completed').maybeSingle()
    if (!purchaseAgreement) return NextResponse.json({ error: 'An assignment can only be prepared after the purchase agreement is fully signed.' }, { status: 409 })
  }
  const { data: property } = await guard.ctx.supabase.from('properties').select('*').eq('id', offer.property_id).maybeSingle()
  const { data: matchingProfile } = offer.user_id ? { data: null } : await guard.ctx.supabase.from('profiles').select('id').eq('email', offer.email).maybeSingle()
  const contractData = agreementType === 'purchase'
    ? buildPurchaseContractData({
        name: offer.name,
        company: offer.company,
        email: offer.email,
        phone: offer.phone,
        amount: offer.amount,
        specialTerms: offer.special_terms,
        propertyAddress: property?.address ?? '',
        legalDescription: property?.legal_description,
      })
    : {
        seller_name: '', seller_email: '', buyer_name: offer.name ?? '', buyer_email: offer.email ?? '',
        property_address: property?.address ?? '', legal_description: property?.legal_description ?? '',
        purchase_price: String(offer.amount ?? ''), deposit: '', deposit_holder: '', closing_date: '',
        inspection_days: '', title_company: '', additional_terms: offer.special_terms ?? '',
      }
  const { data: agreement, error } = await guard.ctx.supabase.from('agreements').insert({
    offer_id: offer.id, property_id: offer.property_id, agreement_type: agreementType,
    recipient_user_id: offer.user_id ?? matchingProfile?.id ?? null, recipient_email: offer.email,
    status: 'draft',
    signing_method: agreementType === 'purchase' ? 'built_in' : 'manual',
    agreement_version: agreementType === 'purchase' ? PURCHASE_AGREEMENT_VERSION : null,
    contract_data: contractData, created_by: guard.ctx.userId,
  }).select('*').single()
  if (error) return NextResponse.json({ error: 'Unable to create agreement draft.' }, { status: 500 })
  await writeAudit({ actorId: guard.ctx.userId, actorRole: 'admin', action: 'CREATE_AGREEMENT_DRAFT', recordId: agreement.id, status: 'success', table: 'agreements' })
  return NextResponse.json({ agreement }, { status: 201 })
}
