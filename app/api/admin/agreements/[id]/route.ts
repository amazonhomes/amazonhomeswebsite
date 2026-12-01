import { NextResponse } from 'next/server'
import { checkRateLimit } from '@/lib/rate-limit'
import { requireAdmin, writeAudit } from '@/lib/admin-guard'
import { removeSignedPdfs, voidActiveEnvelopes, type LinkedDeleteResult } from '@/lib/admin-linked-delete'
import { PURCHASE_AGREEMENT_VERSION } from '@/lib/purchase-agreement'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATA_KEYS = ['seller_name', 'seller_email', 'buyer_name', 'buyer_email', 'buyer_company', 'buyer_phone', 'property_address', 'legal_description', 'purchase_price', 'deposit', 'deposit_holder', 'closing_date', 'inspection_days', 'title_company', 'additional_terms'] as const

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin()
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status })
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid agreement id.' }, { status: 400 })
  let body: unknown
  try { body = await request.json() } catch { return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 }) }
  if (!body || typeof body !== 'object' || !('contractData' in body) || !body.contractData || typeof body.contractData !== 'object') {
    return NextResponse.json({ error: 'Agreement fields are required.' }, { status: 400 })
  }
  const { data: current, error: loadError } = await guard.ctx.supabase.from('agreements')
    .select('status,agreement_type,signing_method,contract_data').eq('id', id).maybeSingle()
  if (loadError || !current) return NextResponse.json({ error: 'Agreement not found.' }, { status: 404 })
  const builtInPending = current.status === 'pending_investor' && current.agreement_type === 'purchase' && current.signing_method === 'built_in'
  if (current.status !== 'draft' && !builtInPending) return NextResponse.json({ error: 'This agreement is no longer editable.' }, { status: 409 })
  const input = body.contractData as Record<string, unknown>
  const contractData = Object.fromEntries(DATA_KEYS.map((key) => [key, typeof input[key] === 'string' ? input[key].trim().slice(0, 1000) : '']))
  const revisionOf = (current.contract_data as Record<string, unknown>)?._revision_of
  if (typeof revisionOf === 'string' && UUID_RE.test(revisionOf)) contractData._revision_of = revisionOf
  const { data, error } = await guard.ctx.supabase.from('agreements')
    .update({ contract_data: contractData, updated_at: new Date().toISOString() })
    .eq('id', id).eq('status', current.status).select('*').maybeSingle()
  if (error) return NextResponse.json({ error: 'Unable to save agreement.' }, { status: 500 })
  if (!data) return NextResponse.json({ error: 'This agreement is no longer editable.' }, { status: 409 })
  await writeAudit({ actorId: guard.ctx.userId, actorRole: 'admin', action: 'UPDATE_AGREEMENT_FIELDS', recordId: id, status: 'success', table: 'agreements' })
  return NextResponse.json({ agreement: data })
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin()
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status })
  const { ctx } = guard
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid agreement id.' }, { status: 400 })

  const rateLimit = await checkRateLimit('adminDelete', `agreement-delete:${ctx.userId}`)
  if (!rateLimit.success) {
    return NextResponse.json({ error: 'Too many attempts. Please try again later.' }, { status: 429 })
  }

  const { data: agreement, error: loadError } = await ctx.supabase
    .from('agreements')
    .select('id,status,docusign_envelope_id,offer_id,agreement_type')
    .eq('id', id)
    .maybeSingle()
  if (loadError) return NextResponse.json({ error: 'Unable to load this agreement.' }, { status: 500 })
  if (!agreement) return NextResponse.json({ error: 'Agreement not found.' }, { status: 404 })

  // A purchase agreement is deleted together with its offer (and any other
  // purchase agreement on that offer), so void every active envelope involved.
  let toVoid = [agreement]
  if (agreement.agreement_type === 'purchase' && agreement.offer_id) {
    const { data: siblings, error: siblingError } = await ctx.supabase
      .from('agreements')
      .select('id,status,docusign_envelope_id,offer_id,agreement_type')
      .eq('offer_id', agreement.offer_id)
      .eq('agreement_type', 'purchase')
    if (siblingError) return NextResponse.json({ error: 'Unable to load this agreement.' }, { status: 500 })
    toVoid = siblings ?? toVoid
  }
  const voidFailure = await voidActiveEnvelopes(ctx, toVoid)
  if (voidFailure) return voidFailure

  const { data, error } = await ctx.supabase.rpc('admin_delete_agreement_with_signatures', {
    p_agreement_id: id,
  })
  if (error) {
    console.error('[admin/agreements] delete failed', { id, code: error.code, message: error.message })
    if (error.code === 'P0002') return NextResponse.json({ error: 'Agreement not found.' }, { status: 404 })
    if (error.code === '42501') {
      return NextResponse.json({ error: 'Admin access with two-factor verification is required.' }, { status: 403 })
    }
    return NextResponse.json({ error: 'Unable to delete this agreement.' }, { status: 500 })
  }

  const result = (data ?? { agreement_ids: [id], storage_paths: [] }) as LinkedDeleteResult
  const offerAlsoDeleted = result.agreement_ids.length > 0 && Boolean(agreement.offer_id) && agreement.agreement_type === 'purchase'

  await Promise.all(
    result.agreement_ids.map((agreementId) =>
      writeAudit({ actorId: ctx.userId, actorRole: 'admin', action: 'DELETE_AGREEMENT', recordId: agreementId, status: 'success', table: 'agreements' }),
    ),
  )

  const storageCleanupPending = await removeSignedPdfs(result.storage_paths, `agreement:${id}`)

  return NextResponse.json({
    ok: true,
    storageCleanupPending,
    deletedAgreementIds: result.agreement_ids,
    deletedOfferId: offerAlsoDeleted ? agreement.offer_id : null,
  })
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin()
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status })
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid agreement id.' }, { status: 400 })
  let body: unknown
  try { body = await request.json() } catch { return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 }) }
  if (!body || typeof body !== 'object' || !('action' in body)) {
    return NextResponse.json({ error: 'An agreement action is required.' }, { status: 400 })
  }
  const { data: agreement, error: loadError } = await guard.ctx.supabase.from('agreements').select('*').eq('id', id).maybeSingle()
  if (loadError || !agreement) return NextResponse.json({ error: 'Agreement not found.' }, { status: 404 })
  if (body.action === 'revise') {
    if (agreement.status !== 'completed' || agreement.agreement_type !== 'purchase' || agreement.signing_method !== 'built_in') {
      return NextResponse.json({ error: 'Only completed built-in purchase agreements can be revised this way.' }, { status: 409 })
    }
    const { data: revision, error: revisionError } = await guard.ctx.supabase.from('agreements').insert({
      offer_id: agreement.offer_id,
      property_id: agreement.property_id,
      agreement_type: agreement.agreement_type,
      recipient_user_id: agreement.recipient_user_id,
      recipient_email: agreement.recipient_email,
      status: 'draft',
      signing_method: 'built_in',
      agreement_version: PURCHASE_AGREEMENT_VERSION,
      contract_data: { ...(agreement.contract_data as Record<string, unknown>), _revision_of: agreement.id },
      created_by: guard.ctx.userId,
    }).select('*').single()
    if (revisionError || !revision) return NextResponse.json({ error: 'Unable to create a revised agreement draft.' }, { status: 500 })
    await writeAudit({ actorId: guard.ctx.userId, actorRole: 'admin', action: 'CREATE_AGREEMENT_REVISION', recordId: revision.id, status: 'success', table: 'agreements' })
    return NextResponse.json({ agreement: revision }, { status: 201 })
  }
  if (body.action !== 'send') return NextResponse.json({ error: 'Unsupported agreement action.' }, { status: 400 })
  if (agreement.status !== 'draft') return NextResponse.json({ error: 'Only draft agreements can be published.' }, { status: 409 })
  if (agreement.agreement_type !== 'purchase') {
    return NextResponse.json({ error: 'Assignment agreements remain manual drafts and cannot be sent for online signature.' }, { status: 409 })
  }
  if (!agreement.recipient_user_id || !agreement.recipient_email) {
    return NextResponse.json({ error: 'The investor must have a signed-in account and email before online signing can be enabled.' }, { status: 409 })
  }

  const now = new Date().toISOString()
  const { data: publishedAgreement, error } = await guard.ctx.supabase.from('agreements').update({
    status: 'pending_investor',
    signing_method: 'built_in',
    agreement_version: PURCHASE_AGREEMENT_VERSION,
    sent_at: now,
    updated_at: now,
  }).eq('id', id).eq('status', 'draft').select('id').maybeSingle()
  if (error) return NextResponse.json({ error: 'Unable to publish agreement for signing.' }, { status: 500 })
  if (!publishedAgreement) return NextResponse.json({ error: 'This agreement is no longer a draft.' }, { status: 409 })

  await writeAudit({ actorId: guard.ctx.userId, actorRole: 'admin', action: 'PUBLISH_AGREEMENT_FOR_SIGNATURE', recordId: id, status: 'success', table: 'agreements' })
  return NextResponse.json({ ok: true, status: 'pending_investor', signing_method: 'built_in' })
}
