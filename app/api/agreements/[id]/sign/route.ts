import { createHash, randomUUID } from 'node:crypto'
import { NextResponse, after } from 'next/server'
import { notifyTeamOfLead } from '@/lib/lead-email'
import { writeAudit } from '@/lib/admin-guard'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { generatePurchaseAgreementPdf, PURCHASE_AGREEMENT_VERSION, purchaseAgreementTemplateHash } from '@/lib/purchase-agreement'
import {
  ASSIGNMENT_AGREEMENT_VERSION,
  assignmentAgreementTemplateHash,
  generateAssignmentAgreementPdf,
} from '@/lib/assignment-agreement'
import { ASSIGNMENT_CONSENT_TEXT } from '@/lib/assignment-agreement-content'
import {
  acquireOfferDraftLock,
  deleteOfferDraft,
  getOfferDraft,
  releaseOfferDraftLock,
  type OfferDraft,
} from '@/lib/offer-drafts'

const CONSENT_TEXT = 'I have reviewed this Purchase and Sale Agreement and agree to its terms. I intend my typed name below to serve as my electronic signature.'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const LEGAL_NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M}'’.-]*(?:\s+[\p{L}\p{M}][\p{L}\p{M}'’.-]*)+$/u

type SessionClient = Awaited<ReturnType<typeof createClient>>

/**
 * Signs an offer that exists only as a draft. The offer, the completed
 * agreement and the signature are created together in one database
 * transaction, so a failure at any step leaves nothing behind.
 */
async function signOfferDraft(
  request: Request,
  supabase: SessionClient,
  user: { id: string; email: string },
  draft: OfferDraft,
  legalName: string,
  buyerCapacity: string,
) {
  const admin = createAdminClient()
  const { data: property } = await admin.from('properties')
    .select('status,offer_deadline,publication_status')
    .eq('id', draft.offer.propertyId).maybeSingle()
  if (!property || property.publication_status !== 'published' || (property.status !== 'available' && property.status !== 'under-contract')) {
    return NextResponse.json({ error: 'This property is no longer accepting offers.' }, { status: 409 })
  }
  if (property.offer_deadline && new Date(property.offer_deadline).getTime() <= Date.now()) {
    return NextResponse.json({ error: 'Offer submission for this property has closed.' }, { status: 409 })
  }
  if (!(await acquireOfferDraftLock(draft.id))) {
    return NextResponse.json({ error: 'Your signature is already being processed.' }, { status: 409 })
  }

const isAssignment = draft.agreementVersion === ASSIGNMENT_AGREEMENT_VERSION
  const agreementVersion = isAssignment ? ASSIGNMENT_AGREEMENT_VERSION : PURCHASE_AGREEMENT_VERSION
  const consentText = isAssignment ? ASSIGNMENT_CONSENT_TEXT : CONSENT_TEXT
  const signedAt = new Date().toISOString()
  const storagePath = `${user.id}/${draft.id}/${randomUUID()}.pdf`
  let uploaded = false
  let settled = false
  try {
    const [templateSha256, pdf] = await Promise.all(isAssignment
      ? [
          assignmentAgreementTemplateHash(),
          generateAssignmentAgreementPdf(draft.contractData, legalName, draft.createdAt, signedAt),
        ]
      : [
          purchaseAgreementTemplateHash(),
          generatePurchaseAgreementPdf({ ...draft.contractData, buyer_capacity: buyerCapacity }, legalName, draft.createdAt, signedAt),
        ])
    const documentSha256 = createHash('sha256').update(pdf).digest('hex')
    const { error: uploadError } = await admin.storage.from('signed-agreements').upload(storagePath, pdf, {
      contentType: 'application/pdf', upsert: false,
    })
    if (uploadError) throw new Error('Unable to securely store the signed agreement.')
    uploaded = true

    const rpcArgs = {
      p_agreement_id: draft.id,
      p_investor_user_id: user.id,
      p_investor_email: user.email,
      p_property_id: draft.offer.propertyId,
      p_offer_name: draft.offer.name,
      p_offer_company: draft.offer.company,
      p_offer_email: draft.offer.email,
      p_offer_phone: draft.offer.phone,
      p_offer_amount: draft.offer.amount,
    
      p_purchase_method: draft.offer.purchaseMethod,
      p_purchase_method_other: draft.offer.purchaseMethodOther,
      p_special_terms: draft.offer.specialTerms,
      p_contract_data: draft.contractData,
      p_agreement_created_at: draft.createdAt,
      p_typed_legal_name: legalName,
      p_consent_text: consentText,
      p_agreement_version: agreementVersion,
      p_template_sha256: templateSha256,
      p_document_sha256: documentSha256,
      p_storage_path: storagePath,
      p_signed_at: signedAt,
      p_user_agent: request.headers.get('user-agent')?.slice(0, 500) ?? null,
    }
    const { data: created, error: signError } = isAssignment
      ? await admin.rpc('sign_new_assignment_offer', rpcArgs)
      : await admin.rpc('sign_new_purchase_offer', { ...rpcArgs, p_offer_notes: draft.offer.notes })
    if (signError) {
      await admin.storage.from('signed-agreements').remove([storagePath])
      uploaded = false
      if (signError.message.includes('property_not_accepting_offers')) {
        return NextResponse.json({ error: 'This property is no longer accepting offers.' }, { status: 409 })
      }
      if (signError.message.includes('offer_deadline_passed')) {
        return NextResponse.json({ error: 'Offer submission for this property has closed.' }, { status: 409 })
      }
      if (signError.message.includes('agreement_not_signable') || signError.code === '23505') {
        settled = true
        await deleteOfferDraft(draft.id)
        return NextResponse.json({ error: 'This agreement has already been signed or is no longer available.' }, { status: 409 })
      }
      throw new Error('Unable to record your signature.')
    }
    uploaded = false
    settled = true
    await deleteOfferDraft(draft.id)

    const offerId = Array.isArray(created) ? created[0]?.offer_id : undefined
    await writeAudit({ actorId: user.id, actorRole: 'investor', action: 'agreement.electronically_signed', recordId: draft.id, status: 'success', table: 'agreements' }).catch(() => undefined)
    const origin = new URL(request.url).origin
    after(() => notifyTeamOfLead(supabase, origin, {
      type: 'offer',
      name: draft.offer.name,
      email: draft.offer.email,
      phone: draft.offer.phone,
      company: draft.offer.company,
      propertyId: draft.offer.propertyId,
      amount: draft.offer.amount,
      message: draft.offer.notes,
      purchaseMethod: draft.offer.purchaseMethod === 'other'
        ? draft.offer.purchaseMethodOther
        : draft.offer.purchaseMethod,
      specialTerms: draft.offer.specialTerms,
    }))
    return NextResponse.json({ ok: true, agreementId: draft.id, offerId, signedAt })
  } catch (cause) {
    if (uploaded) await admin.storage.from('signed-agreements').remove([storagePath])
    return NextResponse.json({ error: cause instanceof Error ? cause.message : 'Unable to complete signing.' }, { status: 500 })
  } finally {
    if (!settled) await releaseOfferDraftLock(draft.id)
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user || !user.email) return NextResponse.json({ error: 'Sign in to sign this agreement.' }, { status: 401 })
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid agreement.' }, { status: 400 })

  let body: { legalName?: unknown; buyerCapacity?: unknown; consent?: unknown }
  try { body = await request.json() } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }) }
  const legalName = typeof body.legalName === 'string' ? body.legalName.trim() : ''
  const buyerCapacity = typeof body.buyerCapacity === 'string' ? body.buyerCapacity.trim().slice(0, 100) : ''
  if (legalName.length > 200 || !LEGAL_NAME_RE.test(legalName)) {
    return NextResponse.json({ error: 'Enter your full legal name.' }, { status: 400 })
  }
  if (body.consent !== true) return NextResponse.json({ error: 'You must agree before signing.' }, { status: 400 })

  const draft = await getOfferDraft(id, user.id)
  if (draft) return signOfferDraft(request, supabase, { id: user.id, email: user.email }, draft, legalName, buyerCapacity)

  const { data: agreement, error } = await supabase.from('agreements')
    .select('id,offer_id,status,agreement_type,signing_method,agreement_version,contract_data,recipient_user_id,created_at')
    .eq('id', id).eq('recipient_user_id', user.id).maybeSingle()
  if (error || !agreement || agreement.agreement_type !== 'purchase' || agreement.signing_method !== 'built_in') {
    return NextResponse.json({ error: 'Agreement not found.' }, { status: 404 })
  }
  if (agreement.status !== 'pending_investor') {
    return NextResponse.json({ error: 'This agreement is not available for signing.' }, { status: 409 })
  }

  const contractData = agreement.contract_data as Record<string, unknown>
  const signedAt = new Date().toISOString()
  const storagePath = `${user.id}/${agreement.id}/${randomUUID()}.pdf`
  let uploaded = false
  try {
    const [templateSha256, pdf] = await Promise.all([
      purchaseAgreementTemplateHash(),
      generatePurchaseAgreementPdf({ ...contractData, buyer_capacity: buyerCapacity }, legalName, agreement.created_at, signedAt),
    ])
    const documentSha256 = createHash('sha256').update(pdf).digest('hex')
    const admin = createAdminClient()
    const { error: uploadError } = await admin.storage.from('signed-agreements').upload(storagePath, pdf, {
      contentType: 'application/pdf', upsert: false,
    })
    if (uploadError) throw new Error('Unable to securely store the signed agreement.')
    uploaded = true

    const { error: signError } = await admin.rpc('sign_purchase_agreement', {
      p_agreement_id: agreement.id,
      p_investor_user_id: user.id,
      p_investor_email: user.email,
      p_typed_legal_name: legalName,
      p_consent_text: CONSENT_TEXT,
      p_agreement_version: PURCHASE_AGREEMENT_VERSION,
      p_template_sha256: templateSha256,
      p_document_sha256: documentSha256,
      p_storage_path: storagePath,
      p_signed_at: signedAt,
      p_user_agent: request.headers.get('user-agent')?.slice(0, 500) ?? null,
    })
    if (signError) {
      await admin.storage.from('signed-agreements').remove([storagePath])
      if (signError.message.includes('agreement_not_signable') || signError.code === '23505') {
        return NextResponse.json({ error: 'This agreement has already been signed or is no longer available.' }, { status: 409 })
      }
      throw new Error('Unable to record your signature.')
    }
    uploaded = false

    await writeAudit({ actorId: user.id, actorRole: 'investor', action: 'agreement.electronically_signed', recordId: agreement.id, status: 'success', table: 'agreements' }).catch(() => undefined)
    if (agreement.offer_id) {
      const { data: offer } = await supabase.from('offers')
        .select('property_id,name,email,phone,company,amount,notes,purchase_method,purchase_method_other,special_terms')
        .eq('id', agreement.offer_id).eq('user_id', user.id).maybeSingle()
      if (offer) {
        const origin = new URL(request.url).origin
        after(() => notifyTeamOfLead(supabase, origin, {
          type: 'offer',
          name: offer.name,
          email: offer.email,
          phone: offer.phone,
          company: offer.company,
          propertyId: offer.property_id,
          amount: Number(offer.amount),
          message: offer.notes,
          purchaseMethod: offer.purchase_method === 'other'
            ? offer.purchase_method_other
            : offer.purchase_method,
          specialTerms: offer.special_terms,
        }))
      }
    }
    return NextResponse.json({ ok: true, agreementId: agreement.id, signedAt })
  } catch (cause) {
    if (uploaded) {
      const admin = createAdminClient()
      await admin.storage.from('signed-agreements').remove([storagePath])
    }
    return NextResponse.json({ error: cause instanceof Error ? cause.message : 'Unable to complete signing.' }, { status: 500 })
  }
}
